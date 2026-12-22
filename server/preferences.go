package main

import (
	"context"
	"encoding/json"
	"strings"
	"time"
)

// The settings table also holds the central-sync token, camera passwords and engineering settings. Those have their own
// endpoints with their own permission checks. Only screen layouts and labels pass through here; any other key is refused,
// so a new server-side setting is private unless someone lists it.
func screenKey(key string) bool {
	switch key {
	case "rig_name", "drillingTwinUnits_v1", "edr-global-preferences":
		return true
	}
	for _, prefix := range []string{"drillingTwinLayout_", "camera_dashboard", "drilling_overview", "edr-", "edr_", "drillbit.edr"} {
		if strings.HasPrefix(key, prefix) {
			return true
		}
	}
	return false
}

// preference returns a stored setting; text that is not JSON comes back as text, a missing one as nil.
func preference(ctx context.Context, db querier, key string) (any, error) {
	row, err := one(ctx, db, "SELECT value FROM system_preferences WHERE key=$1", key)
	if row == nil || err != nil {
		return nil, err
	}
	text, ok := row["value"].(string)
	if !ok {
		return nil, nil
	}
	var v any
	if json.Unmarshal([]byte(text), &v) != nil {
		return text, nil
	}
	return v, nil
}

func savePreference(ctx context.Context, db querier, key string, v any) error {
	text, err := toJSON(v)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, "INSERT INTO system_preferences (key, value, updated_at) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=$3", key, string(text), now())
	return err
}

func (a *app) preferences() {
	key := func(r *request) (string, error) {
		if k := r.PathValue("key"); screenKey(k) {
			return k, nil
		}
		return "", fail(403, "This setting is not a screen preference")
	}
	a.handle("GET /preferences/{key}", anyUser, func(r *request) (any, error) {
		k, err := key(r)
		if err != nil {
			return nil, err
		}
		v, err := preference(r.Context(), a.db, k)
		return M{"key": k, "value": v}, err
	})
	a.handle("POST /preferences/{key}", anyUser, func(r *request) (any, error) {
		k, err := key(r)
		if err != nil {
			return nil, err
		}
		var v any
		if err := r.json(&v); err != nil {
			return nil, err
		}
		if err := savePreference(r.Context(), a.db, k, v); err != nil {
			return nil, err
		}
		a.live.hub.event(M{"_type": "preference_updated", "key": k, "value": v}) // every other screen follows
		return M{"key": k, "value": v}, nil
	})
}

func localStamp() string { return time.Now().Format("2006-01-02T15:04:05.000000") }

// event sends every screen something that is not a reading.
func (h *hub) event(m M) {
	m["_broadcast_time"] = localStamp()
	if text, err := toJSON(clean(m)); err == nil {
		h.publish(text)
	}
}
