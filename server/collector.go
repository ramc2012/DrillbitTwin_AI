package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// The configuration of Telegraf, which reads the PLCs (read functions only) and stores the samples. The launcher starts
// the collector again when this file changes.

const (
	generatorInterval = "5s" // generator values move slowly, and the 500 ms drilling cycle must not wait for them
	powerpackFile     = "telegraf-powerpacks.conf"
)

var wireTypes = map[string]string{"FLOAT32": "FLOAT32-IEEE", "FLOAT64": "FLOAT64-IEEE", "FLOAT16": "FLOAT16-IEEE"}

// comment keeps a name on its own line, so that it cannot become configuration.
func comment(s string) string {
	return strings.Map(func(c rune) rune {
		if c < ' ' || c == 0x7f {
			return ' '
		}
		return c
	}, s)
}

func quoted(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(comment(s)) + `"`
}

// decimal writes a number so that it is always read back as a floating-point one: 1 becomes 1.0.
func decimal(v float64) string {
	if e := math.Abs(v); e != 0 && (e < 1e-4 || e >= 1e16) {
		return strconv.FormatFloat(v, 'e', -1, 64)
	}
	s := strconv.FormatFloat(v, 'f', -1, 64)
	if !strings.Contains(s, ".") {
		s += ".0"
	}
	return s
}

func telemetryAddress() string {
	address := strings.Replace(or(os.Getenv("TIMESCALE_DATABASE_URL"), os.Getenv("DATABASE_URL")), "postgresql+psycopg2://", "postgresql://", 1)
	return address
}

func scaleOf(reg M) float64 {
	if s, ok := float(reg["scale"]); ok && s != 0 { // Telegraf does not start with a scale of 0
		return s
	}
	return 1
}

func whole(v any, fallback int) int {
	if n, ok := v.(int); ok {
		return n
	}
	return fallback
}

func registerAddress(reg M) int { return whole(reg["address"], 0) }

func byteOrder(reg M) string {
	if o := str(reg["byte_order"]); slices.Contains([]string{"ABCD", "DCBA", "BADC", "CDAB", "AB", "BA"}, o) {
		return o
	}
	return "ABCD"
}

// requestFill is how many unused registers may be read along to need fewer requests; 0 = off. The file is written by
// modbus_optimize.py only after a test read on the real device.
func requestFill(folder string) int {
	var cfg struct {
		Enabled any `json:"enabled"`
		Fill    any `json:"max_fill"`
	}
	text, err := os.ReadFile(filepath.Join(folder, "modbus_requests.json"))
	if err != nil || json.Unmarshal(text, &cfg) != nil || cfg.Enabled != true {
		return 0
	}
	if n, ok := loose(cfg.Fill); ok && n >= 1 && n <= 120 {
		return int(n)
	}
	return 0
}

func splitCollector(folder string) bool {
	var cfg struct {
		Enabled any `json:"enabled"`
	}
	text, err := os.ReadFile(filepath.Join(folder, "collector_split.json"))
	return err == nil && json.Unmarshal(text, &cfg) == nil && cfg.Enabled == true
}

type collector struct{ strings.Builder }

func (c *collector) line(format string, args ...any) { fmt.Fprintf(c, format+"\n", args...) }

func of(registers []M, function int, kind string) []M {
	out := []M{}
	for _, reg := range registers {
		if code, set := reg["function_code"].(int); set && code == function || !set && reg["register_type"] == kind {
			out = append(out, reg)
		}
	}
	return out
}

func (c *collector) registers(title, kind string, list []M, raw bool) {
	if len(list) == 0 {
		return
	}
	c.line("  %s = [", title)
	for _, reg := range list {
		stored := str(reg["data_type"])
		wire, order, first := or(wireTypes[stored], stored), byteOrder(reg), registerAddress(reg)
		if wire == "INT16" || wire == "UINT16" || wire == "FLOAT16-IEEE" {
			order = order[:2]
		}
		words := 1
		switch stored {
		case "FLOAT32", "FLOAT32-IEEE", "INT32", "UINT32":
			words = 2
		case "FLOAT64", "FLOAT64-IEEE", "INT64", "UINT64":
			words = 4
		}
		addresses := make([]string, words)
		for i := range addresses {
			addresses[i] = strconv.Itoa(first + i)
		}
		scale := "scale = " + decimal(scaleOf(reg)) + ", "
		if raw { // offset and validity cannot be expressed here: the processor applies them together with the scale
			scale = ""
		}
		c.line("    { name = %s, byte_order = %s, data_type = %s, %saddress = [%s] },", quoted(storedName(kind, str(reg["field_name"]), stored)), quoted(order), quoted(wire), scale,
			strings.Join(addresses, ", "))
	}
	c.line("  ]\n")
}

func (c *collector) bits(title string, list []M) {
	if len(list) == 0 {
		return
	}
	c.line("  %s = [", title)
	for _, reg := range list {
		c.line("    { name = %s, address = [%d] },", quoted(str(reg["field_name"])), registerAddress(reg))
	}
	c.line("  ]\n")
}

// requests describes the same registers as a few larger reads; "" when one of them cannot be described that way.
func requests(device M, holding, input []M, fill int) string {
	type key struct{ register, order string }
	groups, order := map[key][]M{}, []key{}
	for _, part := range []struct {
		name string
		list []M
	}{{"holding", holding}, {"input", input}} {
		for _, reg := range part.list {
			k := key{part.name, byteOrder(reg)}
			if len(k.order) != 4 || !slices.Contains([]string{"FLOAT32", "FLOAT64", "FLOAT16", "INT16", "INT32", "INT64", "UINT16", "UINT32", "UINT64"}, plainType(reg)) {
				return ""
			}
			if groups[k] == nil {
				order = append(order, k)
			}
			groups[k] = append(groups[k], reg)
		}
	}
	c := &collector{}
	for _, k := range order {
		list := groups[k]
		sort.SliceStable(list, func(i, j int) bool { return registerAddress(list[i]) < registerAddress(list[j]) })
		c.line("  [[inputs.modbus.request]]\n    slave_id = %d\n    byte_order = %s\n    register = %s\n    optimization = \"max_insert\"\n    optimization_max_register_fill = %d\n    fields = [",
			whole(device["slave_id"], 1), quoted(k.order), quoted(k.register), fill)
		for _, reg := range list {
			c.line("      { address = %d, name = %s, type = %s, scale = %s },", registerAddress(reg), quoted(storedName(str(device["device_type"]), str(reg["field_name"]), str(reg["data_type"]))),
				quoted(plainType(reg)), decimal(scaleOf(reg)))
		}
		c.line("    ]\n")
	}
	return c.String()
}

func plainType(reg M) string {
	return strings.ReplaceAll(strings.ToUpper(str(reg["data_type"])), "-IEEE", "")
}

// scaling is the processor that turns raw controller values into engineering ones and drops the codes CAT uses for "not
// available", so a bad reading is missing instead of plausible.
func scaling(registers []M) string {
	c := &collector{}
	c.line("# Generated from the Modbus register configuration. Raw controller value -> engineering\n# value: value = raw * scale + offset. Readings outside the valid raw band are CAT\n" +
		"# not-available/error codes and are discarded, never scaled.\ndef apply(metric):")
	list := slices.Clone(registers)
	sort.SliceStable(list, func(i, j int) bool { return registerAddress(list[i]) < registerAddress(list[j]) })
	for _, reg := range list {
		name, offset := quoted(str(reg["field_name"])), 0.0
		if o, ok := float(reg["offset"]); ok {
			offset = o
		}
		c.line("    if %s in metric.fields:\n        raw = metric.fields[%s]", name, name)
		checks := []string{}
		if low, ok := float(reg["raw_min"]); ok {
			checks = append(checks, "raw < "+decimal(low))
		}
		if high, ok := float(reg["raw_max"]); ok {
			checks = append(checks, "raw > "+decimal(high))
		}
		set := fmt.Sprintf("metric.fields[%s] = float(raw) * %s + %s", name, decimal(scaleOf(reg)), decimal(offset))
		if len(checks) > 0 {
			c.line("        if %s:\n            metric.fields.pop(%s)\n        else:\n            %s", strings.Join(checks, " or "), name, set)
		} else {
			c.line("        %s", set)
		}
	}
	c.line("    if len(metric.fields) == 0:\n        return None\n    return metric")
	return c.String()
}

// collectorConfig is the whole file for these devices (enabled ones, with their registers).
func collectorConfig(devices []M, fill int) string {
	c := &collector{}
	c.line(`[agent]
  interval = "500ms"
  round_interval = true
  metric_batch_size = 1000
  metric_buffer_limit = 10000
  collection_jitter = "0s"
  flush_interval = "500ms"
  flush_jitter = "0s"
  precision = ""
  hostname = "modbus"
  omit_hostname = false

[[inputs.internal]]
  collect_memstats = true

[[outputs.postgresql]]
  connection = %s
  schema = "telemetry"
  tags_as_jsonb = true
  fields_as_jsonb = true
  timestamp_column_name = "time"
  timestamp_column_type = "timestamp with time zone"
  namepass = ["modbus", "realtime_drilling", "witsml"]
  create_templates = []
  add_column_templates = []
`, quoted(telemetryAddress()))
	if len(devices) == 0 {
		c.line("# No Modbus devices configured or enabled.")
		return c.String()
	}
	type scaled struct {
		source string
		names  []string
	}
	groups := map[string]*scaled{}
	for _, d := range devices {
		name, kind := str(d["name"]), str(d["device_type"])
		registers := d["registers"].([]M)
		if str(d["ip_address"]) == "" {
			c.line("# Skipped '%s': no IP address configured\n", comment(name))
			continue
		}
		if len(registers) == 0 {
			c.line("# Skipped '%s': no registers configured\n", comment(name))
			continue
		}
		holding, input, coils, discrete := of(registers, 3, "holding"), of(registers, 4, "input"), of(registers, 1, "coil"), of(registers, 2, "discrete")
		c.line("# ── %s (%s) ──\n[[inputs.modbus]]\n  name = %s\n  slave_id = %d\n  timeout = %s\n  name_override = \"modbus\"", comment(name), comment(kind), quoted(or(str(d["measurement_name"]), "rig_sensors")),
			whole(d["slave_id"], 1), quoted(or(str(d["timeout"]), "1s")))
		interval := strings.TrimSpace(str(d["poll_interval"]))
		if isGenerator(kind) {
			interval = or(interval, generatorInterval)
		}
		if interval != "" {
			c.line("  interval = %s", quoted(interval))
		}
		body := ""
		if fill > 0 && kind == "daq10" && d["protocol"] == "tcp" && len(coils) == 0 && len(discrete) == 0 {
			body = requests(d, holding, input, fill)
		}
		style := "register"
		if body != "" {
			style = "request"
		}
		c.line("  configuration_type = %s", quoted(style))
		if d["protocol"] == "tcp" {
			c.line("  controller = %s\n", quoted(fmt.Sprintf("tcp://%s:%d", str(d["ip_address"]), whole(d["port"], 502))))
		} else {
			c.line("  controller = \"file:///dev/ttyUSB0\"\n  baud_rate = %d\n  data_bits = 8\n  parity = \"N\"\n  stop_bits = 1\n", whole(d["baud_rate"], 9600))
		}
		if body != "" {
			c.WriteString(body)
		} else {
			c.registers("holding_registers", kind, holding, isGenerator(kind))
			c.registers("input_registers", kind, input, isGenerator(kind))
		}
		c.bits("coils", coils)
		c.bits("discrete_inputs", discrete)
		c.line("  [inputs.modbus.tags]\n    device_name = %s\n    device_type = %s\n    rig_id = \"E-1400-1\"", quoted(name), quoted(kind))
		if slot := str(d["generator_slot"]); slot != "" && isGenerator(kind) {
			c.line("    generator_slot = %s", quoted(slot))
		}
		c.line("")
		if isGenerator(kind) {
			source := scaling(registers)
			if groups[source] == nil {
				groups[source] = &scaled{source: source}
			}
			groups[source].names = append(groups[source].names, name)
		}
	}
	list := make([]*scaled, 0, len(groups))
	for _, g := range groups {
		slices.Sort(g.names)
		list = append(list, g)
	}
	slices.SortFunc(list, func(a, b *scaled) int { return slices.Compare(a.names, b.names) })
	for i, g := range list {
		names := make([]string, len(g.names))
		for j, n := range g.names {
			names[j] = quoted(n)
		}
		c.line("# ── Generator scaling/offset (read-only transform of collected values) ──\n[[processors.starlark]]\n  order = %d\n  source = '''\n%s'''\n  [processors.starlark.tagpass]\n    device_name = [%s]\n",
			i+1, g.source, strings.Join(names, ", "))
	}
	return c.String()
}

// replaceFile leaves either the old or the new file, never half of one, whatever happens meanwhile.
func replaceFile(path, text string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	out, err := os.CreateTemp(filepath.Dir(path), "new-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(out.Name())
	_, err = out.WriteString(text)
	if err = errors.Join(err, out.Sync(), out.Close()); err != nil {
		return err
	}
	return os.Rename(out.Name(), path)
}

func (a *app) writeCollector(ctx context.Context) error {
	path := os.Getenv("TELEGRAF_CONF_PATH")
	if path == "" {
		log.Print("TELEGRAF_CONF_PATH is not set: the collector's configuration is not written")
		return nil
	}
	a.collecting.Lock()
	defer a.collecting.Unlock()
	devices, err := a.devices(ctx, a.db, "WHERE is_enabled ORDER BY id")
	if err != nil {
		return err
	}
	folder := filepath.Dir(path)
	fill, packs := requestFill(folder), filepath.Join(folder, powerpackFile)
	if !splitCollector(folder) {
		if err := replaceFile(path, collectorConfig(devices, fill)); err != nil {
			return err
		}
		// a second collector must not go on reading the same controllers from an old file
		if err := os.Rename(packs, packs+".disabled"); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return nil
	}
	generators := func(d M) bool { return isGenerator(str(d["device_type"])) }
	drilling := slices.DeleteFunc(slices.Clone(devices), generators)
	only := slices.DeleteFunc(slices.Clone(devices), func(d M) bool { return !generators(d) })
	if err := replaceFile(path, collectorConfig(drilling, fill)); err != nil {
		return err
	}
	return replaceFile(packs, collectorConfig(only, fill))
}
