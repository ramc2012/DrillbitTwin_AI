import React, { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
  AlertTriangle,
  BrainCircuit,
  Clock3,
  Cog,
  Gauge,
  ShieldCheck,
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

const tabs = [
  "Risk Forecast",
  "Optimization",
  "Offset Comparison",
  "Anomaly Detection",
];
const unavailable = "MODEL CONFIGURATION REQUIRED";
const colors = [C.blue, C.green, C.amber, C.purple, C.cyan, C.red];
const chartData = (trend, demo) =>
  demo
    ? trend
        .filter((row) => Number.isFinite(row.timestamp))
        .slice(-70)
        .map((row, i) => ({
          ...row,
          time: new Date(row.timestamp).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
          risk: 24 + Math.sin(i / 6) * 5,
          control: 18 + Math.cos(i / 8) * 4,
          equipment: 28 + Math.sin(i / 9) * 3,
          overall: 42 + Math.cos(i / 7) * 4,
          optimizedRop: (row.rop ?? 24) + 5 + i * 0.07,
          offsetRop: (row.rop ?? 24) + 8 + Math.sin(i / 7) * 3,
          industryRop: (row.rop ?? 24) - 3,
          anomalyTorque: 0.2 + Math.sin(i / 8) * 0.08,
          anomalySpp: 0.42 + i * 0.005,
          anomalyVibration: 0.35 + Math.cos(i / 7) * 0.1,
          anomalyTemp: 0.12 + Math.sin(i / 10) * 0.04,
        }))
    : [];
function Kpis({ items, demo }: { items?: any; demo?: any }) {
  return (
    <div className="pi-kpis">
      <Metrics
        columns={items.length}
        items={items.map(([label, value, unit, color, Icon]) => ({
          label,
          value: demo ? value : null,
          unit,
          color,
          icon: Icon,
          note: demo ? undefined : unavailable,
        }))}
      />
    </div>
  );
}
function Chart({
  title,
  data,
  series,
  kind = "line",
  height = 170,
  empty = unavailable,
}: { title?: any; data?: any; series?: any; kind?: string; height?: number; empty?: any }) {
  const usable = data.length > 0;
  if (kind === "bar")
    return (
      <Panel title={title}>
        <div className="pi-chart" style={{ height }}>
          {usable ? (
            <ResponsiveContainer>
              <BarChart data={data} layout="vertical">
                <CartesianGrid stroke={T.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: T.axis, fontSize: 9 }} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={105}
                  tick={{ fill: T.axis, fontSize: 9 }}
                />
                <Tooltip contentStyle={T.tooltip} />
                <Bar dataKey="value">
                  {data.map((row, i) => (
                    <Cell key={row.name} fill={colors[i % colors.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="pi-empty">{empty}</div>
          )}
        </div>
      </Panel>
    );
  return (
    <Panel title={title} trendRange>
      <div className="pi-chart" style={{ height }}>
        {usable ? (
          <ResponsiveContainer>
            <LineChart data={data}>
              <CartesianGrid stroke={T.grid} />
              <XAxis
                dataKey="time"
                tick={{ fill: T.axis, fontSize: 9 }}
                minTickGap={22}
              />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} />
              <Tooltip contentStyle={T.tooltip} />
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
          <div className="pi-empty">{empty}</div>
        )}
      </div>
    </Panel>
  );
}
function DonutGauge({ title, value, label, demo }: { title?: any; value?: any; label?: any; demo?: any }) {
  return (
    <Panel title={title}>
      <div className="pi-gauge">
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={
                demo ? [{ value }, { value: 100 - value }] : [{ value: 100 }]
              }
              dataKey="value"
              innerRadius="60%"
              outerRadius="82%"
              startAngle={210}
              endAngle={-30}
            >
              {demo ? (
                <>
                  <Cell fill={C.green} />
                  <Cell fill="#16364b" />
                </>
              ) : (
                <Cell fill="#16364b" />
              )}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <strong>
          {demo ? `${value}%` : "--"}
          <small>{demo ? label : unavailable}</small>
        </strong>
      </div>
    </Panel>
  );
}
function Bars({ title, items, demo }: { title?: any; items?: any; demo?: any }) {
  return (
    <Panel title={title}>
      <div className="pi-bars">
        {items.map(([label, value], i) => (
          <div key={label}>
            <span>{label}</span>
            <i>
              <b
                style={{
                  width: `${demo ? value : 0}%`,
                  background: colors[(i + 2) % colors.length],
                }}
              />
            </i>
            <strong>{demo ? `${value}%` : "--"}</strong>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function Advice({ title = "Recommended Actions", items, demo }: { title?: string; items?: any; demo?: any }) {
  return (
    <Panel title={title}>
      <ol className="pi-advice">
        {demo ? (
          items.map((item) => <li key={item}>{item}</li>)
        ) : (
          <li>{unavailable}</li>
        )}
      </ol>
    </Panel>
  );
}
function Insight({ title = "AI Insights", items, demo }: { title?: string; items?: any; demo?: any }) {
  return (
    <Panel title={title}>
      <div className="pi-insights">
        {demo ? (
          items.map((item) => (
            <p key={item}>
              ✓ <span>{item}</span>
            </p>
          ))
        ) : (
          <p>{unavailable}</p>
        )}
      </div>
    </Panel>
  );
}
function Risk({ data, demo, values }: { data?: any; demo?: any; values?: any }) {
  const risks = [
    ["Packer Off", 31],
    ["Cuttings Bed", 26],
    ["Mechanical", 11],
    ["Overbalance", 17],
    ["High ECD", 9],
  ];
  const forecast = [
    ["ROP (m/hr)", show(values.rop), "28.1", "↑"],
    ["WOB (t)", show(values.wob), "13.0", "↑"],
    ["Torque (kNm)", show(values.torque), "16.5", "↑"],
    ["SPP (psi)", show(values.spp), "175", "↑"],
    ["Flow (gpm)", show(values.flowIn), "835", "↑"],
  ];
  return (
    <div className="pi-screen">
      <div className="pi-grid pi-risk-top">
        <Panel title="Stuck Pipe Risk (Next 6 Hours)">
          <div className="pi-split">
            <DonutGauge title="" value={24} label="Low Risk" demo={demo} />
            <div className="pi-risk-list">
              {risks.map(([label, value], i) => (
                <div key={label}>
                  <span>{label}</span>
                  <b style={{ color: colors[i] }}>
                    {demo ? `${value}%` : "--"}
                  </b>
                </div>
              ))}
            </div>
          </div>
        </Panel>
        <Bars
          title="Dysfunction Probability"
          demo={demo}
          items={[
            ["High MSE", 32],
            ["Bit Balling", 27],
            ["Stick-Slip", 16],
            ["Poor WOB Transfer", 14],
            ["Flow Instability", 11],
          ]}
        />
        <Panel title="Anomaly Detection">
          <DataTable
            columns={["Parameter", "Status"]}
            rows={[
              "Torque",
              "RPM",
              "Flow In",
              "SPP",
              "Mud Temp",
              "Vibration",
            ].map((item, i) => [
              item,
              demo ? (i === 5 ? "Watch" : "Normal") : unavailable,
            ])}
          />
        </Panel>
      </div>
      <div className="pi-grid pi-risk-mid">
        <Panel title="Parameter Forecast (Next 6 Hours)">
          <DataTable
            columns={["Parameter", "Current", "Predicted", "Trend"]}
            rows={demo ? forecast : []}
          />
        </Panel>
        <Chart
          title="Offset Well Comparison (ROP)"
          data={data}
          series={[
            ["rop", "Current Well", C.cyan],
            ["offsetRop", "Offset Well", C.green],
            ["industryRop", "Industry Avg", C.amber],
          ]}
          empty="OFFSET DATA NOT AVAILABLE"
        />
        <Advice
          demo={demo}
          items={[
            "Maintain WOB within the recommended operating range",
            "Clean hole if torque increases",
            "Monitor pit volume for gain/loss",
            "Consider reaming if drag trend persists",
          ]}
        />
      </div>
      <div className="pi-grid pi-risk-bottom">
        <Chart
          title="Risk Trend (Selected Range)"
          data={data}
          series={[
            ["risk", "Stuck Pipe Risk", C.red],
            ["control", "Well Control Risk", C.amber],
            ["equipment", "Equipment Failure Risk", C.cyan],
            ["overall", "Overall Risk", C.purple],
          ]}
        />
        <Insight
          demo={demo}
          items={[
            "Current ROP is higher than offset wells",
            "No significant well-control risk detected",
            "Torque trend is stable",
            "Model confidence: 87%",
          ]}
        />
      </div>
    </div>
  );
}
function Optimization({ data, demo, values }: { data?: any; demo?: any; values?: any }) {
  const targets = [
    ["WOB (t)", show(values.wob), "13.0 - 15.0", "14.0"],
    ["RPM", show(values.rpm), "180 - 220", "200"],
    ["Flow (gpm)", show(values.flowIn), "850 - 950", "900"],
    ["SPP (psi)", show(values.spp), "170 - 190", "180"],
    ["Torque (kNm)", show(values.torque), "14.0 - 18.0", "16.0"],
  ];
  return (
    <div className="pi-screen">
      <Kpis
        demo={demo}
        items={[
          [
            "Optimization Goal",
            "Maximize ROP",
            "Minimize Cost",
            C.cyan,
            Target,
          ],
          ["ROP Gain Potential", "+28", "%", C.green, TrendingUp],
          ["Cost Reduction", "-18", "%", C.green, Clock3],
          ["Efficiency Gain", "+22", "%", C.green, Cog],
          ["Recommendation Confidence", "87", "%", C.green, ShieldCheck],
        ]}
      />
      <div className="pi-grid pi-opt-top">
        <Panel title="Optimization Targets">
          <DataTable
            columns={["Parameter", "Current", "Suggested Range", "Target"]}
            rows={demo ? targets : []}
          />
        </Panel>
        <Bars
          title="Optimization Opportunities"
          demo={demo}
          items={[
            ["Increase WOB to optimal range", 28],
            ["Optimize RPM for bit type", 24],
            ["Increase flow rate", 18],
            ["Reduce stick-slip", 12],
            ["Optimize SPP / ECD window", 8],
          ]}
        />
        <Panel title="Current vs Optimized Parameter Set">
          <DataTable
            columns={["Parameter", "Current", "Optimized", "Change"]}
            rows={
              demo
                ? [
                    ["ROP (m/hr)", show(values.rop), "31.7", "+28%"],
                    ["WOB (t)", show(values.wob), "14.0", "+9%"],
                    ["RPM", show(values.rpm), "200", "+16%"],
                    ["Flow", show(values.flowIn), "900", "+10%"],
                    ["Torque", show(values.torque), "16.0", "+1%"],
                  ]
                : []
            }
          />
        </Panel>
      </div>
      <div className="pi-grid pi-opt-mid">
        <Chart
          title="Optimized Performance Forecast"
          data={data}
          series={[
            ["rop", "Current ROP", C.blue],
            ["optimizedRop", "Optimized ROP", C.green],
          ]}
        />
        <Panel title="Cost & Time Impact">
          <div className="pi-impact">
            {[
              ["Projected Drilling Time", "-2.2 days"],
              ["Fuel Consumption", "-70,000 L"],
              ["Operating Cost", "-$320K"],
            ].map(([name, value]) => (
              <div key={name}>
                <span>{name}</span>
                <b>{demo ? value : "--"}</b>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Constraint Monitor">
          <DataTable
            columns={["Parameter", "Current", "Limit", "Status"]}
            rows={
              demo
                ? [
                    ["ECD", "--", "≤ 1.45", "OK"],
                    ["Annular Pressure", "--", "≤ 120", "OK"],
                    ["Torque", show(values.torque), "≤ 20.0", "OK"],
                    ["Hook Load", show(values.hookLoad), "≤ 450", "OK"],
                    ["Surface Temp", "--", "≤ 90", "OK"],
                  ]
                : []
            }
          />
        </Panel>
      </div>
      <div className="pi-grid pi-risk-bottom">
        <Advice
          demo={demo}
          items={[
            "Gradually increase WOB while monitoring torque response",
            "Increase RPM within approved operating window",
            "Raise flow rate if hole cleaning allows",
            "Maintain SPP within the approved window",
          ]}
        />
        <Insight
          demo={demo}
          items={[
            "Optimization model predicts 28% ROP improvement",
            "No constraint violations expected",
            "Largest impact is WOB optimization",
            "Advisory only: no setpoints will be applied",
          ]}
        />
      </div>
    </div>
  );
}
function Offset({ data, demo, values }: { data?: any; demo?: any; values?: any }) {
  const sections = [
    ["Surface (0 - 500 m)", "18.2", "22.5", "-19%"],
    ["Conductor (500 - 1,000 m)", "22.6", "31.4", "-28%"],
    ["Intermediate (1,000 - 1,500 m)", "24.1", "35.8", "-33%"],
    ["Production (1,500 - 2,000 m)", "28.7", "36.2", "-21%"],
    ["Reservoir (2,000 - 2,500 m)", "26.3", "34.1", "-23%"],
  ];
  const series = [
    ["rop", "Current Well", C.cyan],
    ["offsetRop", "Best Offset", C.green],
    ["industryRop", "Industry Avg", C.amber],
  ];
  return (
    <div className="pi-screen">
      <Kpis
        demo={demo}
        items={[
          ["Current ROP", show(values.rop), "m/hr", C.cyan, TrendingUp],
          ["Offset Best ROP", "32.6", "m/hr", C.amber, Target],
          ["Performance Gap", "-24", "%", C.red, TrendingUp],
          ["Efficiency Gap", "-18", "%", C.red, Cog],
          ["Similarity Score", "87", "%", C.green, ShieldCheck],
        ]}
      />
      <div className="pi-grid pi-offset-top">
        <Chart
          title="Offset Well Comparison (ROP vs Depth)"
          data={data}
          series={series}
          empty="OFFSET DATA NOT AVAILABLE"
        />
        <Panel title="Formation Section Comparison">
          <DataTable
            columns={[
              "Formation / Section",
              "Current ROP",
              "Best Offset ROP",
              "Gap",
            ]}
            rows={demo ? sections : []}
            empty="OFFSET DATA NOT AVAILABLE"
          />
        </Panel>
        <Panel title="Parameter Benchmarking">
          <DataTable
            columns={["Parameter", "Current", "Best Offset", "Gap", "Trend"]}
            rows={
              demo
                ? [
                    ["WOB", show(values.wob), "14.1", "-9%", "↑"],
                    ["RPM", show(values.rpm), "172", "-9%", "↑"],
                    ["SPP", show(values.spp), "185", "-7%", "↑"],
                    ["Flow", show(values.flowIn), "865", "-5%", "↑"],
                    ["Torque", show(values.torque), "17.2", "-8%", "↑"],
                  ]
                : []
            }
            empty="OFFSET DATA NOT AVAILABLE"
          />
        </Panel>
      </div>
      <div className="pi-grid pi-offset-bottom">
        <Chart
          title="ROP Benchmark Trend (Offset Comparison)"
          data={data}
          series={series}
          empty="OFFSET DATA NOT AVAILABLE"
        />
        <Bars
          title="Performance Gap by Section"
          demo={demo}
          items={sections.map(([name, , , gap]) => [
            name,
            Math.abs(Number(gap.replace("%", ""))),
          ])}
        />
        <Advice
          title="Best Offset Recommendations"
          demo={demo}
          items={[
            "Follow offset WOB profile in similar formation",
            "Increase RPM within demonstrated offset range",
            "Maintain higher flow rate where hydraulics allow",
            "Optimize bit selection using offset run history",
          ]}
        />
        <DonutGauge
          title="Data Match Quality"
          value={87}
          label="High Confidence"
          demo={demo}
        />
      </div>
    </div>
  );
}
function Anomaly({ data, demo, values }: { data?: any; demo?: any; values?: any }) {
  const rows = [
    ["Torque", show(values.torque), "15.2", "+10.5%", "Watch"],
    ["RPM", show(values.rpm), "180", "+2.8%", "Normal"],
    ["Flow In", show(values.flowIn), "800", "+1.3%", "Normal"],
    ["SPP", show(values.spp), "172", "+13.4%", "Critical"],
    ["Mud Temp", "--", "75", "+4.0%", "Normal"],
    ["Vibration", "--", "0.25", "+68.0%", "Watch"],
  ];
  const deviations = [
    ["Torque", 11],
    ["RPM", 3],
    ["Flow In", 1],
    ["SPP", 13],
    ["Mud Temp", 4],
    ["Vibration", 68],
  ];
  return (
    <div className="pi-screen">
      <Kpis
        demo={demo}
        items={[
          ["Anomalies Active", "3", "", C.red, AlertTriangle],
          ["Critical Alerts", "1", "", C.red, AlertTriangle],
          ["Sensor Health", "98", "%", C.green, ShieldCheck],
          ["Model Confidence", "87", "%", C.purple, BrainCircuit],
          ["Event Rate", "5", "/ hr", C.cyan, TrendingUp],
        ]}
      />
      <div className="pi-grid pi-anomaly-top">
        <Panel title="Real-time Anomaly Status">
          <DataTable
            columns={["Parameter", "Value", "Baseline", "Deviation", "Status"]}
            rows={demo ? rows : []}
            empty="BASELINE CONFIGURATION REQUIRED"
          />
        </Panel>
        <Chart
          title="Anomaly Score Trend (Selected Range)"
          data={data}
          series={[
            ["anomalyTorque", "Torque", C.cyan],
            ["anomalySpp", "SPP", C.red],
            ["anomalyVibration", "Vibration", C.amber],
            ["anomalyTemp", "Mud Temp", C.green],
          ]}
          empty="BASELINE CONFIGURATION REQUIRED"
        />
        <Bars
          title="Parameter Deviation (Current vs Baseline)"
          demo={demo}
          items={deviations}
        />
      </div>
      <div className="pi-grid pi-anomaly-mid">
        <Panel title="Event Timeline (Selected Range)">
          <div className="pi-events">
            {["Torque", "RPM", "Flow In", "SPP", "Mud Temp", "Vibration"].map(
              (name, row) => (
                <div key={name}>
                  <span>{name}</span>
                  <i>
                    {demo &&
                      Array.from({ length: 8 }, (_, i) => (
                        <b
                          key={i}
                          style={{
                            left: `${(i * 13 + row * 9) % 95}%`,
                            background: colors[(i + row) % colors.length],
                          }}
                        />
                      ))}
                  </i>
                </div>
              ),
            )}
          </div>
        </Panel>
        <Advice
          title="Root Cause Hints"
          demo={demo}
          items={[
            "SPP increase correlates with rising torque and vibration",
            "Vibration pattern may indicate bit wear",
            "Torque trending higher than offset wells",
            "No significant anomalies detected in flow rate",
          ]}
        />
        <Panel title="Triggered Anomalies (Recent Events)">
          <DataTable
            columns={["Time", "Parameter", "Alert", "Severity", "Status"]}
            rows={
              demo
                ? [
                    ["14:12", "SPP", "High deviation", "Critical", "Active"],
                    [
                      "12:45",
                      "Vibration",
                      "Increasing trend",
                      "Watch",
                      "Active",
                    ],
                    ["10:23", "Torque", "Above baseline", "Watch", "Active"],
                    ["08:17", "SPP", "Spike detected", "Critical", "Resolved"],
                  ]
                : []
            }
            empty="BASELINE CONFIGURATION REQUIRED"
          />
        </Panel>
      </div>
      <div className="pi-grid pi-risk-bottom">
        <Advice
          demo={demo}
          items={[
            "Investigate high SPP for possible flow restriction",
            "Monitor vibration at the next connection",
            "Review torque trend against offset wells",
            "Continue monitoring; prepare contingency actions if anomaly persists",
          ]}
        />
        <Panel title="Confidence / Data Quality">
          <div className="pi-confidence">
            {[
              ["Model Confidence", 87, C.green],
              ["Data Availability", 98, C.green],
              ["Data Quality", 92, C.green],
              ["Anomaly Detection Accuracy", 76, C.cyan],
            ].map(([label, value, color]) => (
              <div key={label}>
                <DonutGauge title="" value={value} label={label} demo={demo} />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

export default function PredictiveIntelligence() {
  const [tab, setTab] = useState("Risk Forecast");
  const { values, trend, live, lastSourceData, demoMode, gto } = useAnalyticsData();
  const data = useMemo(() => chartData(trend, demoMode), [trend, demoMode]);
  const page = {
    "Risk Forecast": <Risk data={data} demo={demoMode} values={values} />,
    Optimization: <Optimization data={data} demo={demoMode} values={values} />,
    "Offset Comparison": <Offset data={data} demo={demoMode} values={values} />,
    "Anomaly Detection": (
      <Anomaly data={data} demo={demoMode} values={values} />
    ),
  }[tab];
  return (
    <AnalyticsLayout
      title="6. Predictive Intelligence"
      subtitle="Anticipate risks. Optimize operations."
      live={live}
      lastSourceData={lastSourceData}
      gto={gto}
    >
      <AnalyticsTabs items={tabs} value={tab} onChange={setTab} />
      {page}
      <Note>
        Predictive Intelligence is advisory only. No recommendations or
        setpoints are written to the PLC.
      </Note>
    </AnalyticsLayout>
  );
}
