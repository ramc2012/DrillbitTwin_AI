package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// engine is the Rust calculation process (native/engine). It has no access to the PLC, the database or the network:
// everything it works on is sent to it. If it stops, it is started again at the next request; history then uses SQL.
type engine struct {
	path    string
	mu      sync.Mutex
	in      io.WriteCloser
	waiting map[uint32]chan engineAnswer
	next    uint32
	failed  time.Time
	writing sync.Mutex
}

type engineAnswer struct {
	body []byte
	err  error
}

const (
	frameCall = iota + 1
	frameHistory
	frameData
	frameEnd
	frameAbandon
)

var errNoEngine = errors.New("the calculation engine is not installed")

func (e *engine) state() string {
	if e.path == "" {
		return "sql (engine not installed)"
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.in == nil && !e.failed.IsZero() {
		return "sql (engine stopped)"
	}
	return "rust"
}

func (e *engine) start() error { // e.mu is held
	if e.in != nil {
		return nil
	}
	if e.path == "" {
		return errNoEngine
	}
	if time.Since(e.failed) < 2*time.Second {
		return errors.New("the calculation engine is restarting")
	}
	cmd := exec.Command(e.path)
	hideWindow(cmd)
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		e.failed = time.Now()
		return fmt.Errorf("the calculation engine did not start: %w", err)
	}
	e.in, e.waiting = in, map[uint32]chan engineAnswer{}
	go e.listen(cmd, in, out)
	return nil
}

func (e *engine) listen(cmd *exec.Cmd, in io.WriteCloser, out io.Reader) {
	r := bufio.NewReaderSize(out, 1<<16)
	for {
		var head [9]byte
		if _, err := io.ReadFull(r, head[:]); err != nil {
			break
		}
		body := make([]byte, binary.LittleEndian.Uint32(head[:])-5)
		if _, err := io.ReadFull(r, body); err != nil {
			break
		}
		answer := engineAnswer{body: body}
		if head[8] != 0 {
			answer = engineAnswer{err: errors.New(string(body))}
		}
		id := binary.LittleEndian.Uint32(head[4:])
		e.mu.Lock()
		if c := e.waiting[id]; c != nil {
			c <- answer
			delete(e.waiting, id)
		}
		e.mu.Unlock()
	}
	_ = in.Close()
	_ = cmd.Process.Kill()
	err := cmd.Wait()
	log.Printf("calculation engine stopped (%v); it is started again when needed", err)
	e.mu.Lock()
	for _, c := range e.waiting {
		c <- engineAnswer{err: errors.New("the calculation engine stopped")}
	}
	e.in, e.waiting, e.failed = nil, nil, time.Now()
	e.mu.Unlock()
}

func (e *engine) close() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.in != nil {
		_ = e.in.Close() // it ends by itself
	}
}

// open reserves a request number and returns how to send frames for it.
func (e *engine) open() (id uint32, send func(kind byte, body []byte) error, answer chan engineAnswer, err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.start(); err != nil {
		return 0, nil, nil, err
	}
	e.next++
	id, answer = e.next, make(chan engineAnswer, 1)
	e.waiting[id] = answer
	in := e.in
	return id, func(kind byte, body []byte) error {
		var head [9]byte
		binary.LittleEndian.PutUint32(head[:], uint32(len(body)+5))
		binary.LittleEndian.PutUint32(head[4:], id)
		head[8] = kind
		e.writing.Lock()
		defer e.writing.Unlock()
		if _, err := in.Write(head[:]); err != nil {
			return err
		}
		_, err := in.Write(body)
		return err
	}, answer, nil
}

func (e *engine) forget(id uint32) {
	e.mu.Lock()
	delete(e.waiting, id)
	e.mu.Unlock()
}

// call runs one calculation: JSON in, JSON out.
func (e *engine) call(ctx context.Context, name string, input, output any) error {
	body, err := toJSON(input)
	if err != nil {
		return err
	}
	id, send, answer, err := e.open()
	if err != nil {
		return err
	}
	if err := send(frameCall, append([]byte(name+"\n"), body...)); err != nil {
		e.forget(id)
		return err
	}
	select {
	case a := <-answer:
		if a.err != nil {
			return fmt.Errorf("%s: %w", name, a.err)
		}
		return json.Unmarshal(a.body, output)
	case <-ctx.Done():
		e.forget(id)
		return ctx.Err()
	}
}

type pieces struct {
	send func(byte, []byte) error
	held bytes.Buffer
}

func (p *pieces) Write(b []byte) (int, error) {
	p.held.Write(b)
	if p.held.Len() >= 1<<18 {
		return len(b), p.flush()
	}
	return len(b), nil
}

func (p *pieces) flush() error {
	err := p.send(frameData, p.held.Bytes())
	p.held.Reset()
	return err
}

// history streams the window's samples from PostgreSQL to the engine and reports its buckets in time order.
func (e *engine) history(ctx context.Context, db *pgxpool.Pool, w window, bucket int, envelope bool, each func(int64, string, []float64)) error {
	if e.path == "" {
		return errNoEngine
	}
	id, send, answer, err := e.open()
	if err != nil {
		return err
	}
	settings, _ := toJSON(M{"envelope": envelope, "bucket": bucket, "only": w.fields, "discrete": codeNames})
	out := &pieces{send: send}
	if err = send(frameHistory, settings); err == nil {
		var conn *pgxpool.Conn
		if conn, err = db.Acquire(ctx); err == nil {
			_, err = conn.Conn().PgConn().CopyTo(ctx, out, "COPY (SELECT time, fields FROM "+table(w.measurement)+" WHERE "+w.literals()+") TO STDOUT (FORMAT binary)")
			conn.Release()
		}
	}
	if err == nil {
		if err = out.flush(); err == nil {
			err = send(frameEnd, nil)
		}
	}
	if err != nil {
		e.forget(id)
		_ = send(frameAbandon, nil)
		return err
	}
	var a engineAnswer
	select {
	case a = <-answer:
	case <-ctx.Done():
		e.forget(id)
		return ctx.Err()
	}
	if a.err != nil {
		return a.err
	}
	names := map[string]string{}
	for line := range bytes.Lines(a.body) {
		parts := strings.Split(strings.TrimSuffix(string(line), "\n"), "\t")
		if len(parts) < 3 {
			return errors.New("unexpected history line")
		}
		name, known := names[parts[1]]
		if !known {
			if err := json.Unmarshal([]byte(parts[1]), &name); err != nil {
				return err
			}
			names[parts[1]] = name
		}
		epoch, err := strconv.ParseInt(parts[0], 10, 64)
		numbers := make([]float64, len(parts)-2)
		for i, text := range parts[2:] {
			if numbers[i], err = strconv.ParseFloat(text, 64); err != nil {
				return err
			}
		}
		each(epoch, name, numbers)
	}
	return nil
}
