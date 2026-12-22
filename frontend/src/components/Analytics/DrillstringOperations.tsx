import React, { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  Anchor,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Gauge,
  Clock3,
  Cog,
  Link2,
  ShieldAlert,
} from "lucide-react";
import { AnalyticsLayout, Panel } from "./AnalyticsLayout";
import {
  AnalyticsTabs,
  DataTable,
  Metrics,
  Note,
  show,
} from "./AnalyticsWidgets";
import useAnalyticsData from "./useAnalyticsData";
import {
  analyticsChartTheme as T,
  analyticsColors as C,
} from "./analyticsTheme";
import { downsampleTrend } from "./analyticsData";

const tabs = [
  "Connection",
  "Trip",
  "Torque & Drag",
  "BHA / Drillstring",
  "String Speed",
];
const accents = [C.green, C.cyan, C.blue, C.red, C.purple, C.amber, C.orange];
const required = "CONFIGURATION REQUIRED";
const history = (trend) =>
  downsampleTrend(trend)
    .filter((row) => Number.isFinite(row.timestamp))
    .map((row) => ({
      ...row,
      time: new Date(row.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    }));
const num = (value, digits = 1) =>
  Number.isFinite(value) ? show(value, digits) : "--";

function Status({ children = "Normal", tone = C.green }: { children?: string; tone?: any }) {
  return (
    <em className="ds-status" style={{ "--tone": tone }}>
      {children}
    </em>
  );
}
function DenseMetrics({ items, values, columns = items.length }: { items?: any; values?: any; columns?: any }) {
  return (
    <div className="ds-kpis">
      <Metrics items={items} values={values} columns={columns} />
    </div>
  );
}
function Advice({ items }: { items?: any }) {
  return (
    <Panel title="Recommendations">
      <div className="ds-advice">
        {items.map((item) => (
          <p key={item}>
            <span>✓</span>
            {item}
          </p>
        ))}
      </div>
    </Panel>
  );
}
function Chart({
  title,
  data,
  series,
  height = 170,
  kind = "line",
  reverse = false,
}: { title?: any; data?: any; series?: any; height?: number; kind?: string; reverse?: boolean }) {
  const hasData = data.some((row) =>
    series.some((item) => Number.isFinite(row[item.key])),
  );
  if (kind === "bar")
    return (
      <Panel title={title}>
        <div className="ds-chart" style={{ height }}>
          <ResponsiveContainer>
            <BarChart data={data}>
              <CartesianGrid stroke={T.grid} />
              <XAxis dataKey="time" tick={{ fill: T.axis, fontSize: 9 }} />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} />
              <Tooltip contentStyle={T.tooltip} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {series.map((s, i) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={s.color || accents[i]}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
    );
  return (
    <Panel title={title} trendRange>
      <div className="ds-chart" style={{ height }}>
        {hasData ? (
          <ResponsiveContainer>
            <LineChart data={data}>
              <CartesianGrid stroke={T.grid} />
              <XAxis
                dataKey="time"
                tick={{ fill: T.axis, fontSize: 9 }}
                minTickGap={26}
              />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} reversed={reverse} />
              <Tooltip contentStyle={T.tooltip} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {series.map((s, i) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color || accents[i]}
                  dot={false}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="ds-empty">{required}</div>
        )}
      </div>
    </Panel>
  );
}
function Donut({ title, data, total, suffix = "", subtitle }: { title?: any; data?: any; total?: any; suffix?: string; subtitle?: any }) {
  return (
    <Panel title={title}>
      <div className="ds-donut">
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              innerRadius="48%"
              outerRadius="84%"
              paddingAngle={2}
            >
              {data.map((item, index) => (
                <Cell key={item.name} fill={item.color || accents[index]} />
              ))}
            </Pie>
            <Tooltip contentStyle={T.tooltip} />
          </PieChart>
        </ResponsiveContainer>
        <strong>
          {total}
          <small>{subtitle || suffix}</small>
        </strong>
      </div>
      <div className="ds-legend">
        {data.map((item) => (
          <span key={item.name}>
            <i style={{ background: item.color }} />
            {item.name}
            <b>{item.detail || `${item.value}%`}</b>
          </span>
        ))}
      </div>
    </Panel>
  );
}
function PhaseBar({ demoMode }: { demoMode?: any }) {
  const phases = [
    ["Make Up", "00:12", C.cyan],
    ["Break", "00:20", C.purple],
    ["Spin", "00:17", C.orange],
    ["Elevator", "00:18", C.amber],
    ["Position", "00:22", C.green],
  ];
  return (
    <Panel title="Connection Breakdown (Latest)">
      <div className="ds-phasebar">
        {phases.map(([name, duration, color]) => (
          <div key={name}>
            <i style={{ background: demoMode ? color : C.unknown }} />
            <span>{name}</span>
            <b>{demoMode ? duration : "--:--"}</b>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function StepTracker({ demoMode }: { demoMode?: any }) {
  const steps = [
    "Set Elevators",
    "Position",
    "Make Up",
    "Spin",
    "Break",
    "Complete",
  ];
  return (
    <Panel title="Connection Steps (Current)">
      <div className="ds-steps">
        {steps.map((step, index) => (
          <div
            key={step}
            className={
              demoMode && index < 3
                ? "is-done"
                : demoMode && index === 3
                  ? "is-active"
                  : ""
            }
          >
            <i>{index < 2 ? "✓" : index + 1}</i>
            <span>{step}</span>
          </div>
        ))}
      </div>
      <DataTable
        columns={["Current Step", "Elapsed Time", "Target Time", "Status"]}
        rows={
          demoMode ? [["Make Up", "00:00:12", "00:00:20", "In Progress"]] : []
        }
        empty={required}
      />
    </Panel>
  );
}
function Connection({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = history(trend);
  const demo = data.map((r, i) => ({
    ...r,
    connectionTorque: (r.torque ?? 15) + Math.sin(i / 4) * 1.5,
  }));
  return (
    <div className="ds-screen">
      <DenseMetrics
        values={values}
        items={[
          "hookLoad",
          "blockPosition",
          "blockSpeed",
          "torque",
          {
            label: "String Speed",
            value: demoMode ? "0.8" : null,
            unit: "m/s",
            icon: ArrowUpDown,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Connections (Today)",
            value: demoMode ? "31" : null,
            icon: Link2,
          },
        ]}
      />
      <div className="ds-grid ds-connection-top">
        <Panel title="Connection Analysis">
          <DenseMetrics
            columns={4}
            items={[
              {
                label: "Last Connection",
                value: demoMode ? "03:54" : null,
                icon: Clock3,
              },
              {
                label: "Average",
                value: demoMode ? "04:11" : null,
                icon: Activity,
              },
              {
                label: "Target",
                value: demoMode ? "04:00" : null,
                icon: Clock3,
              },
              {
                label: "Best",
                value: demoMode ? "03:28" : null,
                icon: ShieldAlert,
              },
            ]}
          />
        </Panel>
        <PhaseBar demoMode={demoMode} />
      </div>
      <div className="ds-grid ds-halves">
        <Chart
          title="Hookload & Block Position Trend"
          data={data}
          series={[
            { key: "hookLoad", label: "Hookload (t)", color: C.blue },
            {
              key: "blockPosition",
              label: "Block Position (m)",
              color: C.green,
            },
          ]}
        />
        <Chart
          title="Torque Trend"
          data={demo}
          series={[
            { key: "connectionTorque", label: "Torque (kNm)", color: C.amber },
          ]}
        />
      </div>
      <div className="ds-grid ds-halves">
        <StepTracker demoMode={demoMode} />
        <Panel title="Connection Statistics (Today)">
          <DenseMetrics
            columns={3}
            items={[
              {
                label: "Total Connections",
                value: demoMode ? "31" : null,
                icon: Link2,
              },
              {
                label: "Successful",
                value: demoMode ? "29" : null,
                note: demoMode ? "Normal" : null,
                icon: Activity,
              },
              {
                label: "Failed",
                value: demoMode ? "2" : null,
                note: demoMode ? "Watch" : null,
                icon: ShieldAlert,
              },
              {
                label: "Average Time",
                value: demoMode ? "04:11" : null,
                icon: Clock3,
              },
              {
                label: "Shortest Time",
                value: demoMode ? "03:28" : null,
                icon: Clock3,
              },
              {
                label: "Longest Time",
                value: demoMode ? "05:12" : null,
                icon: Clock3,
              },
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}
function Trip({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = history(trend);
  const trip = demoMode
    ? data.map((r, i) => ({
        ...r,
        tripSpeed: 0.8 + Math.sin(i / 8) * 0.25,
        holeDepth: (r.wellDepth ?? 2842) + 8,
        up: 90 + (i % 5) * 12,
        down: 70 + (i % 6) * 10,
      }))
    : data;
  const hookHistogram = demoMode
    ? [45, 70, 100, 125, 150, 120, 85, 45, 20].map((count, i) => ({
        time: String(35 + i * 15),
        count,
      }))
    : [];
  return (
    <div className="ds-screen">
      <DenseMetrics
        values={values}
        items={[
          "hookLoad",
          "blockPosition",
          "blockSpeed",
          {
            label: "Trip Speed",
            value: demoMode ? "0.8" : null,
            unit: "m/s",
            icon: ArrowUpDown,
            note: demoMode ? "Hoisting" : null,
          },
          "wellDepth",
          {
            label: "Hole Depth",
            value: values.wellDepth,
            unit: "m",
            icon: Anchor,
          },
          "spp",
        ]}
      />
      <div className="ds-grid ds-trip-charts">
        <Chart
          title="Hookload & Block Position Trend"
          data={data}
          series={[
            { key: "hookLoad", label: "Hookload (t)", color: C.blue },
            {
              key: "blockPosition",
              label: "Block Position (m)",
              color: C.green,
            },
          ]}
        />
        <Chart
          title="Trip Speed Trend"
          data={trip}
          series={[
            { key: "tripSpeed", label: "Trip Speed (m/s)", color: C.amber },
          ]}
        />
        <Chart
          title="Depth Trend"
          data={trip}
          series={[
            { key: "bitDepth", label: "Bit Depth (m)", color: C.cyan },
            { key: "holeDepth", label: "Hole Depth (m)", color: C.green },
          ]}
          reverse
        />
      </div>
      <div className="ds-grid ds-trip-detail">
        <Panel title="Trip Operations Summary (Current Run)">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={
              demoMode
                ? [
                    ["Trip Status", "Tripping Out"],
                    ["Direction", "Out"],
                    ["Start Time", "22 Dec 2024 11:45"],
                    ["Elapsed Start", "01:20:00"],
                    ["Current Depth", `${num(values.bitDepth)} m`],
                    ["Trip Distance", "1,200 m"],
                    ["Average Trip Speed", "0.8 m/s"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Chart
          title="Trip Strokes / Block Movement"
          data={trip}
          kind="bar"
          series={[
            { key: "up", label: "Upward Strokes", color: C.blue },
            { key: "down", label: "Downward Strokes", color: C.green },
          ]}
        />
        <Chart
          title="Hookload Distribution (Trip)"
          data={hookHistogram}
          kind="bar"
          series={[{ key: "count", label: "Hookload Count", color: C.blue }]}
        />
      </div>
      <div className="ds-grid ds-trip-bottom">
        <Panel title="Trip Events (Latest)">
          <DataTable
            columns={["Time", "Depth (m)", "Event", "Remarks"]}
            rows={
              demoMode
                ? [
                    ["14:21:03", "2,842", "Resume Tripping", "Normal"],
                    ["14:15:03", "2,760", "Stop", "At connection"],
                    ["14:12:26", "2,670", "Connection", "4.3 min"],
                    ["13:48:22", "2,550", "Resume Tripping", "Normal"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Chart
          title="Standpipe Pressure Trend"
          data={data}
          series={[{ key: "spp", label: "SPP (psi)", color: C.cyan }]}
        />
        <Advice
          items={[
            "Maintain stable trip speed within the approved range",
            "Monitor hookload for overpull and drag",
            "Watch for abnormal torque during tripping",
            "Record connection and wiper-trip details",
          ]}
        />
      </div>
    </div>
  );
}
function TorqueDrag({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = history(trend);
  const model = demoMode
    ? data.map((r, i) => ({
        ...r,
        downholeTorque: (r.torque ?? 15.8) + 2.4 + Math.sin(i / 8),
        stringDrag: 35.6 + Math.sin(i / 9) * 3,
        bitWeight: 8.5 + Math.cos(i / 7),
      }))
    : [];
  const parts = [
    ["Drill Pipe", 40, C.blue],
    ["HWDP", 25, C.cyan],
    ["Drill Collars", 22, C.green],
    ["BHA", 13, C.amber],
  ].map(([name, value, color]) => ({ name, value, color }));
  return (
    <div className="ds-screen">
      <DenseMetrics
        values={values}
        items={[
          "torque",
          {
            label: "Downhole Torque (Est.)",
            value: demoMode ? "18.2" : null,
            unit: "kNm",
            icon: Cog,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Hookload (Drag)",
            value: values.hookLoad,
            unit: "t",
            icon: ArrowDown,
            note: values.hookLoad != null ? "Normal" : null,
          },
          {
            label: "String Drag (Total)",
            value: demoMode ? "35.6" : null,
            unit: "t",
            icon: ArrowUp,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Torque per ft",
            value: demoMode ? "0.85" : null,
            unit: "kNm/ft",
            icon: Activity,
          },
          {
            label: "Torque Limit",
            value: null,
            unit: "kNm",
          icon: Gauge,
            note: required,
          },
        ]}
      />
      <div className="ds-grid ds-torque-top">
        <Chart
          title="Torque Trend"
          data={model}
          series={[
            { key: "torque", label: "Surface Torque", color: C.amber },
            {
              key: "downholeTorque",
              label: "Downhole Torque (Est.)",
              color: C.cyan,
            },
          ]}
        />
        <Chart
          title="Drag Trend"
          data={model}
          series={[
            { key: "hookLoad", label: "Hookload (t)", color: C.blue },
            { key: "stringDrag", label: "String Drag (t)", color: C.green },
            { key: "bitWeight", label: "Bit Weight (t)", color: C.red },
          ]}
        />
        <Panel title="Torque & Drag Status">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={[
              ["Surface Torque", `${num(values.torque)} kNm`],
              ["Downhole Torque Estimated", demoMode ? "18.2 kNm" : required],
              ["Hookload", `${num(values.hookLoad)} t`],
              ["String Drag Total", demoMode ? "35.6 t" : required],
              ["Bit Weight Estimated", demoMode ? "8.5 t" : required],
              ["Torque Limit", required],
              ["Drag Limit", required],
              ["Status", demoMode ? "Normal" : required],
            ]}
          />
        </Panel>
      </div>
      <div className="ds-grid ds-four">
        <Chart
          title="Torque & Drag vs Depth"
          data={model}
          series={[
            { key: "torque", label: "Torque (kNm)", color: C.amber },
            { key: "stringDrag", label: "Drag (t)", color: C.cyan },
          ]}
        />
        <Panel title="Torque Distribution">
          <div className="ds-bars">
            {parts.map((item: any) => (
              <div key={item.name}>
                <span>{item.name}</span>
                <i>
                  <b
                    style={{
                      width: `${item.value * 2}%`,
                      background: item.color,
                    }}
                  />
                </i>
                <strong>{item.value}%</strong>
              </div>
            ))}
          </div>
        </Panel>
        <Donut
          title="Drag Breakdown"
          data={parts}
          total={demoMode ? "35.6" : "--"}
          suffix=" t"
        />
        <Panel title="Torque vs WOB">
          <div className="ds-scatter">
            <ResponsiveContainer>
              <ScatterChart>
                <CartesianGrid stroke={T.grid} />
                <XAxis
                  type="number"
                  dataKey="wob"
                  tick={{ fill: T.axis, fontSize: 9 }}
                />
                <YAxis
                  type="number"
                  dataKey="torque"
                  tick={{ fill: T.axis, fontSize: 9 }}
                />
                <Tooltip contentStyle={T.tooltip} />
                <Scatter data={model} fill={C.blue} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
      <div className="ds-grid ds-torque-bottom">
        <Chart
          title="Sectional Drag"
          data={
            demoMode
              ? [
                  { time: "Bit / BHA", value: 12.6 },
                  { time: "Drill Collars", value: 18.4 },
                  { time: "HWDP", value: 14.8 },
                  { time: "Drill Pipe", value: 9.8 },
                ]
              : []
          }
          kind="bar"
          series={[{ key: "value", label: "Drag (t)", color: C.purple }]}
        />
        <Panel title="Real-time Parameters">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={[
              ["Rotary RPM", `${num(values.rpm)} rpm`],
              ["String Speed", required],
              ["WOB", `${num(values.wob)} t`],
              ["SPP", `${num(values.spp)} psi`],
              ["Mud Density", required],
              ["Flow Rate", `${num(values.flowIn)} gpm`],
            ]}
          />
        </Panel>
        <Panel title="Torque & Drag Events (Latest)">
          <DataTable
            columns={["Time", "Depth", "Event", "Remarks"]}
            rows={
              demoMode
                ? [
                    ["15:12:30", "2,850", "High Torque", "22.4 kNm"],
                    ["14:48:10", "2,760", "Drag Increase", "+8.2 t"],
                    ["14:21:05", "2,820", "Torque Spike", "Check BHA"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Advice
          items={[
            "Maintain RPM and WOB within the approved operating range",
            "Monitor torque for abnormal increase",
            "Check for potential drag while tripping",
            "Review BHA configuration for high torque",
          ]}
        />
      </div>
    </div>
  );
}
function BHA({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = history(trend);
  const components = demoMode
    ? [
        ["Drill Pipe", "5.00", "4.276", "1,850", "0", "1,850"],
        ["HWDP", "6.50", "2.992", "450", "1,850", "2,300"],
        ["Drill Collars", "8.00", "2.500", "450", "2,300", "2,750"],
        ["Stabilizer", "8.50", "2.500", "30", "2,750", "2,780"],
        ["MWD / BHA Sub", "8.00", "2.500", "40", "2,780", "2,820"],
        ["Bit", "8.50", "--", "22", "2,820", "2,842"],
      ]
    : [];
  const composition = [
    ["Drill Pipe", 65, C.blue, "1,850 m (65%)"],
    ["HWDP", 16, C.cyan, "450 m (16%)"],
    ["Drill Collars", 16, C.amber, "450 m (16%)"],
    ["BHA", 3, C.orange, "92 m (3%)"],
  ].map(([name, value, color, detail]) => ({ name, value, color, detail }));
  return (
    <div className="ds-screen ds-bha-screen">
      <DenseMetrics
        values={values}
        items={[
          {
            label: "Bit Depth",
            value: values.bitDepth,
            unit: "m",
            icon: Anchor,
            note: values.bitDepth != null ? "Drilling" : null,
          },
          {
            label: "Total Depth",
            value: values.wellDepth,
            unit: "m",
            icon: Activity,
            note: values.wellDepth != null && values.bitDepth != null ? `TD - ${Math.max(0, values.wellDepth - values.bitDepth).toFixed(0)} m` : null,
          },
          "wob",
          "rpm",
          {
            label: "Bit Torque",
            value: values.torque,
            unit: "kNm",
            icon: Anchor,
            note: values.torque != null ? "Normal" : null,
          },
          "flowIn",
          {
            label: "Mud Weight",
            value: demoMode ? 11.9 : null,
            unit: "ppg",
            icon: Activity,
            note: demoMode ? "Normal" : required,
          },
        ]}
      />
      <div className="ds-grid ds-bha-main">
        <Panel title="BHA Schematic (Current)">
          <div className="ds-bha-schematic">
            <span className="ds-bha-depth-title">Depth (m)</span>
            <div className="ds-depthline">{["0", "500", "1,000", "1,500", "2,000", "2,500", "2,842"].map((depth) => <span key={depth}>{depth}</span>)}</div>
            <div className="ds-string">
              <i />
              <b />
              <em />
              <strong />
            </div>
            <div className="ds-bha-labels">
              {[
                "Drill Pipe (5 in) 0 - 1,850 m",
                "Heavy Weight Drill Pipe (6 1/2 in) 1,850 - 2,300 m",
                "Drill Collars (8 in) 2,300 - 2,750 m",
                "Stabilizer (8 1/2 in) 2,750 - 2,780 m",
                "BHA Sub / MWD 2,780 - 2,820 m",
                "Bit (8 1/2 in) 2,820 - 2,842 m",
              ].map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
          </div>
        </Panel>
        <Panel title="BHA / Drillstring Details">
          <DataTable
            columns={[
              "Component",
              "OD (in)",
              "ID (in)",
              "Length (m)",
              "Top (m)",
              "Bottom (m)",
            ]}
            rows={components}
            empty="BHA AND STRING TALLY CONFIGURATION REQUIRED"
          />
        </Panel>
        <Panel title="Drillstring Parameters">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={
              demoMode
                ? [
                    ["Total String Length", "2,842 m"],
                    ["Drill Pipe Length", "1,850 m"],
                    ["HWDP Length", "450 m"],
                    ["Drill Collar Length", "450 m"],
                    ["BHA Length", "92 m"],
                    ["String Weight in Air", "210.5 t"],
                    ["String Weight in Mud", "120.8 t"],
                    ["Buoyed String Weight", "89.7 t"],
                    ["Bit Type", "PDC"],
                    ["Bit Size", "8 1/2 in"],
                    ["No. of Stabilizers", "1"],
                    ["BHA Configuration", "Standard"],
                    ["Run Date", "20 Dec 2024"],
                    ["Total Run Hours", "56.3 hr"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Donut
          title="BHA Composition (Length %)"
          data={composition}
          total={demoMode ? "2,842 m" : "--"}
          subtitle="Total Length"
        />
      </div>
      <div className="ds-grid ds-bha-bottom">
        <Chart
          title="WOB Trend"
          data={data}
          series={[{ key: "wob", label: "WOB (t)", color: C.green }]}
        />
        <Chart
          title="Bit Torque Trend"
          data={data}
          series={[
            { key: "torque", label: "Bit Torque (kNm)", color: C.amber },
          ]}
        />
        <Chart
          title="RPM Trend"
          data={data}
          series={[{ key: "rpm", label: "Rotary RPM", color: C.cyan }]}
        />
        <Panel title="BHA Events (Latest)">
          <DataTable
            columns={["Time", "Depth (m)", "Event", "Remarks"]}
            rows={
              demoMode
                ? [
                    ["14:21:35", "2,820", "On Bottom", "WOB 8.5 t"],
                    ["13:48:12", "2,750", "Ream / Clean", "Normal"],
                    ["11:32:00", "2,500", "BHA In", "Drilling"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
      </div>
      <div className="ds-grid ds-halves">
        <Panel title="BHA Condition & Alerts">
          <div className="ds-condition">
            {[
              ["Bit Condition", "Good", C.green],
              ["Stabilizer Wear", required, C.green],
              ["Vibration Level", required, C.green],
              ["Torque High", "Not Detected", C.amber],
              ["Drag High", "Not Detected", C.amber],
            ].map(([label, status, color]) => (
              <div key={label}>
                <i style={{ color }}>✓</i>
                <span>{label}</span>
                <Status tone={color}>{status}</Status>
              </div>
            ))}
          </div>
        </Panel>
        <Advice
          items={[
            "Monitor torque and drag trends for early sticking indications",
            "Maintain WOB and RPM within normal range",
            "Check BHA condition during connections",
            "Watch for abnormal vibration or downhole torque spikes",
          ]}
        />
      </div>
    </div>
  );
}
function StringSpeed({ trend, demoMode }: { trend?: any; demoMode?: any }) {
  const data = history(trend);
  const speed = demoMode
    ? data.map((r, i) => ({
        ...r,
        stringSpeed: 0.8 + Math.sin(i / 9) * 0.12,
        upward: 0.9 + Math.sin(i / 8) * 0.14,
        downward: -0.7 + Math.cos(i / 10) * 0.1,
      }))
    : [];
  const hist = demoMode
    ? [
        [-1.5, 8],
        [-1.2, 32],
        [-0.9, 78],
        [-0.6, 120],
        [-0.3, 155],
        [0, 90],
        [0.3, 135],
        [0.6, 165],
        [0.9, 120],
        [1.2, 55],
      ].map(([bin, count]) => ({ time: String(bin), count }))
    : [];
  return (
    <div className="ds-screen">
      <DenseMetrics
        items={[
          {
            label: "String Speed (Current)",
            value: demoMode ? "0.8" : null,
            unit: "m/s",
            icon: ArrowUpDown,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Upward Speed",
            value: demoMode ? "0.9" : null,
            unit: "m/s",
            icon: ArrowUp,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Downward Speed",
            value: demoMode ? "0.7" : null,
            unit: "m/s",
            icon: ArrowDown,
            note: demoMode ? "Normal" : null,
          },
          {
            label: "Max String Speed (Today)",
            value: demoMode ? "1.6" : null,
            unit: "m/s",
          icon: Gauge,
          },
          {
            label: "Target Speed",
            value: null,
            unit: "m/s",
          icon: Gauge,
            note: required,
          },
          {
            label: "Speed Limit",
            value: null,
            unit: "m/s",
            icon: ShieldAlert,
            note: required,
          },
        ]}
      />
      <div className="ds-grid ds-speed-top">
        <Chart
          title="String Speed Trend"
          data={speed}
          series={[
            { key: "stringSpeed", label: "String Speed (m/s)", color: C.amber },
            { key: "upward", label: "Upward Speed", color: C.cyan },
            { key: "downward", label: "Downward Speed", color: C.green },
          ]}
        />
        <Chart
          title="String Speed vs Depth"
          data={speed}
          series={[
            { key: "upward", label: "Upward Speed", color: C.cyan },
            { key: "downward", label: "Downward Speed", color: C.green },
          ]}
        />
        <Chart
          title="String Speed Distribution (Today)"
          data={hist}
          kind="bar"
          series={[{ key: "count", label: "Speed Count", color: C.blue }]}
        />
      </div>
      <div className="ds-grid ds-speed-bottom">
        <Panel title="Operational Limits">
          <DataTable
            columns={["Parameter", "Value", "Unit", "Status"]}
            rows={
              demoMode
                ? [
                    ["Current String Speed", "0.8", "m/s", "Normal"],
                    ["Upward Speed", "0.9", "m/s", "Normal"],
                    ["Downward Speed", "0.7", "m/s", "Normal"],
                    ["Target Speed", required, "m/s", required],
                    ["Speed Limit", required, "m/s", required],
                    ["Max Speed (Today)", "1.6", "m/s", "Normal"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Panel title="String Speed Events (Latest)">
          <DataTable
            columns={["Time", "Depth (m)", "Event", "Speed", "Remarks"]}
            rows={
              demoMode
                ? [
                    ["15:18:42", "2,780", "Tripping In", "-0.8", "Normal"],
                    ["14:52:16", "2,450", "Ream / Clean", "-0.6", "Stable"],
                    ["14:21:05", "1,850", "Connection", "0.0", "At connection"],
                    ["13:48:33", "1,240", "Tripping Out", "0.9", "Normal"],
                  ]
                : []
            }
            empty={required}
          />
        </Panel>
        <Advice
          items={[
            "Maintain string speed within the recommended range",
            "Avoid high downward speed while drilling",
            "Monitor speed during reaming and sliding",
            "Check for abnormal vibration or torque spikes",
            "Ensure proper hole cleaning during tripping",
          ]}
        />
      </div>
    </div>
  );
}

export default function DrillstringOperations() {
  const [tab, setTab] = useState("Connection");
  const { values, trend, live, lastSourceData, demoMode, gto } = useAnalyticsData();
  const page = useMemo(
    () =>
      ({
        Connection: (
          <Connection values={values} trend={trend} demoMode={demoMode} />
        ),
        Trip: <Trip values={values} trend={trend} demoMode={demoMode} />,
        "Torque & Drag": (
          <TorqueDrag values={values} trend={trend} demoMode={demoMode} />
        ),
        "BHA / Drillstring": (
          <BHA values={values} trend={trend} demoMode={demoMode} />
        ),
        "String Speed": <StringSpeed trend={trend} demoMode={demoMode} />,
      })[tab],
    [tab, values, trend, demoMode],
  );
  return (
    <AnalyticsLayout
      title={`4. Drillstring & Operations${tab === "Connection" ? " - Connection" : ` - ${tab}`}`}
      subtitle={tab === "BHA / Drillstring" ? "View BHA configuration, drillstring details and real-time drilling parameters." : "Monitor connections, trips and drilling-string behavior."}
      live={live}
      lastSourceData={lastSourceData}
      gto={gto}
    >
      <AnalyticsTabs items={tabs} value={tab} onChange={setTab} />
      {page}
      <Note>
        All Drillstring & Operations outputs are advisory only. No controls or
        setpoints are written to the PLC.
      </Note>
    </AnalyticsLayout>
  );
}
