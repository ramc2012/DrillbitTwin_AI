import type { ReactNode } from 'react';
import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Clock3,
  Database,
  Download,
  Gauge,
  HeartPulse,
  Search,
  Settings,
  ShieldCheck,
  Wifi,
  Wrench,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { AnalyticsLayout, Panel, ScoreGauge } from "./AnalyticsLayout";
import {
  AnalyticsTabs,
  Bars,
  DataTable,
  Metrics,
  PALETTE,
  Trend,
  show,
} from "./AnalyticsWidgets";
import useAnalyticsData from "./useAnalyticsData";
import { analyticsColors as C } from "./analyticsTheme";

const tabs = [
  "Data Confidence",
  "Analytics Accuracy",
  "Sensor Health",
  "Model Performance",
];
const sensors = [
  ["Hookload", "hookLoad", "HL-001", "Mechanics", "t"],
  ["WOB", "wob", "WOB-001", "Drilling", "t"],
  ["RPM (Rotary)", "rpm", "RPM-001", "Drilling", "rpm"],
  ["Torque", "torque", "TRQ-001", "Drilling", "kNm"],
  ["SPP / Pump Pressure", "spp", "SPP-001", "Mud System", "bar"],
  ["Flow Rate", "flowIn", "FLOW-001", "Mud System", "L/min"],
  ["Tank Volume", "tankVolume", "TANK-001", "Mud System", "m3"],
  ["Bit Depth", "bitDepth", "DEP-001", "Position", "m"],
  ["Return Flow", "returnFlow", "RFL-001", "Mud System", "L/min"],
  ["Block Position", "blockPosition", "BLK-001", "Position", "m"],
];
const history = Array.from({ length: 25 }, function (_, i) {
  return {
    timestamp: Date.now() - (24 - i) * 3600000,
    good: 93 + Math.sin(i * 1.7) * 1.4,
    warning: 4 + Math.cos(i * 1.3) * 0.8,
    bad: 1 + Math.sin(i * 0.9) * 0.35,
    overall: 93 + Math.sin(i * 1.1) * 1.8,
    sensor: 94 + Math.cos(i * 0.9) * 1.2,
    model: 91 + Math.sin(i * 0.72) * 2,
    healthy: 38 + Math.sin(i * 0.6),
    warningCount: 2 + Math.cos(i * 0.8) * 0.5,
    faulty: 1 + Math.sin(i * 0.7) * 0.2,
    ropModel: 95 + Math.sin(i * 0.7),
    torqueModel: 93 + Math.cos(i * 0.5),
    cleaning: 90 + Math.sin(i * 0.8),
    stuck: 91 + Math.cos(i * 0.7),
    ecd: 94 + Math.sin(i * 0.55),
    npt: 88 + Math.cos(i * 0.65),
  };
});
const badge = function (text, tone?: any) {
  return (
    <span className={"ah-status is-" + (tone || "ok")}>
      {tone === "warning" ? <AlertTriangle size={13} /> : <Check size={13} />}
      {text}
    </span>
  );
};
const Required = function ({ children }: { children?: ReactNode }) {
  return <p className="an-note">{children || "CONFIGURATION REQUIRED"}</p>;
};
const checks = [
  "All critical sensors OK",
  "Data flow stable",
  "No major missing data",
  "Model inputs valid",
];

function Donut(props) {
  const total = props.items.reduce(function (sum, item) {
    return sum + item.value;
  }, 0);
  return (
    <Panel title={props.title}>
      <div className="ah-donut-wrap">
        {props.disabled ? (
          <Required />
        ) : (
          <>
            <div className="ah-donut">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={props.items}
                    dataKey="value"
                    innerRadius="62%"
                    outerRadius="90%"
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {props.items.map(function (item, index) {
                      return (
                        <Cell
                          key={item.label}
                          fill={item.color || PALETTE[index]}
                        />
                      );
                    })}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div>
                <small>{props.label || "Total"}</small>
                <b>{props.center}</b>
              </div>
            </div>
            <div className="ah-legend">
              {props.items.map(function (item, index) {
                return (
                  <div key={item.label}>
                    <i style={{ background: item.color || PALETTE[index] }} />
                    <span>{item.label}</span>
                    <b>
                      {item.detail ||
                        Math.round((item.value / total) * 100) + "%"}
                    </b>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
function Checks(props) {
  return (
    <Panel title={props.title}>
      <div className="ah-checklist">
        {props.disabled ? (
          <Required />
        ) : (
          props.items.map(function (item) {
            return (
              <div key={item}>
                <Check size={16} />
                {item}
              </div>
            );
          })
        )}
      </div>
    </Panel>
  );
}
function Confidence(props) {
  return (
    <Panel title="Overall Data Confidence">
      <div className="ah-score">
        <ScoreGauge value={96} label="High" noData={!props.demo} />
        <div className="ah-checklist">
          {props.demo ? (
            checks.map(function (item) {
              return (
                <div key={item}>
                  <Check size={16} />
                  {item}
                </div>
              );
            })
          ) : (
            <>
              <div>
                {props.live ? <Wifi size={16} /> : <AlertTriangle size={16} />}
                {props.live
                  ? "Telemetry stream received"
                  : "Live telemetry unavailable"}
              </div>
              <Required />
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}
function FlowStatus(props) {
  const rows = props.demo
    ? [
        ["PLC / S7", "1,200", "85", badge("Normal")],
        ["Edge Server", "1,180", "92", badge("Normal")],
        ["Sensor Network", "950", "110", badge("Normal")],
        ["WITSML / OPC", "300", "150", badge("Warning", "warning")],
        ["Database", "1,200", "60", badge("Normal")],
      ]
    : [
        [
          "PLC / S7",
          "--",
          (props.payload._meta && props.payload._meta.age_ms) || "--",
          props.live ? badge("Received") : badge("Offline", "warning"),
        ],
        ["Edge Server", "--", "--", "CONFIGURATION REQUIRED"],
        ["Sensor Network", "--", "--", "SENSOR MAPPING REQUIRED"],
        ["WITSML / OPC", "--", "--", "CONFIGURATION REQUIRED"],
        ["Database", "--", "--", "CONFIGURATION REQUIRED"],
      ];
  return (
    <Panel title="Data Flow Status">
      <DataTable
        columns={["Source", "Records/min", "Latency (ms)", "Status"]}
        rows={rows}
      />
    </Panel>
  );
}
function DataConfidence(props) {
  const rows = sensors.slice(0, 9).map(function (sensor) {
    return [
      sensor[0],
      props.demo
        ? badge("Healthy")
        : props.live && props.payload[sensor[1]] != null
          ? badge("Received")
          : badge("Missing", "warning"),
      props.demo ? "98%" : "--",
      props.demo ? (
        <div className="ah-mini-bar">
          <i style={{ width: "98%" }} />
        </div>
      ) : (
        "CONFIG REQUIRED"
      ),
    ];
  });
  return (
    <div className="ah-screen">
      <div className="ah-grid ah-confidence-top">
        <Confidence demo={props.demo} live={props.live} />
        <Panel title="Sensor Health">
          <DataTable columns={["Sensor", "Status", "Health", ""]} rows={rows} />
        </Panel>
        <div className="ah-stack">
          <Trend
            title="Data Quality Trend (Selected Range)"
            data={props.demo ? history : []}
            series={[
              { key: "good", label: "Good", unit: "%", color: C.green },
              { key: "warning", label: "Warning", unit: "%", color: C.amber },
              { key: "bad", label: "Bad", unit: "%", color: C.red },
            ]}
            height={180}
            message="DATA QUALITY CONFIGURATION REQUIRED"
          />
          <Panel title="Data Availability (Selected Range)">
            <div className="ah-source-dials">
              {["PLC", "Sensors", "Edge Server", "Database"].map(
                function (name, i) {
                  return (
                    <div key={name}>
                      <span>{name}</span>
                      <b>
                        {props.demo
                          ? ["99.8%", "99.5%", "99.9%", "99.7%"][i]
                          : "--"}
                      </b>
                    </div>
                  );
                },
              )}
            </div>
          </Panel>
        </div>
      </div>
      <div className="ah-grid ah-bottom">
        <FlowStatus {...props} />
        <Panel title="Event Log (Latest)">
          <DataTable
            columns={["Time", "Event", "Severity"]}
            rows={
              props.demo
                ? [
                    ["14:21", "Data stream restored", badge("Info")],
                    [
                      "12:54",
                      "Missing data from Flow sensor",
                      badge("Warning", "warning"),
                    ],
                    [
                      "10:42",
                      "High latency detected (PLC)",
                      badge("Warning", "warning"),
                    ],
                    ["08:15", "Data quality back to normal", badge("Info")],
                  ]
                : []
            }
            empty="EVENT SERVICE CONFIGURATION REQUIRED"
          />
        </Panel>
        <div className="ah-stack">
          <Donut
            title="Data Quality Distribution"
            center="24.0 hr"
            items={[
              { label: "Good", value: 96, color: C.green, detail: "96%" },
              { label: "Warning", value: 3, color: C.amber, detail: "3%" },
              { label: "Bad", value: 1, color: C.red, detail: "1%" },
            ]}
            disabled={!props.demo}
          />
          <Checks
            title="AI Insights"
            disabled={!props.demo}
            items={[
              "Data quality is stable.",
              "All critical sensors online.",
              "WITSML latency slightly higher.",
              "Continue monitoring for abnormal patterns.",
            ]}
          />
        </div>
      </div>
    </div>
  );
}

const accuracy = [
  ["Hookload (t)", "142.5", "141.8", "0.5%"],
  ["WOB (t)", "12.4", "12.1", "2.4%"],
  ["RPM (rpm)", "98", "96", "2.1%"],
  ["Torque (kNm)", "3.8", "3.7", "2.6%"],
  ["SPP (psi)", "1,120", "1,105", "1.3%"],
  ["Flow (L/min)", "850", "842", "0.9%"],
  ["Bit Depth (m)", "1,245.6", "1,245.0", "0.0%"],
  ["ROP (m/hr)", "22.4", "21.9", "2.2%"],
];
function Accuracy(props) {
  return (
    <div className="ah-screen">
      <div className="ah-grid ah-accuracy-top">
        <Panel title="Overall Analytics Accuracy">
          <ScoreGauge value={94} label="Good" noData={!props.demo} />
          <div className="ah-legend ah-compact">
            {props.demo ? (
              [
                ["Accurate", "94%", C.green],
                ["Within Tolerance", "4%", C.amber],
                ["Out of Tolerance", "2%", C.red],
              ].map(function (item) {
                return (
                  <div key={item[0]}>
                    <i style={{ background: item[2] }} />
                    <span>{item[0]}</span>
                    <b>{item[1]}</b>
                  </div>
                );
              })
            ) : (
              <Required />
            )}
          </div>
        </Panel>
        <Panel title="Parameter Accuracy">
          <DataTable
            columns={[
              "Parameter",
              "Live Value",
              "Model Value",
              "Deviation",
              "Status",
            ]}
            rows={
              props.demo
                ? accuracy.map(function (row) {
                    return [...row, badge("OK")];
                  })
                : []
            }
            empty="MODEL CONFIGURATION REQUIRED"
          />
        </Panel>
        <Trend
          title="Accuracy Trend (Selected Range)"
          data={props.demo ? history : []}
          series={[
            { key: "overall", label: "Overall", unit: "%", color: C.green },
            { key: "sensor", label: "Sensor Based", unit: "%", color: C.cyan },
            { key: "model", label: "Model Based", unit: "%", color: C.amber },
          ]}
          height={205}
          message="MODEL CONFIGURATION REQUIRED"
        />
      </div>
      <div className="ah-grid ah-accuracy-middle">
        <Panel title="Model vs Live Data Comparison">
          <DataTable
            columns={[
              "Parameter",
              "Live Value",
              "Model Value",
              "Difference",
              "% Error",
              "Status",
            ]}
            rows={
              props.demo
                ? accuracy.slice(0, 6).map(function (row, i) {
                    return [
                      row[0],
                      row[1],
                      row[2],
                      ["0.7", "0.3", "2.0", "0.1", "15", "8"][i],
                      row[3],
                      badge("OK"),
                    ];
                  })
                : []
            }
            empty="MODEL CONFIGURATION REQUIRED"
          />
        </Panel>
        <Donut
          title="Parameter Deviation Distribution"
          center="8"
          label="Total Parameters"
          items={[
            {
              label: "Within +/-5%",
              value: 7,
              color: C.green,
              detail: "7 (88%)",
            },
            { label: "5-10%", value: 1, color: C.amber, detail: "1 (12%)" },
            { label: "> 10%", value: 0.01, color: C.red, detail: "0 (0%)" },
          ]}
          disabled={!props.demo}
        />
        <Panel title="Top Deviation Parameters">
          <DataTable
            columns={["Parameter", "Deviation", "% Error"]}
            rows={
              props.demo
                ? [
                    ["WOB (t)", "0.3", "2.4%"],
                    ["Torque (kNm)", "0.1", "2.6%"],
                    ["ROP (m/hr)", "0.5", "2.2%"],
                    ["RPM (rpm)", "2.0", "2.1%"],
                    ["SPP (psi)", "15", "1.3%"],
                  ]
                : []
            }
            empty="MODEL CONFIGURATION REQUIRED"
          />
        </Panel>
      </div>
      <div className="ah-grid ah-bottom">
        <Checks
          title="Data Validation Checks"
          disabled={!props.demo}
          items={[
            "Data timestamp sync",
            "Sensor range validation",
            "Missing data check",
            "Outlier detection",
            "Signal stability",
            "Model input validation",
          ]}
        />
        <Panel title="Analytics Accuracy Log (Latest)">
          <DataTable
            columns={["Time", "Event", "Severity"]}
            rows={
              props.demo
                ? [
                    ["14:25", "Model output within tolerance", badge("Info")],
                    [
                      "13:40",
                      "WOB deviation 2.4% (within limit)",
                      badge("Warning", "warning"),
                    ],
                    ["11:12", "Data back to normal", badge("Info")],
                  ]
                : []
            }
            empty="ANALYTICS LOG CONFIGURATION REQUIRED"
          />
        </Panel>
        <Checks
          title="Insights & Recommendations"
          disabled={!props.demo}
          items={[
            "Analytics accuracy is good.",
            "All key parameters are within tolerance.",
            "Model performance is stable.",
            "No major deviation detected.",
            "Continue monitoring data quality.",
          ]}
        />
      </div>
    </div>
  );
}

function SensorHealth(props) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All Categories");
  const [filter, setFilter] = useState("All Status");
  const records = sensors
    .map(function (item, i) {
      return {
        name: item[0],
        key: item[1],
        tag: item[2],
        group: item[3],
        unit: item[4],
        value: props.payload[item[1]],
        state: props.demo
          ? item[0] === "Tank Volume"
            ? "Warning"
            : "Healthy"
          : props.live && props.payload[item[1]] != null
            ? "Received"
            : "Offline",
        quality: props.demo
          ? [98, 97, 99, 96, 98, 98, 96, 98, 98, 97][i] + "%"
          : "--",
      };
    })
    .filter(function (row) {
      return (
        (!search ||
          (row.name + " " + row.tag)
            .toLowerCase()
            .includes(search.toLowerCase())) &&
        (category === "All Categories" || row.group === category) &&
        (filter === "All Status" || row.state === filter)
      );
    });
  const rows = records.map(function (row, index) {
    return [
      index + 1,
      row.name,
      row.tag,
      row.group,
      show(row.value) + " " + row.unit,
      badge(
        row.state,
        row.state === "Warning" || row.state === "Offline" ? "warning" : "ok",
      ),
      row.quality,
      props.demo ? (
        <div className="ah-mini-bar">
          <i style={{ width: row.quality }} />
        </div>
      ) : (
        "CONFIG REQUIRED"
      ),
    ];
  });
  return (
    <div className="ah-screen">
      <Metrics
        columns={5}
        items={
          props.demo
            ? [
                { label: "Total Sensors", value: 42, unit: "", icon: Database },
                {
                  label: "Healthy",
                  value: 39,
                  unit: "",
                  color: C.green,
                  icon: ShieldCheck,
                  note: "93%",
                },
                {
                  label: "Warning",
                  value: 2,
                  unit: "",
                  color: C.amber,
                  icon: AlertTriangle,
                  note: "5%",
                },
                {
                  label: "Faulty",
                  value: 1,
                  unit: "",
                  color: C.red,
                  icon: AlertTriangle,
                  note: "2%",
                },
                {
                  label: "Offline",
                  value: 0,
                  unit: "",
                  color: C.unknown,
                  icon: Wifi,
                  note: "0%",
                },
              ]
            : [
                {
                  label: "Sensor Health",
                  value: "CONFIGURATION REQUIRED",
                  unit: "",
                  icon: HeartPulse,
                },
              ]
        }
      />
      <div className="ah-grid ah-sensor-main">
        <Panel title="Sensor List">
          <div className="ah-filters">
            <label>
              <Search size={14} />
              <input
                value={search}
                onChange={function (event) {
                  setSearch(event.target.value);
                }}
                placeholder="Search sensor (name, tag, type)..."
              />
            </label>
            <select
              value={category}
              onChange={function (event) {
                setCategory(event.target.value);
              }}
            >
              <option>All Categories</option>
              {[
                ...new Set(
                  sensors.map(function (item) {
                    return item[3];
                  }),
                ),
              ].map(function (item) {
                return <option key={item}>{item}</option>;
              })}
            </select>
            <select
              value={filter}
              onChange={function (event) {
                setFilter(event.target.value);
              }}
            >
              <option>All Status</option>
              <option>Healthy</option>
              <option>Warning</option>
              <option>Received</option>
              <option>Offline</option>
            </select>
            <button
              type="button"
              onClick={function () {
                setSearch("");
                setCategory("All Categories");
                setFilter("All Status");
              }}
            >
              Clear
            </button>
          </div>
          <DataTable
            columns={[
              "#",
              "Sensor Name",
              "Tag",
              "Category",
              "Value",
              "Status",
              "Signal Quality",
              "Last Update",
            ]}
            rows={rows}
            empty="NO SENSORS MATCH FILTER"
          />
        </Panel>
        <div className="ah-stack">
          <Donut
            title="Overall Sensor Health (Selected Range)"
            center="93%"
            label="Healthy"
            items={[
              { label: "Healthy", value: 39, color: C.green, detail: "39" },
              { label: "Warning", value: 2, color: C.amber, detail: "2" },
              { label: "Faulty", value: 1, color: C.red, detail: "1" },
              { label: "Offline", value: 0.01, color: C.unknown, detail: "0" },
            ]}
            disabled={!props.demo}
          />
          <Trend
            title="Sensor Health Trend (Selected Range)"
            data={props.demo ? history : []}
            series={[
              {
                key: "healthy",
                label: "Healthy",
                unit: "count",
                color: C.green,
              },
              {
                key: "warningCount",
                label: "Warning",
                unit: "count",
                color: C.amber,
              },
              { key: "faulty", label: "Faulty", unit: "count", color: C.red },
            ]}
            height={175}
            message="SENSOR HEALTH CONFIGURATION REQUIRED"
          />
        </div>
      </div>
      <div className="ah-grid ah-sensor-bottom">
        <Donut
          title="Signal Quality Distribution"
          center="42"
          label="Total Sensors"
          items={[
            { label: "> 95%", value: 34, color: C.green, detail: "34 (81%)" },
            { label: "80 - 95%", value: 6, color: C.amber, detail: "6 (14%)" },
            { label: "50 - 80%", value: 1, color: C.orange, detail: "1 (2%)" },
            { label: "< 50%", value: 1, color: C.red, detail: "1 (2%)" },
          ]}
          disabled={!props.demo}
        />
        <Panel title="Sensor Type Summary">
          <DataTable
            columns={["Type", "Total", "Healthy (%)"]}
            rows={
              props.demo
                ? [
                    ["Analog", "18", "94%"],
                    ["Digital", "8", "100%"],
                    ["Modbus", "8", "100%"],
                    ["CAN", "4", "100%"],
                    ["WITSML", "2", "100%"],
                  ]
                : []
            }
            empty="SENSOR MAPPING REQUIRED"
          />
        </Panel>
        <Panel title="Sensor Alarms & Events (Latest)">
          <DataTable
            columns={["Time", "Sensor", "Event", "Value", "Severity"]}
            rows={
              props.demo
                ? [
                    [
                      "14:12",
                      "Mud Temp",
                      "Signal fluctuation detected",
                      "42.5 C",
                      badge("Warning", "warning"),
                    ],
                    [
                      "11:48",
                      "Flow Rate",
                      "Intermittent signal",
                      "--",
                      badge("Warning", "warning"),
                    ],
                    [
                      "09:15",
                      "LEL BN",
                      "Signal low",
                      "2.1%",
                      badge("Faulty", "warning"),
                    ],
                  ]
                : []
            }
            empty="EVENT SERVICE CONFIGURATION REQUIRED"
          />
        </Panel>
      </div>
      <div className="ah-grid ah-actions-row">
        <Checks
          title="Sensor Diagnostics"
          disabled={!props.demo}
          items={[
            "All critical sensors online",
            "Signal quality within range",
            "No major communication errors",
            "Sensor calibration valid",
            "Data timestamp synchronized",
            "Continue monitoring for early detection",
          ]}
        />
        <Panel title="Actions">
          <div className="ah-actions">
            <button disabled>
              <Wrench size={15} />
              Sensor Calibration
            </button>
            <button disabled>
              <Settings size={15} />
              Sensor Configuration
            </button>
            <button disabled>
              <Database size={15} />
              View Sensor Mapping
            </button>
            <button disabled>
              <Download size={15} />
              Download Sensor Report
            </button>
          </div>
          <Required>
            CONFIGURATION REQUIRED - actions are disabled; this page sends no
            PLC commands.
          </Required>
        </Panel>
      </div>
    </div>
  );
}

function ModelPerformance(props) {
  const models = [
    [
      "ROP Prediction",
      "Drilling Performance",
      "96%",
      "95%",
      "94%",
      "94%",
      "210",
    ],
    [
      "Torque Limit Monitor",
      "Torque & Drag",
      "93%",
      "92%",
      "91%",
      "92%",
      "320",
    ],
    [
      "Hole Cleaning Risk",
      "Wellbore Intelligence",
      "90%",
      "88%",
      "89%",
      "88%",
      "450",
    ],
    [
      "Stuck Pipe Risk",
      "Predictive Intelligence",
      "92%",
      "91%",
      "90%",
      "90%",
      "380",
    ],
    ["ECD Estimation", "Hydraulics", "95%", "94%", "93%", "94%", "250"],
    [
      "NPT Classification",
      "Rig Performance",
      "89%",
      "87%",
      "86%",
      "86%",
      "520",
    ],
  ];
  return (
    <div className="ah-screen">
      <Metrics
        columns={5}
        items={
          props.demo
            ? [
                {
                  label: "Overall Model Health",
                  value: "92%",
                  unit: "",
                  color: C.green,
                  icon: HeartPulse,
                  note: "Healthy",
                },
                {
                  label: "Active Models",
                  value: 6,
                  unit: "",
                  icon: Database,
                  note: "5 healthy",
                },
                {
                  label: "Prediction Accuracy (Avg.)",
                  value: "94%",
                  unit: "",
                  icon: Gauge,
                  note: "+ 2%",
                },
                {
                  label: "Prediction Latency (Avg.)",
                  value: 280,
                  unit: "ms",
                  icon: Clock3,
                  note: "- 12%",
                },
                {
                  label: "Model Data Coverage",
                  value: "98%",
                  unit: "",
                  icon: Database,
                  note: "Valid input data",
                },
              ]
            : [
                {
                  label: "Model Health",
                  value: "MODEL CONFIGURATION REQUIRED",
                  unit: "",
                  icon: HeartPulse,
                },
              ]
        }
      />
      <div className="ah-grid ah-model-main">
        <Panel title="Model Performance Summary">
          <DataTable
            columns={[
              "Model Name",
              "Purpose",
              "Accuracy",
              "Precision",
              "Recall",
              "F1 Score",
              "Latency (ms)",
              "Status",
            ]}
            rows={
              props.demo
                ? models.map(function (row) {
                    return [...row, badge(
                        row[0] === "NPT Classification" ? "Warning" : "Healthy",
                        row[0] === "NPT Classification" ? "warning" : "ok",
                      )];
                  })
                : []
            }
            empty="MODEL CONFIGURATION REQUIRED"
          />
        </Panel>
        <Trend
          title="Model Accuracy Trend (Selected Range)"
          data={props.demo ? history : []}
          series={[
            {
              key: "ropModel",
              label: "ROP Prediction",
              unit: "%",
              color: C.green,
            },
            {
              key: "torqueModel",
              label: "Torque Monitor",
              unit: "%",
              color: C.cyan,
            },
            {
              key: "cleaning",
              label: "Hole Cleaning",
              unit: "%",
              color: C.amber,
            },
            {
              key: "stuck",
              label: "Stuck Pipe Risk",
              unit: "%",
              color: C.purple,
            },
            { key: "ecd", label: "ECD Estimation", unit: "%", color: C.blue },
            {
              key: "npt",
              label: "NPT Classification",
              unit: "%",
              color: C.red,
            },
          ]}
          height={230}
          message="MODEL CONFIGURATION REQUIRED"
        />
      </div>
      <div className="ah-grid ah-model-bottom">
        <Panel title="Model Input Data Status">
          <DataTable
            columns={[
              "Data Source",
              "Records/min",
              "Data Quality",
              "Missing (%)",
              "Status",
            ]}
            rows={
              props.demo
                ? [
                    ["PLC / S7", "1,200", "99%", "0.5%", badge("Healthy")],
                    ["WITSML", "300", "98%", "0.8%", badge("Healthy")],
                    ["Sensor Network", "950", "97%", "1.2%", badge("Healthy")],
                    ["Edge Server", "1,180", "99%", "0.6%", badge("Healthy")],
                    ["Database", "1,200", "99%", "0.4%", badge("Healthy")],
                  ]
                : []
            }
            empty="MODEL INPUT CONFIGURATION REQUIRED"
          />
        </Panel>
        <Panel title="Feature Importance (ROP Model)">
          {props.demo ? (
            <Bars
              items={[
                ["WOB", 25],
                ["RPM", 18],
                ["Flow Rate", 15],
                ["SPP", 12],
                ["Bit Depth", 10],
                ["Torque", 8],
                ["Mud Weight", 7],
                ["Formation", 5],
              ]}
            />
          ) : (
            <Required />
          )}
        </Panel>
        <Panel title="Model Prediction vs Actual">
          <div className="ah-scatter">
            {props.demo ? (
              Array.from({ length: 42 }, function (_, i) {
                return (
                  <i
                    key={i}
                    style={{
                      left: 4 + ((i * 17) % 91) + "%",
                      bottom: 5 + ((i * 29) % 80) + (i % 3) * 4 + "%",
                    }}
                  />
                );
              })
            ) : (
              <Required />
            )}
            <span>Ideal fit</span>
          </div>
        </Panel>
      </div>
      <div className="ah-grid ah-actions-row">
        <Panel title="Model Alerts & Events (Latest)">
          <DataTable
            columns={["Time", "Model", "Event", "Value", "Severity", "Status"]}
            rows={
              props.demo
                ? [
                    [
                      "14:12",
                      "Hole Cleaning",
                      "Input data missing (Flow)",
                      "--",
                      badge("Warning", "warning"),
                      "Open",
                    ],
                    [
                      "11:48",
                      "ROP Prediction",
                      "Model retrained successfully",
                      "--",
                      badge("Info"),
                      "Closed",
                    ],
                    [
                      "09:15",
                      "Stuck Pipe Risk",
                      "High uncertainty detected",
                      "0.68",
                      badge("Warning", "warning"),
                      "Closed",
                    ],
                  ]
                : []
            }
            empty="MODEL EVENT SERVICE REQUIRED"
          />
        </Panel>
        <div className="ah-stack">
          <Checks
            title="Model Insights"
            disabled={!props.demo}
            items={[
              "All critical models are operating normally.",
              "Overall prediction accuracy is stable.",
              "Feature importance is consistent.",
              "No major model drift detected.",
              "Retraining schedule is on track.",
            ]}
          />
          <Panel title="Model Actions">
            <div className="ah-actions">
              <button disabled>
                <Settings size={15} />
                Retrain Model
              </button>
              <button disabled>
                <Database size={15} />
                View Model Details
              </button>
              <button disabled>
                <Activity size={15} />
                Compare Models
              </button>
              <button disabled>
                <Settings size={15} />
                Model Configuration
              </button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

export default function AnalyticsHealth() {
  const [tab, setTab] = useState("Data Confidence");
  const data = useAnalyticsData();
  const current = Object.assign({}, data.payload, data.values);
  return (
    <AnalyticsLayout
      title="7. Analytics Health"
      subtitle="Ensure reliable analytics. Monitor data quality."
      live={data.live}
      gto={data.gto}
      lastSourceData={
        data.payload && data.payload._meta && data.payload._meta.lastSourceData
      }
    >
      <AnalyticsTabs
        items={tabs}
        value={tab}
        onChange={setTab}
        label="Analytics Health views"
      />
      <div role="tabpanel" aria-label={tab}>
        {tab === "Data Confidence" && (
          <DataConfidence
            demo={data.demoMode}
            live={data.live}
            payload={current}
          />
        )}
        {tab === "Analytics Accuracy" && <Accuracy demo={data.demoMode} />}
        {tab === "Sensor Health" && (
          <SensorHealth
            demo={data.demoMode}
            live={data.live}
            payload={current}
          />
        )}
        {tab === "Model Performance" && (
          <ModelPerformance demo={data.demoMode} />
        )}
      </div>
    </AnalyticsLayout>
  );
}
