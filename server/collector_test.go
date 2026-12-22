package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCollectorNeverWritesAndNamesCannotBecomeConfiguration(t *testing.T) {
	reg := M{"field_name": "x\"\n[[outputs.file]]", "register_type": "holding", "function_code": 3, "address": 5, "data_type": "UINT32", "byte_order": "ABCD", "scale": 0.0, "offset": -251.0,
		"raw_max": 4211081215.0}
	setpoint := M{"field_name": "set", "register_type": "holding", "function_code": 16, "address": 6, "data_type": "FLOAT32", "byte_order": "CDAB", "scale": 1.0}
	device := M{"id": 1, "name": "A\n[[outputs.exec]]", "device_type": "catpowerpack", "ip_address": "192.0.2.1", "port": 502, "slave_id": 1, "protocol": "tcp", "timeout": "1s", "measurement_name": "m",
		"generator_slot": "gs1", "registers": []M{reg, setpoint}}
	text := collectorConfig([]M{device}, 0)
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "[[outputs.") && line != "[[outputs.postgresql]]" {
			t.Errorf("a name became configuration: %s", line)
		}
	}
	for _, want := range []string{"interval = \"5s\"", "address = [5, 6]", "raw > 4211081215.0", "* 1.0 + -251.0", "generator_slot = \"gs1\""} {
		if !strings.Contains(text, want) {
			t.Errorf("missing: %s", want)
		}
	}
	if strings.Contains(text, `name = "set"`) {
		t.Error("a register that is only written must not be polled")
	}
}

func TestDecimalsAreWrittenAsBefore(t *testing.T) {
	for v, want := range map[float64]string{1: "1.0", 0.453592: "0.453592", 6.103515625e-05: "6.103515625e-05", -2000000: "-2000000.0", 0: "0.0", 1e16: "1e+16"} {
		if got := decimal(v); got != want {
			t.Errorf("%v: %s, want %s", v, got, want)
		}
	}
}

func TestSplitAndRequestFiles(t *testing.T) {
	folder := t.TempDir()
	put := func(name, text string) { _ = os.WriteFile(filepath.Join(folder, name), []byte(text), 0o600) }
	if requestFill(folder) != 0 || splitCollector(folder) {
		t.Error("both are off without a file")
	}
	put("modbus_requests.json", `{"enabled": true, "max_fill": 8}`)
	put("collector_split.json", `{"enabled": true}`)
	if requestFill(folder) != 8 || !splitCollector(folder) {
		t.Error("not read")
	}
	put("modbus_requests.json", `{"enabled": true, "max_fill": 500}`)
	if requestFill(folder) != 0 {
		t.Error("too large a gap must be refused")
	}
}
