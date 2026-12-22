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
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  Clock3,
  Cog,
  Gauge,
  Link2,
  Target,
  TrendingUp,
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

const tabs = ["Today", "Shift", "Connections", "Trips", "ILT / NPT"];
const required = "CONFIGURATION REQUIRED";
const palette = [C.blue, C.green, C.amber, C.purple, C.cyan, C.red, "#7fb6dc"];
const time = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

const pageData = {
  Today: {
    range: "Selected Range",
    total: "12.0 hr",
    kpis: [
      ["Meters Drilled", "428", "m", C.cyan],
      ["Rig Efficiency", "91", "%", C.green],
      ["Connection Efficiency", "94", "%", C.green],
      ["Trip Efficiency", "88", "%", C.amber],
      ["ILT", "32", "min", C.red],
      ["NPT", "0", "min", C.green],
    ],
    timeline: [
      "Drilling",
      "Connection",
      "Trip",
      "Circulation",
      "Reaming",
      "ILT",
      "NPT",
    ],
    distribution: [
      ["Drilling", 44],
      ["Connections", 11],
      ["Trips", 17],
      ["Circulation", 9],
      ["Reaming", 7],
      ["ILT", 5],
      ["Other", 3],
    ],
    losses: [
      ["Equipment Failure", 28],
      ["Weather", 22],
      ["Standby", 18],
      ["Maintenance", 14],
      ["Others", 18],
    ],
    progress: "Daily Progress",
    summary: "Trip Summary (Today)",
    rows: [
      ["Total Trips", "12"],
      ["Successful Trips", "11"],
      ["Failed Trips", "1"],
      ["Average Trip Time", "42 min"],
      ["Best Trip Time", "28 min"],
      ["Longest Trip Time", "1 hr 32 min"],
    ],
  },
  Shift: {
    range: "08:00 - 16:00",
    total: "8.0 hr",
    kpis: [
      ["Shift Meters Drilled", "158", "m", C.cyan],
      ["Shift Rig Efficiency", "93", "%", C.green],
      ["Shift Connection Efficiency", "96", "%", C.green],
      ["Shift Trip Efficiency", "89", "%", C.amber],
      ["Shift ILT", "18", "min", C.red],
      ["Shift NPT", "12", "min", C.green],
    ],
    timeline: [
      "Drilling",
      "Connection",
      "Trip",
      "Circulation",
      "Reaming",
      "ILT",
      "NPT",
    ],
    distribution: [
      ["Drilling", 46],
      ["Connections", 12],
      ["Trips", 15],
      ["Circulation", 8],
      ["Reaming", 6],
      ["ILT", 4],
      ["NPT", 2],
      ["Other", 7],
    ],
    losses: [
      ["Equipment Failure", 28],
      ["Weather", 18],
      ["Planned Maintenance", 16],
      ["Standby", 14],
      ["Processing / Logistics", 12],
      ["Other", 12],
    ],
    progress: "Shift Progress",
    summary: "Shift Summary",
    rows: [
      ["Total Meters Drilled", "158 m"],
      ["Total Connections", "14"],
      ["Successful Connections", "14"],
      ["Failed Connections", "0"],
      ["Total Trips", "2"],
      ["Average Connection Time", "12 min"],
      ["Average Trip Time", "38 min"],
      ["Longest NPT Event", "6 min"],
    ],
  },
  Connections: {
    range: "Selected Range",
    total: "48",
    kpis: [
      ["Total Connections", "48", "", C.cyan],
      ["Connection Efficiency", "94", "%", C.green],
      ["Average Connection Time", "5.8", "min", C.green],
      ["Best Connection Time", "3.2", "min", C.green],
      ["Failed Connections", "2", "", C.red],
      ["Connection NPT", "18", "min", C.red],
    ],
    timeline: [
      "Make Up",
      "Break Out",
      "Circulation",
      "Reaming",
      "Connection NPT",
      "Other",
    ],
    distribution: [
      ["Make Up", 42],
      ["Break Out", 38],
      ["Reaming", 8],
      ["Circulation", 6],
      ["Connection NPT", 4],
      ["Other", 2],
    ],
    losses: [
      ["Torque / Drag Issues", 32],
      ["Pipe Handling", 24],
      ["Equipment Issues", 18],
      ["Reaming", 12],
      ["Circulation", 8],
      ["Other", 6],
    ],
    progress: "Connection Time Trend",
    summary: "Connection Summary (Today)",
    rows: [
      ["Total Connections", "48"],
      ["Successful Connections", "46"],
      ["Failed Connections", "2"],
      ["Average Connection Time", "5.8 min"],
      ["Best Connection Time", "3.2 min"],
      ["Connection NPT", "18 min"],
      ["Longest Connection Time", "14.6 min"],
    ],
  },
  Trips: {
    range: "Selected Range",
    total: "12",
    kpis: [
      ["Total Trips", "12", "", C.cyan],
      ["Trip Efficiency", "88", "%", C.green],
      ["Successful Trips", "11 / 12", "", C.green],
      ["Average Trip Time", "42", "min", C.blue],
      ["Best Trip Time", "28", "min", C.green],
      ["Longest Trip Time", "1 hr 32", "min", C.red],
    ],
    timeline: Array.from({ length: 12 }, (_, i) => `Trip ${i + 1}`),
    distribution: [
      ["Production Trip", 33],
      ["Logging Trip", 17],
      ["BOP Test Trip", 8],
      ["Casing Trip", 17],
      ["Plug & Abandon", 8],
      ["Other", 17],
    ],
    losses: [
      ["Reaming / Drag", 28],
      ["Tight Hole", 22],
      ["Connection Issues", 18],
      ["Circulation", 14],
      ["Weather", 11],
      ["Equipment Failure", 6],
      ["Other", 11],
    ],
    progress: "Trip Progress (Today)",
    summary: "Trip Summary (Today)",
    rows: [
      ["Trip Type", "Start Time", "End Time", "Duration", "Status"],
      ["Production", "00:12", "01:45", "1 hr 33 min", "✓"],
      ["Logging", "02:30", "03:42", "1 hr 12 min", "✓"],
      ["Production", "04:15", "05:48", "1 hr 33 min", "✓"],
      ["BOP Test", "07:10", "08:05", "55 min", "✓"],
      ["Casing", "09:20", "10:58", "1 hr 38 min", "✓"],
    ],
  },
  "ILT / NPT": {
    range: "Selected Range",
    total: "6.9 hr",
    kpis: [
      ["Total ILT", "32", "min", C.cyan],
      ["Total NPT", "6.4", "hr", C.red],
      ["Major NPT Event", "Weather", "2.1 hr", C.cyan],
      ["Utilization", "82", "%", C.green],
      ["Recovery Opportunity", "4.8", "hr", C.cyan],
      ["Equipment Availability", "94", "%", C.green],
    ],
    timeline: [
      "Drilling",
      "Connections",
      "Trips",
      "Circulation",
      "Reaming",
      "ILT",
      "NPT",
    ],
    distribution: [
      ["ILT", 7],
      ["NPT - Equipment", 38],
      ["NPT - Weather", 30],
      ["NPT - Planned", 14],
      ["NPT - Operational", 10],
    ],
    losses: [
      ["Weather", 22],
      ["Equipment Failure", 18],
      ["Maintenance", 14],
      ["Standby", 12],
      ["Operational Delay", 10],
      ["Logistics", 7],
      ["Others", 17],
    ],
    progress: "Cumulative Loss Trend (Today)",
    summary: "ILT / NPT Summary (Today)",
    rows: [
      ["Category", "Time", "% of Time", "Events"],
      ["Total ILT", "32 min", "0.8%", "14"],
      ["Total NPT", "6.4 hr", "16.7%", "8"],
      ["NPT - Equipment", "2.6 hr", "6.8%", "3"],
      ["NPT - Weather", "2.1 hr", "5.5%", "2"],
      ["NPT - Planned", "1.0 hr", "2.6%", "1"],
      ["Total Loss", "6.9 hr", "17.5%", "22"],
    ],
  },
};

function Kpis({ config, demoMode, values }: { config?: any; demoMode?: any; values?: any }) {
  const directMeters = Math.max(
    0,
    (values.wellDepth ?? 0) - (values.bitDepth ?? 0),
  );
  const items = config.kpis.map(([label, value, unit, color], i) => ({
    label,
    value: demoMode
      ? value
      : label === "Meters Drilled" && Number.isFinite(directMeters)
        ? directMeters
        : null,
    unit,
    color,
    icon: [TrendingUp, Cog, Link2, Activity, Clock3, AlertTriangle][i],
    note: demoMode ? undefined : required,
  }));
  return (
    <div className="rp-kpis">
      <Metrics items={items} values={values} columns={6} />
    </div>
  );
}
function Timeline({ labels, demoMode, title, range }: { labels?: any; demoMode?: any; title?: any; range?: any }) {
  return (
    <Panel title={`${title} (${range})`}>
      <div className="rp-timeline">
        {labels.map((label, row) => (
          <div className="rp-timeline-row" key={label}>
            <span>{label}</span>
            <div>
              {demoMode &&
                [0, 1, 2, 3].map((segment, index) => {
                  const left = index * 24 + ((row * 7) % 18);
                  const width = 12 + ((row * 3 + index * 4) % 17);
                  return (
                    <i
                      key={index}
                      style={{
                        left: `${left}%`,
                        width: `${width}%`,
                        background: palette[(row + index) % palette.length],
                      }}
                    />
                  );
                })}
            </div>
          </div>
        ))}
        <div className="rp-axis">
          <span />
          {["00:00", "04:00", "08:00", "12:00", "16:00", "20:00", "24:00"].map(
            (label) => (
              <span key={label}>{label}</span>
            ),
          )}
        </div>
      </div>
      {!demoMode && (
        <div className="rp-overlay">RIG STATE CONFIGURATION REQUIRED</div>
      )}
    </Panel>
  );
}
function Donut({ items, total, title, demoMode }: { items?: any; total?: any; title?: any; demoMode?: any }) {
  const data = demoMode
    ? items.map(([name, value], index) => ({
        name,
        value,
        color: palette[index],
      }))
    : [];
  return (
    <Panel title={title}>
      <div className="rp-donut">
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              innerRadius="47%"
              outerRadius="72%"
              paddingAngle={2}
            >
              {data.map((item) => (
                <Cell key={item.name} fill={item.color} />
              ))}
            </Pie>
            <Tooltip contentStyle={T.tooltip} />
          </PieChart>
        </ResponsiveContainer>
        <strong>
          {demoMode ? total : "--"}
          <small>{title.includes("Distribution") ? "Total" : ""}</small>
        </strong>
      </div>
      <div className="rp-legend">
        {(demoMode
          ? data
          : items.map(([name]) => ({ name, value: "--", color: C.unknown }))
        ).map((item) => (
          <span key={item.name}>
            <i style={{ background: item.color }} />
            {item.name}
            <b>
              {item.value}
              {typeof item.value === "number" ? "%" : ""}
            </b>
          </span>
        ))}
      </div>
    </Panel>
  );
}
function Losses({ items, title, demoMode }: { items?: any; title?: any; demoMode?: any }) {
  const data = demoMode ? items.map(([name, value]) => ({ name, value })) : [];
  return (
    <Panel title={title}>
      <div className="rp-losses">
        {data.length ? (
          data.map((item, index) => (
            <div key={item.name}>
              <span>{item.name}</span>
              <i>
                <b
                  style={{
                    width: `${item.value * 2.6}%`,
                    background: `linear-gradient(90deg,${C.orange},${palette[(index + 3) % palette.length]})`,
                  }}
                />
              </i>
              <strong>{item.value}%</strong>
            </div>
          ))
        ) : (
          <div className="rp-empty">{required}</div>
        )}
      </div>
    </Panel>
  );
}
function Trend({ title, values, demoMode, type }: { title?: any; values?: any; demoMode?: any; type?: any }) {
  const data = useMemo(
    () =>
      Array.from({ length: 25 }, (_, i) => ({
        time: String(i).padStart(2, "0") + ":00",
        actual:
          type === "loss"
            ? i * 0.27 + (i % 4) * 0.12
            : 400 + i * 145 + (i % 3) * 40,
        planned: type === "loss" ? i * 0.25 : 480 + i * 150,
        ilt: i * 0.02,
        npt: i * 0.25,
      })),
    [type],
  );
  const active = demoMode ? data : [];
  const series =
    type === "loss"
      ? [
          ["actual", "Total Loss", C.red],
          ["npt", "NPT", C.orange],
          ["ilt", "ILT", C.amber],
        ]
      : type === "connection"
        ? [
            ["actual", "Average", C.green],
            ["planned", "Target", C.blue],
          ]
        : [
            ["actual", "Actual", C.green],
            ["planned", "Planned", C.cyan],
          ];
  return (
    <Panel title={title} trendRange>
      <div className="rp-chart">
        {active.length ? (
          <ResponsiveContainer>
            <LineChart data={active}>
              <CartesianGrid stroke={T.grid} />
              <XAxis
                dataKey="time"
                tick={{ fill: T.axis, fontSize: 9 }}
                minTickGap={22}
              />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} />
              <Tooltip contentStyle={T.tooltip} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {series.map(([key, label, color]) => (
                <Line
                  key={key}
                  dataKey={key}
                  name={label}
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="rp-empty">{required}</div>
        )}
      </div>
    </Panel>
  );
}
function Indicators({ mode, demoMode }: { mode?: any; demoMode?: any }) {
  const values =
    mode === "ILT / NPT"
      ? [
          ["Productive Time", 82, C.green],
          ["Non-Productive Time (NPT)", 17, C.red],
          ["Invisible Lost Time (ILT)", 1, C.amber],
          ["Operational Efficiency", 83, C.green],
          ["Equipment Availability", 94, C.green],
          ["Crew Efficiency", 87, C.green],
        ]
      : mode === "Connections"
        ? [
            ["Make Up Success Rate", 98, C.green],
            ["Break Out Success Rate", 96, C.green],
            ["Average Connection Time (vs. Target)", 94, C.green],
            ["Connection Consistency", 88, C.green],
          ]
        : mode === "Trips"
          ? [
              ["Trip Efficiency", 88, C.green],
              ["On-Bottom Time", 92, C.green],
              ["Connection Time", 85, C.green],
              ["Circulation Efficiency", 90, C.green],
              ["Trip Consistency", 87, C.green],
            ]
          : [
              ["Mechanical Efficiency", mode === "Shift" ? 92 : 89, C.green],
              ["Hydraulic Efficiency", mode === "Shift" ? 95 : 91, C.green],
              [
                "Overall Equipment Effectiveness",
                mode === "Shift" ? 90 : 87,
                C.green,
              ],
              ["Utilization", mode === "Shift" ? 94 : 92, C.green],
            ];
  return (
    <Panel
      title={
        mode === "ILT / NPT"
          ? "Performance / Utilization Indicators"
          : mode === "Connections"
            ? "Connection Performance Indicators"
            : mode === "Trips"
              ? "Trip Performance Indicators"
              : mode === "Shift"
                ? "Shift Performance Indicators"
                : "Performance Indicators"
      }
    >
      <div className="rp-indicators">
        {values.map(([label, value, color]) => (
          <div key={label}>
            <span>{label}</span>
            <i>
              <b
                style={{ width: `${demoMode ? value : 0}%`, background: color }}
              />
            </i>
            <strong>{demoMode ? `${value}%` : "--"}</strong>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function Summary({ config, demoMode }: { config?: any; demoMode?: any }) {
  const header = config.rows[0]?.length > 2 ? config.rows.shift() : null;
  const rows = demoMode ? config.rows : [];
  return (
    <Panel title={config.summary}>
      <DataTable
        columns={header || ["Metric", "Value"]}
        rows={
          header
            ? rows
            : config.rows.map((row) => [row[0], demoMode ? row[1] : required])
        }
        empty={required}
      />
    </Panel>
  );
}

function RigPerformancePage({ tab, values, demoMode }: { tab?: any; values?: any; demoMode?: any }) {
  const config = pageData[tab];
  const tripTable = tab === "Trips";
  const title =
    tab === "Connections"
      ? "Connection Timeline"
      : tab === "Trips"
        ? "Trip Activity Timeline"
        : tab === "ILT / NPT"
          ? "ILT / NPT Timeline"
          : tab === "Shift"
            ? "Shift Activity Timeline"
            : "Rig Activity Timeline";
  return (
    <div className="rp-screen">
      <Kpis config={config} demoMode={demoMode} values={values} />
      <div className="rp-grid rp-top">
        <Timeline
          labels={config.timeline}
          demoMode={demoMode}
          title={title}
          range={config.range}
        />
        <Donut
          title={
            tab === "ILT / NPT"
              ? "ILT vs NPT Distribution (Today)"
              : tab === "Connections"
                ? "Connection Distribution (Today)"
                : tab === "Trips"
                  ? "Trip Distribution (Today)"
                  : tab === "Shift"
                    ? "Shift Activity Distribution"
                    : "Activity Distribution (Today)"
          }
          items={config.distribution}
          total={config.total}
          demoMode={demoMode}
        />
        <Losses
          title={
            tab === "Connections"
              ? "Top Connection Delays"
              : tab === "Trips"
                ? "Top Trip Delays (Today)"
                : tab === "Shift"
                  ? "Shift Losses / Delays"
                  : "Top Losses (NPT)"
          }
          items={config.losses}
          demoMode={demoMode}
        />
      </div>
      <div className="rp-grid rp-bottom">
        <Trend
          title={config.progress}
          values={values}
          demoMode={demoMode}
          type={
            tab === "ILT / NPT"
              ? "loss"
              : tab === "Connections"
                ? "connection"
                : "progress"
          }
        />
        <Indicators mode={tab} demoMode={demoMode} />
        <Summary
          config={{ ...config, rows: [...config.rows] }}
          demoMode={demoMode}
        />
      </div>
      {tripTable && (
        <Note>
          Trip type, start/end time, status, and delay classification require
          validated trip-event data outside demo mode.
        </Note>
      )}
    </div>
  );
}

export default function RigPerformance() {
  const [tab, setTab] = useState("Today");
  const { values, live, lastSourceData, demoMode, gto }: any = useAnalyticsData();
  return (
    <AnalyticsLayout
      title="5. Rig Performance"
      subtitle="Track rig efficiency. Maximize productive time."
      live={live}
      lastSourceData={lastSourceData}
      gto={gto}
    >
      <AnalyticsTabs items={tabs} value={tab} onChange={setTab} />
      <RigPerformancePage
        tab={tab}
        values={values}
        demoMode={demoMode}
      />
      <Note>
        Rig Performance is monitoring and advisory only. No PLC controls or
        setpoints are written by this module.
      </Note>
    </AnalyticsLayout>
  );
}
