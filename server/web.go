package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"reflect"
	"runtime/debug"
	"strconv"
	"strings"
	"time"
)

// M is one JSON object.
type M = map[string]any

// apiError becomes {"detail": …} with its status, the shape every page already reads.
type apiError struct {
	status int
	detail any
}

func (e *apiError) Error() string { return fmt.Sprint(e.detail) }

func fail(status int, format string, args ...any) error {
	if len(args) > 0 {
		format = fmt.Sprintf(format, args...)
	}
	return &apiError{status, format}
}

func invalid(kind, message string, where ...any) error {
	return &apiError{422, []M{{"type": kind, "loc": where, "msg": message}}}
}

type access int

const (
	public access = iota
	anyUser
	operator // operator or administrator
	admin
)

type request struct {
	*http.Request
	w    http.ResponseWriter
	user *user
}

// file is a finished download; every other result is sent as JSON.
type file struct {
	kind, name string
	body       []byte
}

type created struct{ body any }

// handle registers one route. Paths are the backend's own (nginx used to strip /api the same way).
func (a *app) handle(pattern string, need access, fn func(*request) (any, error)) {
	a.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		req := &request{Request: r, w: w}
		defer func() {
			if p := recover(); p != nil {
				if p == http.ErrAbortHandler {
					panic(p)
				}
				log.Printf("%s %s: %v\n%s", r.Method, r.URL.Path, p, debug.Stack())
				reply(w, r, 500, M{"detail": "Internal Server Error"})
			}
		}()
		if need != public {
			u, err := a.signedIn(r)
			if err == nil {
				err = u.may(need)
			}
			if err != nil {
				a.refuse(w, r, err)
				return
			}
			req.user = u
		}
		out, err := fn(req)
		if err != nil {
			a.refuse(w, r, err)
			return
		}
		switch v := out.(type) {
		case file:
			w.Header().Set("Content-Type", v.kind)
			w.Header().Set("Content-Disposition", `attachment; filename="`+strings.Map(headerSafe, v.name)+`"`)
			_, _ = w.Write(v.body)
		case created:
			reply(w, r, 201, v.body)
		case prepared:
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(v)
		case noContent:
			w.WriteHeader(204)
		case handled:
		default:
			reply(w, r, 200, out)
		}
	})
}

type noContent struct{}
type handled struct{}

func headerSafe(c rune) rune {
	if c < 32 || c > 126 || c == '"' || c == '\\' {
		return '_'
	}
	return c
}

func (a *app) refuse(w http.ResponseWriter, r *http.Request, err error) {
	var known *apiError
	if errors.As(err, &known) {
		if known.status == 401 {
			w.Header().Set("WWW-Authenticate", "Bearer")
		}
		reply(w, r, known.status, M{"detail": known.detail})
		return
	}
	if r.Context().Err() != nil {
		return // the screen went away
	}
	log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	reply(w, r, 500, M{"detail": "Internal Server Error"})
}

func reply(w http.ResponseWriter, r *http.Request, status int, body any) {
	data, err := toJSON(clean(body))
	if err != nil {
		log.Printf("%s: cannot be sent as JSON: %v", r.URL.Path, err)
		status, data = 500, []byte(`{"detail":"Internal Server Error"}`)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

// toJSON writes compact JSON without rewriting <, > and &.
func toJSON(v any) ([]byte, error) {
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(out.Bytes(), []byte("\n")), nil
}

func jsonText(v any) string { b, _ := toJSON(clean(v)); return string(b) }

// clean replaces what JSON cannot hold (NaN, infinity) with null and writes times the way the pages expect them.
func clean(v any) any {
	switch x := v.(type) {
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil
		}
	case time.Time:
		return iso(x)
	case M:
		for k, e := range x {
			x[k] = clean(e)
		}
	case []M:
		for _, e := range x {
			clean(e)
		}
		if x == nil {
			return []M{}
		}
	case []any:
		for i, e := range x {
			x[i] = clean(e)
		}
		if x == nil {
			return []any{}
		}
	}
	return v
}

// iso writes a time like Python's isoformat: an offset, and microseconds only when there are any.
func iso(t time.Time) string {
	t = t.Truncate(time.Microsecond)
	if t.Nanosecond() == 0 {
		return t.Format("2006-01-02T15:04:05-07:00")
	}
	return t.Format("2006-01-02T15:04:05.000000-07:00")
}

func isoNaive(t time.Time) string { s := iso(t); return s[:len(s)-6] }

// naive is a "timestamp without time zone" column: UTC, sent without an offset.
type naive struct{ time.Time }

func (n naive) MarshalJSON() ([]byte, error) { return json.Marshal(isoNaive(n.Time)) }
func (n *naive) Scan(src any) error {
	t, ok := src.(time.Time)
	if !ok {
		return fmt.Errorf("not a time: %T", src)
	}
	n.Time = t.UTC()
	return nil
}

func parseTime(text string) (time.Time, error) {
	text = strings.Replace(strings.TrimSpace(text), " ", "T", 1)
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04:05.999999999-0700", "2006-01-02T15:04Z07:00"} {
		if t, err := time.Parse(layout, text); err == nil {
			return t.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("%q is not a time with a zone", text)
}

func (r *request) text(name, fallback string) string {
	if v, ok := r.URL.Query()[name]; ok {
		return v[0]
	}
	return fallback
}

func (r *request) number(name string, fallback float64) (float64, error) {
	v := r.text(name, "")
	if v == "" {
		if _, given := r.URL.Query()[name]; !given && !math.IsNaN(fallback) {
			return fallback, nil
		}
		return 0, invalid("missing", "Field required", "query", name)
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	if err != nil {
		return 0, invalid("float_parsing", "Input should be a valid number", "query", name)
	}
	return f, nil
}

func (r *request) id(name string) (int, error) {
	n, err := strconv.Atoi(r.PathValue(name))
	if err != nil {
		return 0, invalid("int_parsing", "Input should be a valid integer", "path", name)
	}
	return n, nil
}

const maxBody = 100 << 20

func (r *request) json(into any) error {
	data, err := io.ReadAll(http.MaxBytesReader(r.w, r.Body, maxBody))
	if err != nil {
		return fail(413, "The request is too large")
	}
	if json.Unmarshal(data, into) != nil {
		return invalid("json_invalid", "JSON decode error", "body")
	}
	return nil
}

// bind reads the JSON body into a struct and returns the names that were given. A field without `omit` in its json tag is
// required; text holding a number is accepted for a number, as the pages send form fields that way.
func (r *request) bind(into any) (map[string]bool, error) {
	var body any
	if err := r.json(&body); err != nil {
		return nil, err
	}
	object, ok := body.(M)
	if !ok {
		return nil, invalid("model_attributes_type", "Input should be a valid dictionary", "body")
	}
	var problems []M
	given := assign(object, reflect.ValueOf(into).Elem(), []any{"body"}, &problems)
	if len(problems) > 0 {
		return nil, &apiError{422, problems}
	}
	return given, nil
}

func assign(object M, target reflect.Value, where []any, problems *[]M) map[string]bool {
	given := map[string]bool{}
	for i := range target.NumField() {
		name, rest, _ := strings.Cut(target.Type().Field(i).Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		at := append(append([]any{}, where...), name)
		value, there := object[name]
		if !there {
			if !strings.Contains(rest, "omit") {
				*problems = append(*problems, M{"type": "missing", "loc": at, "msg": "Field required"})
			}
			continue
		}
		given[name] = true
		put(value, target.Field(i), at, problems)
	}
	return given
}

func put(value any, target reflect.Value, where []any, problems *[]M) {
	wrong := func(kind, message string) {
		*problems = append(*problems, M{"type": kind, "loc": where, "msg": message, "input": value})
	}
	if target.Kind() == reflect.Pointer {
		if value == nil {
			target.SetZero()
			return
		}
		fresh := reflect.New(target.Type().Elem())
		put(value, fresh.Elem(), where, problems)
		target.Set(fresh)
		return
	}
	switch target.Kind() {
	case reflect.Interface:
		if value != nil {
			target.Set(reflect.ValueOf(value))
		}
	case reflect.String:
		if s, ok := value.(string); ok {
			target.SetString(s)
		} else {
			wrong("string_type", "Input should be a valid string")
		}
	case reflect.Bool:
		switch v := value.(type) {
		case bool:
			target.SetBool(v)
		case float64:
			target.SetBool(v == 1)
		case string:
			target.SetBool(strings.EqualFold(v, "true") || v == "1" || strings.EqualFold(v, "yes") || strings.EqualFold(v, "on"))
		default:
			wrong("bool_type", "Input should be a valid boolean")
		}
	case reflect.Float64, reflect.Int:
		n, ok := value.(float64)
		if s, text := value.(string); text {
			parsed, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
			n, ok = parsed, err == nil
		}
		if b, flag := value.(bool); flag {
			ok = true
			if b {
				n = 1
			}
		}
		if !ok {
			wrong("float_parsing", "Input should be a valid number")
		} else if target.Kind() == reflect.Float64 {
			target.SetFloat(n)
		} else if n != math.Trunc(n) {
			wrong("int_from_float", "Input should be a valid integer, got a number with a fractional part")
		} else {
			target.SetInt(int64(n))
		}
	case reflect.Struct:
		if o, ok := value.(M); ok {
			assign(o, target, where, problems)
		} else {
			wrong("model_attributes_type", "Input should be a valid dictionary")
		}
	case reflect.Slice:
		list, ok := value.([]any)
		if !ok {
			wrong("list_type", "Input should be a valid list")
			return
		}
		out := reflect.MakeSlice(target.Type(), len(list), len(list))
		for i, item := range list {
			put(item, out.Index(i), append(append([]any{}, where...), i), problems)
		}
		target.Set(out)
	case reflect.Map:
		if o, ok := value.(M); ok {
			target.Set(reflect.ValueOf(o))
		} else {
			wrong("dict_type", "Input should be a valid dictionary")
		}
	default:
		panic("bind: unsupported field type " + target.Type().String())
	}
}

// ── Compression for JSON and program files, as nginx did ─────────────────────────────────────────────────────────────

type zipped struct {
	http.ResponseWriter
	gz     *gzip.Writer
	held   []byte
	status int
	plain  bool
}

var compressible = map[string]bool{"text/plain": true, "text/css": true, "application/javascript": true, "text/javascript": true, "application/json": true,
	"image/svg+xml": true, "application/xml": true, "text/xml": true, "text/html": true, "application/manifest+json": true}

func (z *zipped) WriteHeader(status int) {
	if z.status != 0 {
		return
	}
	z.status = status
	kind, _, _ := strings.Cut(z.Header().Get("Content-Type"), ";")
	if !compressible[kind] || status < 200 || status == 204 || status == 304 || z.Header().Get("Content-Encoding") != "" {
		z.plain = true
		z.ResponseWriter.WriteHeader(status)
	}
}

func (z *zipped) Write(p []byte) (int, error) {
	if z.status == 0 {
		z.WriteHeader(200)
	}
	if z.plain {
		return z.ResponseWriter.Write(p)
	}
	if z.gz == nil {
		if len(z.held)+len(p) < 1024 {
			z.held = append(z.held, p...)
			return len(p), nil
		}
		z.Header().Del("Content-Length")
		z.Header().Set("Content-Encoding", "gzip")
		z.Header().Add("Vary", "Accept-Encoding")
		z.ResponseWriter.WriteHeader(z.status)
		z.gz, _ = gzip.NewWriterLevel(z.ResponseWriter, 5)
		if _, err := z.gz.Write(z.held); err != nil {
			return 0, err
		}
	}
	return z.gz.Write(p)
}

func (z *zipped) Flush() {
	if z.gz != nil {
		_ = z.gz.Flush()
	} else if !z.plain && z.status != 0 {
		z.finish()
		z.plain = true
	}
	_ = http.NewResponseController(z.ResponseWriter).Flush()
}

func (z *zipped) finish() {
	if z.gz != nil {
		_ = z.gz.Close()
	} else if !z.plain && z.status != 0 {
		z.ResponseWriter.WriteHeader(z.status)
		_, _ = z.ResponseWriter.Write(z.held)
	}
}

func (z *zipped) Unwrap() http.ResponseWriter { return z.ResponseWriter }

func compress(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") || r.Header.Get("Upgrade") != "" || r.Header.Get("Range") != "" || r.Method == http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		z := &zipped{ResponseWriter: w}
		next.ServeHTTP(z, r)
		z.finish()
	})
}
