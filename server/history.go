package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// store reads recorded telemetry. It never writes: the collector does.
type store struct {
	db     *pgxpool.Pool
	engine *engine
	mu     sync.Mutex
	latest map[string]*newest
	kept   map[string]*buckets
	order  []string
}

func newStore(db *pgxpool.Pool, e *engine) *store {
	return &store{db: db, engine: e, latest: map[string]*newest{}, kept: map[string]*buckets{}}
}

func table(measurement string) string {
	switch measurement {
	case "modbus", "witsml":
		return "telemetry." + measurement
	}
	return "telemetry.realtime_drilling"
}

// ── The newest value of every field ──────────────────────────────────────────────────────────────────────────────────

type reading struct {
	value any
	at    time.Time
}

type newest struct {
	mu     sync.Mutex
	per    map[string]reading
	upto   time.Time
	fullAt time.Time
}

// newestReadings scans the latest 5000 samples at most every five minutes and reads only what is newer in between.
func (s *store) newestReadings(ctx context.Context, measurement, device string) (map[string]reading, error) {
	key := measurement + "\x00" + device
	s.mu.Lock()
	n := s.latest[key]
	if n == nil {
		n = &newest{}
		s.latest[key] = n
	}
	s.mu.Unlock()
	n.mu.Lock()
	defer n.mu.Unlock()
	where, args := "time >= now() - interval '365 days'", []any{}
	if device != "" {
		where += " AND tags->>'device_name' = $1"
		args = append(args, device)
	}
	if time.Since(n.fullAt) > 5*time.Minute {
		rows, err := s.db.Query(ctx, "SELECT DISTINCT ON (item.key) t.time, item.key, item.value::text FROM (SELECT time, fields FROM "+table(measurement)+" WHERE "+where+
			" ORDER BY time DESC LIMIT 5000) t CROSS JOIN LATERAL jsonb_each(t.fields) AS item ORDER BY item.key, t.time DESC", args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		per, upto := map[string]reading{}, time.Time{}
		for rows.Next() {
			var at time.Time
			var name, text string
			if err := rows.Scan(&at, &name, &text); err != nil {
				return nil, err
			}
			var v any
			_ = json.Unmarshal([]byte(text), &v)
			per[name] = reading{v, at.UTC()}
			if at.After(upto) {
				upto = at
			}
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		n.per, n.upto, n.fullAt = per, upto, time.Now()
	} else if !n.upto.IsZero() {
		args = append(args, n.upto)
		rows, err := s.db.Query(ctx, "SELECT time, fields::text FROM "+table(measurement)+" WHERE "+where+" AND time > $"+strconv.Itoa(len(args))+" ORDER BY time DESC LIMIT 5000", args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		fresh := map[string]reading{}
		upto := n.upto
		for rows.Next() {
			var at time.Time
			var text []byte
			if err := rows.Scan(&at, &text); err != nil {
				return nil, err
			}
			var fields M
			if json.Unmarshal(text, &fields) != nil {
				continue
			}
			for name, v := range fields {
				if _, newer := fresh[name]; !newer {
					fresh[name] = reading{v, at.UTC()}
				}
			}
			if at.After(upto) {
				upto = at
			}
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		per := make(map[string]reading, len(n.per)+len(fresh)) // a new map: others may still be reading the old one
		for k, v := range n.per {
			per[k] = v
		}
		for k, v := range fresh {
			per[k] = v
		}
		n.per, n.upto = per, upto
	}
	return n.per, nil
}

// latestRow is every field's newest value with its age. A value that is no longer fresh is reported as missing and kept
// only as "last_value" beside its time.
func (s *store) latestRow(ctx context.Context, measurement, device string) (M, error) {
	per, err := s.newestReadings(ctx, measurement, device)
	if err != nil {
		return nil, err
	}
	at, freshest := now(), time.Time{}
	row, q := M{}, M{}
	live := 0
	for name, r := range per {
		state := qualityOf(r.value, r.at, at)
		if state["quality"] == "LIVE" {
			row[name] = r.value
			live++
		} else {
			row[name] = nil
			state["last_value"] = nil
			if f, ok := number(r.value); ok {
				state["last_value"] = f
			}
		}
		q[name] = state
		if r.at.After(freshest) {
			freshest = r.at
		}
	}
	row["_server_time"], row["_source_time"], row["_stale"] = iso(at), nil, live == 0
	if !freshest.IsZero() {
		row["_time"], row["_source_time"] = iso(freshest), iso(freshest)
	}
	if len(q) > 0 {
		row["_quality"] = q
	}
	row["_quality_state"] = coverage(live, len(q))
	return row, nil
}

func coverage(live, all int) string {
	switch {
	case all == 0:
		return "MISSING"
	case live == all:
		return "LIVE"
	case live > 0:
		return "PARTIAL"
	}
	return "STALE"
}

// ── Recorded windows ─────────────────────────────────────────────────────────────────────────────────────────────────

const (
	rawSampleSeconds  = 0.5 // collector interval: how many unaveraged samples a window holds
	historyMargin     = 120 // the newest seconds are always read again
	historyFullEvery  = 5 * time.Minute
	historyKeys       = 12
	maxHistoryPoints  = 4000
	historyLiveSlack  = 5 * time.Second
	numberPattern     = `'^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$'`
	numericItem       = "CASE WHEN item.value ~ " + numberPattern + " THEN item.value::double precision END"
	bucketExpression  = "date_bin(make_interval(secs => %d), %s, TIMESTAMPTZ '1970-01-01')"
	secondsPerDay     = 86400
	historyTimeFormat = "2006-01-02T15:04:05.999999Z07:00"
)

var (
	ladder   = []int{3, 10, 30, 120, 600, 1800, 7200, 21600, 43200}
	keepSpan = map[int]float64{3: 900, 10: 3600, 30: 21600, 120: secondsPerDay, 600: 3 * secondsPerDay, 1800: 7 * secondsPerDay, 7200: 30 * secondsPerDay}
	ranged   = regexp.MustCompile(`^-?([0-9]+)([smhdwy])$`)
)

// bucketFor is how many seconds each point of a window covers; 0 means every recorded sample.
func bucketFor(seconds float64) int {
	for i, limit := range []float64{300, 900, 3600, 6 * 3600, secondsPerDay, 3 * secondsPerDay, 7 * secondsPerDay, 30 * secondsPerDay, 90 * secondsPerDay} {
		if seconds <= limit {
			return append([]int{0}, ladder...)[i]
		}
	}
	return 43200
}

func bucketForPoints(seconds float64, bucket, points int) int {
	width := float64(bucket)
	if bucket == 0 {
		width = rawSampleSeconds
	}
	if points <= 0 || seconds <= 0 || seconds/width <= float64(points) {
		return bucket
	}
	for _, step := range ladder {
		if step > bucket && seconds/float64(step) <= float64(points) {
			return step
		}
	}
	return 43200
}

// bucketForCount divides a window into about this many parts, never finer than the default.
func bucketForCount(seconds float64, count int) int {
	bucket := bucketFor(seconds)
	if bucket == 0 || count <= 0 || seconds <= 0 {
		return bucket
	}
	return max(bucket, int(math.Ceil(seconds/float64(count))))
}

func rangeStart(text string, now time.Time) time.Time {
	m := ranged.FindStringSubmatch(text)
	if m == nil {
		m = []string{"", "5", "m"}
	}
	n, err := strconv.ParseInt(m[1], 10, 32)
	if err != nil {
		n = 0
	}
	unit := map[string]time.Duration{"s": time.Second, "m": time.Minute, "h": time.Hour, "d": 24 * time.Hour, "w": 7 * 24 * time.Hour, "y": 365 * 24 * time.Hour}[m[2]]
	if limit := int64(100 * 365 * 24 * time.Hour / unit); n > limit {
		n = limit
	}
	return now.Add(-time.Duration(n) * unit)
}

type window struct {
	measurement, device string
	start, stop         time.Time
	fields              []string // empty = every field
	points              int
	having              []string // only samples that hold at least one of these fields
}

func (w window) seconds() float64 { return w.stop.Sub(w.start).Seconds() }

func (w window) where(args []any) (string, []any) {
	args = append(args, w.start, w.stop)
	sql := fmt.Sprintf("time >= $%d AND time <= $%d", len(args)-1, len(args))
	if w.device != "" {
		args = append(args, w.device)
		sql += fmt.Sprintf(" AND tags->>'device_name' = $%d", len(args))
	}
	return sql, args
}

func literal(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

// literals is the same condition as text, for COPY, which takes no parameters.
func (w window) literals() string {
	sql := "time >= " + literal(w.start.UTC().Format(historyTimeFormat)) + " AND time <= " + literal(w.stop.UTC().Format(historyTimeFormat))
	if w.device != "" {
		sql += " AND tags->>'device_name' = " + literal(w.device)
	}
	if len(w.having) > 0 {
		names := make([]string, len(w.having))
		for i, name := range w.having {
			names[i] = literal(name)
		}
		sql += " AND fields ?| ARRAY[" + strings.Join(names, ",") + "]"
	}
	return sql
}

// rows returns the window as chart rows: every sample for a short one, averages (or the last value of a code) otherwise.
func (s *store) rows(ctx context.Context, w window) ([]M, error) {
	if !w.stop.After(w.start) {
		return nil, fail(422, "The start must be before the stop")
	}
	bucket := bucketFor(w.seconds())
	if w.points > 0 {
		bucket = bucketForPoints(w.seconds(), bucket, w.points)
	}
	if bucket == 0 {
		return s.samples(ctx, w)
	}
	if _, keep := keepSpan[bucket]; keep && time.Since(w.stop).Abs() <= historyLiveSlack {
		return s.rolling(ctx, w, bucket)
	}
	found, err := s.averages(ctx, w, bucket)
	if err != nil {
		return nil, err
	}
	return sortedRows(found, math.MinInt64, math.MaxInt64), nil
}

func (s *store) samples(ctx context.Context, w window) ([]M, error) {
	where, args := w.where(nil)
	rows, err := s.db.Query(ctx, "SELECT time, fields::text FROM "+table(w.measurement)+" WHERE "+where+" ORDER BY time", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	wanted := map[string]bool{}
	for _, f := range w.fields {
		wanted[f] = true
	}
	out := []M{}
	for rows.Next() {
		var at time.Time
		var text []byte
		if err := rows.Scan(&at, &text); err != nil {
			return nil, err
		}
		row := M{}
		if json.Unmarshal(text, &row) != nil {
			continue
		}
		if len(wanted) > 0 {
			for name := range row {
				if !wanted[name] {
					delete(row, name)
				}
			}
		}
		row["time"], row["_interval_ms"] = iso(at.UTC()), 0
		out = append(out, row)
	}
	return out, rows.Err()
}

func sortedRows(found map[int64]M, from, upto int64) []M {
	keys := make([]int64, 0, len(found))
	for k := range found {
		if k >= from && k <= upto {
			keys = append(keys, k)
		}
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	out := make([]M, len(keys))
	for i, k := range keys {
		out[i] = found[k]
	}
	return out
}

func (s *store) averages(ctx context.Context, w window, bucket int) (map[int64]M, error) {
	found := map[int64]M{}
	add := func(epoch int64, name string, v float64) {
		row := found[epoch]
		if row == nil {
			row = M{"time": iso(time.Unix(epoch, 0).UTC()), "_interval_ms": bucket * 1000}
			found[epoch] = row
		}
		row[name] = round(v, 2)
	}
	err := s.engine.history(ctx, s.db, w, bucket, "average", func(epoch int64, name string, n []float64) { add(epoch, name, n[0]) })
	if err == nil {
		return found, nil
	}
	if err != errNoEngine {
		log.Printf("history engine: %v; using SQL for this request", err)
		clear(found)
	}
	args := []any{codeNames}
	where, args := w.where(args)
	if len(w.fields) > 0 {
		args = append(args, w.fields)
		where += fmt.Sprintf(" AND item.key = ANY($%d)", len(args))
	}
	rows, err := s.db.Query(ctx, "SELECT extract(epoch FROM "+fmt.Sprintf(bucketExpression, bucket, "time")+")::bigint AS bucket, item.key, CASE WHEN item.key = ANY($1) THEN (array_agg("+
		numericItem+" ORDER BY time DESC))[1] ELSE AVG("+numericItem+") END AS value FROM "+table(w.measurement)+" CROSS JOIN LATERAL jsonb_each_text(fields) AS item WHERE "+
		where+" GROUP BY 1, item.key", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var epoch int64
		var name string
		var v *float64
		if err := rows.Scan(&epoch, &name, &v); err != nil {
			return nil, err
		}
		if v != nil {
			add(epoch, name, *v)
		}
	}
	return found, rows.Err()
}

type buckets struct {
	rows          map[int64]M
	start, closed int64
	fullAt        time.Time
}

// rolling answers "the last N hours". Complete buckets never change, so only the newest minutes and the partial first
// bucket are read again; everything is read again every few minutes. The result equals a full read.
func (s *store) rolling(ctx context.Context, w window, size int) ([]M, error) {
	names := append([]string{}, w.fields...)
	sort.Strings(names)
	key := strings.Join(append([]string{w.measurement, w.device, strconv.Itoa(size)}, names...), "\x00")
	bucket := int64(size)
	start, stop := float64(w.start.UnixMicro())/1e6, float64(w.stop.UnixMicro())/1e6
	head := int64(math.Ceil(start/float64(bucket))) * bucket
	closed := int64(stop) / bucket * bucket
	s.mu.Lock()
	have := s.kept[key]
	s.mu.Unlock()
	next, out := &buckets{rows: map[int64]M{}, start: head, closed: closed, fullAt: time.Now()}, map[int64]M{}
	if have == nil || time.Since(have.fullAt) >= historyFullEvery || have.start > head || head >= have.closed {
		found, err := s.averages(ctx, w, size)
		if err != nil {
			return nil, err
		}
		out = found
		for k, v := range found {
			if k >= head {
				next.rows[k] = v
			}
		}
	} else {
		tail := max((have.closed-historyMargin)/bucket*bucket, head)
		if float64(head) > start {
			part := w
			part.stop = time.Unix(head, 0).Add(-time.Microsecond)
			found, err := s.averages(ctx, part, size)
			if err != nil {
				return nil, err
			}
			out = found
		}
		part := w
		part.start = time.Unix(tail, 0)
		fresh, err := s.averages(ctx, part, size)
		if err != nil {
			return nil, err
		}
		for k, v := range have.rows {
			if k < tail {
				next.rows[k] = v
				if k >= head {
					out[k] = v
				}
			}
		}
		for k, v := range fresh {
			out[k], next.rows[k] = v, v
		}
		next.start, next.fullAt = have.start, have.fullAt
	}
	floor := stop - keepSpan[size] - 2*float64(bucket)
	for k := range next.rows {
		if float64(k) < floor {
			delete(next.rows, k)
		}
	}
	next.start = max(next.start, int64(math.Ceil(floor/float64(bucket)))*bucket)
	s.mu.Lock()
	if s.kept[key] == nil {
		s.order = append(s.order, key)
		if len(s.order) > historyKeys {
			delete(s.kept, s.order[0])
			s.order = s.order[1:]
		}
	}
	s.kept[key] = next
	s.mu.Unlock()
	rows := sortedRows(out, int64(math.Floor(start))-bucket+1, int64(stop))
	for i := range rows {
		rows[i] = copied(rows[i]) // the caller converts units in place
	}
	return rows, nil
}

// ── Lowest and highest sample of each bucket ─────────────────────────────────────────────────────────────────────────

type extremes struct {
	epoch                                int64
	min, minAt, max, maxAt, last, amount float64
}

// envelope returns, per field and in time order, recorded samples only: averaging would hide a pressure spike.
func (s *store) envelope(ctx context.Context, w window, bucket int) (map[string][]extremes, error) {
	if !w.stop.After(w.start) {
		return nil, fail(422, "The start must be before the stop")
	}
	out := map[string][]extremes{}
	err := s.engine.history(ctx, s.db, w, bucket, "envelope", func(epoch int64, name string, n []float64) {
		out[name] = append(out[name], extremes{epoch, n[0], n[1], n[2], n[3], n[4], n[5]})
	})
	if err == nil {
		return out, nil
	}
	if err != errNoEngine {
		log.Printf("history engine: %v; using SQL for this request", err)
		clear(out)
	}
	where, args := w.where(nil)
	if len(w.fields) > 0 {
		args = append(args, w.fields)
		where += fmt.Sprintf(" AND item.key = ANY($%d)", len(args))
	}
	rows, err := s.db.Query(ctx, "SELECT extract(epoch FROM "+fmt.Sprintf(bucketExpression, bucket, "s.t")+")::bigint AS bucket, s.key, (array_agg(s.v ORDER BY s.v ASC))[1], (array_agg(s.t ORDER BY s.v ASC))[1], "+
		"(array_agg(s.v ORDER BY s.v DESC))[1], (array_agg(s.t ORDER BY s.v DESC))[1], (array_agg(s.v ORDER BY s.t DESC))[1], count(s.v) FROM (SELECT time AS t, item.key AS key, "+numericItem+" AS v FROM "+
		table(w.measurement)+" CROSS JOIN LATERAL jsonb_each_text(fields) AS item WHERE "+where+") s WHERE s.v IS NOT NULL GROUP BY 1, s.key ORDER BY 1", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var e extremes
		var lowAt, highAt time.Time
		var n int64
		if err := rows.Scan(&e.epoch, &name, &e.min, &lowAt, &e.max, &highAt, &e.last, &n); err != nil {
			return nil, err
		}
		e.minAt, e.maxAt, e.amount = float64(lowAt.UnixMicro())/1e6, float64(highAt.UnixMicro())/1e6, float64(n)
		out[name] = append(out[name], e)
	}
	return out, rows.Err()
}

func at(epoch float64) time.Time { return time.UnixMicro(int64(math.Round(epoch * 1e6))).UTC() }

// envelopeRows puts the extremes into the row shape every chart reads: one row with the lowest samples of the bucket,
// one with the highest. Codes have no meaningful extremes and carry the bucket's last value. Empty buckets stay gaps.
func envelopeRows(env map[string][]extremes, bucket int) []M {
	type two struct{ low, high M }
	found := map[int64]*two{}
	keys := []int64{}
	for name, list := range env {
		for _, e := range list {
			t := found[e.epoch]
			if t == nil {
				begin := float64(e.epoch)
				t = &two{M{"time": iso(at(begin)), "_interval_ms": bucket * 1000}, M{"time": iso(at(begin + float64(bucket)/2)), "_interval_ms": bucket * 1000}}
				found[e.epoch] = t
				keys = append(keys, e.epoch)
			}
			if t.low[name], t.high[name] = e.min, e.max; discrete[name] {
				t.low[name], t.high[name] = e.last, e.last
			}
		}
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	out := make([]M, 0, 2*len(keys))
	for _, k := range keys {
		out = append(out, found[k].low, found[k].high)
	}
	return out
}

type mark struct{ t, v float64 }

func marks(list []extremes) []mark {
	out := []mark{}
	for _, e := range list {
		low, high := mark{e.minAt, e.min}, mark{e.maxAt, e.max}
		if low.t > high.t {
			low, high = high, low
		}
		out = append(out, low)
		if low != high {
			out = append(out, high)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].t < out[j].t })
	return out
}

// gaps lists stretches without a recorded sample, in milliseconds, so a chart can break its line there. A single missing
// bucket is one late sample, not a dropout.
func gaps(list []extremes, t0, t1 float64, step int) [][2]int64 {
	out := [][2]int64{}
	if step == 0 {
		return out
	}
	present := map[int64]bool{}
	for _, e := range list {
		present[e.epoch] = true
	}
	size, run := int64(step), int64(-1)
	add := func(from, to int64) {
		if to-from > 1500*size {
			out = append(out, [2]int64{from, to})
		}
	}
	for edge := int64(math.Floor(t0/float64(step))) * size; edge < int64(t1)+size; edge += size {
		if present[edge] {
			if run >= 0 {
				add(run*1000, edge*1000)
			}
			run = -1
		} else if run < 0 {
			run = edge
		}
	}
	if run >= 0 {
		add(run*1000, int64(t1*1000))
	}
	return out
}
