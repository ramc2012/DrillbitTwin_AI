package main

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// connect opens the pool. It does not wait for the database: the server also starts while the database is recovering.
func connect(ctx context.Context, address string) (*pgxpool.Pool, error) {
	address = strings.Replace(address, "postgresql+psycopg2://", "postgresql://", 1)
	cfg, err := pgxpool.ParseConfig(address)
	if err != nil {
		return nil, errors.New("DATABASE_URL is not a valid PostgreSQL address")
	}
	cfg.MaxConns = 16
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	cfg.ConnConfig.RuntimeParams["application_name"] = "drillbit-server"
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	return pgxpool.NewWithConfig(ctx, cfg)
}

// all returns the rows as JSON objects by column name: whole numbers as int, "timestamp" columns (UTC) as naive.
func all(ctx context.Context, db querier, sql string, args ...any) ([]M, error) {
	rows, err := db.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []M{}
	for rows.Next() {
		values, err := rows.Values()
		if err != nil {
			return nil, err
		}
		row := make(M, len(values))
		for i, f := range rows.FieldDescriptions() {
			v := values[i]
			switch x := v.(type) {
			case time.Time:
				if v = any(x.UTC()); f.DataTypeOID == pgtype.TimestampOID {
					v = naive{x}
				}
			case int32:
				v = int(x)
			case int64:
				v = int(x)
			}
			row[f.Name] = v
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// one returns the first row, or nil.
func one(ctx context.Context, db querier, sql string, args ...any) (M, error) {
	rows, err := all(ctx, db, sql, args...)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return rows[0], nil
}

// insert stores a row and returns it as it was stored.
func insert(ctx context.Context, db querier, table string, row M) (M, error) {
	names, marks, args := []string{}, []string{}, []any{}
	for name, value := range row {
		names = append(names, `"`+name+`"`)
		args = append(args, value)
		marks = append(marks, fmt.Sprintf("$%d", len(args)))
	}
	return one(ctx, db, "INSERT INTO "+table+" ("+strings.Join(names, ",")+") VALUES ("+strings.Join(marks, ",")+") RETURNING *", args...)
}

// change updates the row with this key and returns it, or nil when there is none.
func change(ctx context.Context, db querier, table, key string, id any, row M) (M, error) {
	sets, args := []string{}, []any{id}
	for name, value := range row {
		args = append(args, value)
		sets = append(sets, fmt.Sprintf(`"%s"=$%d`, name, len(args)))
	}
	return one(ctx, db, "UPDATE "+table+" SET "+strings.Join(sets, ",")+" WHERE "+key+"=$1 RETURNING *", args...)
}

func (a *app) transaction(ctx context.Context, work func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, a.db, work)
}

// columns lists a struct's fields under their json names. Nothing from a request ever becomes a column name.
func columns(v any) M {
	value, out := reflect.ValueOf(v), M{}
	for i := range value.NumField() {
		if name, _, _ := strings.Cut(value.Type().Field(i).Tag.Get("json"), ","); name != "" && name != "-" {
			out[name] = value.Field(i).Interface()
		}
	}
	return out
}

func duplicate(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func now() time.Time { return time.Now().UTC().Truncate(time.Microsecond) }

func str(v any) string { s, _ := v.(string); return s }

// float reads any number the database or JSON can hold.
func float(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case float32:
		return float64(x), true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case int32:
		return float64(x), true
	}
	return 0, false
}

func or[T comparable](v, fallback T) T {
	var zero T
	if v == zero {
		return fallback
	}
	return v
}

func value[T any](p *T) T {
	var zero T
	if p == nil {
		return zero
	}
	return *p
}
