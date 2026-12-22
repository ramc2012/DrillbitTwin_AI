import React, { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Legend,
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
  Droplets,
  Gauge,
  ShieldAlert,
  Target,
  Waves,
  Wind,
  Wrench,
} from "lucide-react";
import { AnalyticsLayout, MetricCard, Panel } from "./AnalyticsLayout";
import { AnalyticsTabs, DataTable, Note } from "./AnalyticsWidgets";
import useAnalyticsData from "./useAnalyticsData";
import {
  analyticsChartTheme as T,
  analyticsColors as C,
} from "./analyticsTheme";
import { downsampleTrend } from "./analyticsData";

const COLOR = { yellow: "#f5c542", orange: "#ff8a2a", lime: "#46e89a" };
const ICONS = [Target, Droplets, Gauge, ShieldAlert, Wind, Activity, Wrench];
const ppg = (n) =>
  Number.isFinite(n) ? n.toFixed(1) : "CONFIGURATION REQUIRED";
const val = (n, digits = 1) =>
  Number.isFinite(n)
    ? n.toLocaleString("en-IN", { maximumFractionDigits: digits })
    : "--";
const dataWithTime = (trend) =>
  downsampleTrend(trend).map((row) => ({
    ...row,
    time: new Date(row.timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
  }));

function Kpis({ items }: { items?: any }) {
  return (
    <div className="wb-kpis">
      {items.map(([label, value, unit, color, status], index) => (
        <MetricCard
          key={label}
          label={label}
          value={value}
          unit={unit}
          color={color}
          icon={ICONS[index % ICONS.length]}
          noData={value == null}
          status={status}
        />
      ))}
    </div>
  );
}
function Chart({ title, data, series, height = 175, action, legend = false, tabs, xLabel = "Time", yLabel = "Value" }: { title?: any; data?: any; series?: any; height?: number; action?: any; legend?: boolean; tabs?: any; xLabel?: string; yLabel?: string }) {
  const valid = data.some((row) =>
    series.some(([key]) => Number.isFinite(row[key])),
  );
  return (
    <Panel title={title} action={action} trendRange>
      {tabs ? <div className="wb-trend-tabs">{tabs.map((tab, index) => <button type="button" className={index === 0 ? "active" : ""} key={tab}>{tab}</button>)}</div> : null}
      <div className="wb-chart" style={{ height }}>
        {valid ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 8, right: 12, left: 4, bottom: 18 }}
            >
              <CartesianGrid stroke={T.grid} />
              <XAxis
                dataKey="time"
                tick={{ fill: T.axis, fontSize: 9 }}
                minTickGap={28}
                stroke={T.grid}
                label={{ value: xLabel, position: "insideBottom", offset: -11, fill: T.axis, fontSize: 10 }}
              />
              <YAxis
                tick={{ fill: T.axis, fontSize: 9 }}
                width={50}
                stroke={T.grid}
                label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 3, fill: T.axis, fontSize: 10 }}
              />
              <Tooltip contentStyle={T.tooltip} />
              {legend ? <Legend verticalAlign="top" height={20} iconType="square" wrapperStyle={{ fontSize: 10, color: T.axis }} /> : null}
              {series.map(([key, label, color]) => (
                <Line
                  key={key}
                  dataKey={key}
                  name={label}
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="wb-empty">CONFIGURATION REQUIRED</div>
        )}
      </div>
    </Panel>
  );
}
function IndicatorList({ values, demoMode }: { values?: any; demoMode?: any }) {
  const gain = Number.isFinite(values.gainLoss)
    ? `${val(values.gainLoss)} m3`
    : "SOURCE TAG REQUIRED";
  const flow = Number.isFinite(values.returnFlow)
    ? `${val(values.returnFlow)} %`
    : "SOURCE TAG REQUIRED";
  const state = demoMode ? "Good" : "CONFIGURATION REQUIRED";
  return (
    <Panel title="Key Indicators">
      <div className="wb-indicators">
        {[
          ["Gain / Loss", gain, C.green],
          ["Return Flow", flow, C.green],
          ["Annular Velocity", state, C.green],
          [
            "Cuttings Risk",
            demoMode ? "Moderate" : "CONFIGURATION REQUIRED",
            C.amber,
          ],
          [
            "SPP Trend",
            Number.isFinite(values.spp) ? "Stable" : "NO DATA",
            C.green,
          ],
          ["Influx Risk", demoMode ? "4 %" : "CONFIGURATION REQUIRED", C.blue],
          ["Loss Risk", demoMode ? "6 %" : "CONFIGURATION REQUIRED", C.green],
          [
            "Packoff Risk",
            demoMode ? "21 %" : "CONFIGURATION REQUIRED",
            C.amber,
          ],
          [
            "Stuck Pipe Risk",
            demoMode ? "24 %" : "CONFIGURATION REQUIRED",
            C.amber,
          ],
        ].map(([label, value, color]) => (
          <div key={label}>
            <span>{label}</span>
            <b style={{ color }}>{value}</b>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function Recommendations({ items }: { items?: any }) {
  return (
    <Panel title="Recommendations">
      <div className="wb-recommendations">
        {items.map((item) => (
          <p key={item}>
            ✓ <span>{item}</span>
          </p>
        ))}
      </div>
    </Panel>
  );
}
function WellboreSchematic({ values, gto }: { values?: any; gto?: any }) {
  const plannedDepth = Number(gto?.activeWell?.planned_td) || Number(values.wellDepth) || 0;
  const sections = [...(gto?.activeGTO?.sections || [])].sort((a, b) => a.depth_from - b.depth_from);
  const depthTicks = plannedDepth ? [0, .15, .3, .45, .6, .75, .9, 1].map((ratio) => Math.round(plannedDepth * ratio).toLocaleString("en-IN")) : [];
  return (
    <Panel title="Wellbore Schematic">
      {sections.length && plannedDepth ? <div className="wb-schematic">
        <span className="wb-schematic-axis-title">Depth (m)</span>
        <div className="wb-depth">
          {depthTicks.map((depth) => <span key={depth}>{depth}</span>)}
        </div>
        <div className="wb-hole">
          {sections.map((section) => <i key={section.id || section.depth_from} className="wb-casing" style={{ top: `${(section.depth_from / plannedDepth) * 100}%`, height: `${Math.max(2, ((section.depth_to - section.depth_from) / plannedDepth) * 100)}%` }} />)}
          <i className="wb-mud" />
          <i className="wb-pipe" />
        </div>
        <div className="wb-labels">
          {sections.map((section) => <span key={section.id || section.section_name}>{section.section_name || `${section.hole_size} in section`}<small>{section.depth_from} - {section.depth_to} m</small></span>)}
          <span>Current bit depth<small>{val(values.bitDepth, 0)} m</small></span>
        </div>
      </div> : <div className="wb-empty">ACTIVE GTO SECTION GEOMETRY REQUIRED</div>}
    </Panel>
  );
}
function KeyParameters({ gto, title = "Key Wellbore Parameters" }: { gto?: any; title?: string }) {
  const formation = gto?.formationPressure;
  const values = [
    ["ECD Limit", formation?.ecd_limit],
    ["Pore Pressure", formation?.pore_pressure],
    ["Fracture Gradient", formation?.fracture_gradient],
    ["Planned Mud Weight", formation?.mud_weight],
  ];
  return (
    <Panel title={title}>
      <div className="wb-parameters">
        {values.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{Number.isFinite(Number(value)) ? Number(value).toFixed(1) : "--"}</strong>
            <em>ppg</em>
          </div>
        ))}
      </div>
    </Panel>
  );
}
function Overview({ values, trend, demoMode, gto }: { values?: any; trend?: any; demoMode?: any; gto?: any }) {
  const data = dataWithTime(trend);
  const modelData = demoMode
    ? data.map((row, i) => ({
        ...row,
        ecd: 14.2 + Math.sin(i / 12) * 0.12,
        porePressure: 12.8 + Math.cos(i / 10) * 0.1,
        fractureGradient: 15.6 + Math.cos(i / 14) * 0.12,
        mudWeight: 11.9 + Math.sin(i / 15) * 0.03,
        returnFlowRate: Number.isFinite(row.flowIn) ? row.flowIn * (0.96 + Math.sin(i / 14) * 0.01) : null,
        cuttings: 10.4 + Math.sin(i / 10) * 1.1 + (i % 29 === 0 ? 1.2 : 0),
      }))
    : data.map((row) => ({ ...row, returnFlowRate: null, cuttings: null }));
  const tanks = [1, 2, 3, 4].map((i) => ({
    name: `Tank ${i}`,
    value: values[`tank${i}`],
  }));
  return (
    <div className="wb-screen">
      <div className="wb-top">
        <Kpis
          items={[
            ["Well Balance", demoMode ? "97.7" : null, "ppg", C.green],
            ["Hole Cleaning", demoMode ? "84.1" : null, "%", COLOR.yellow],
            ["Hydraulics", demoMode ? "92.0" : null, "%", C.cyan],
            ["Wellbore Risk", demoMode ? "18.0" : null, "/100", C.red],
          ]}
        />
        <KeyParameters gto={gto} />
      </div>
      <div className="wb-overview-row">
        <WellboreSchematic values={values} gto={gto} />
        <IndicatorList values={values} demoMode={demoMode} />
        <Chart
          title="Real-time Trends"
          data={modelData}
          series={[
            ["ecd", "ECD", C.blue],
            ["porePressure", "Pore Pressure", COLOR.yellow],
            ["fractureGradient", "Fracture Gradient", C.red],
            ["mudWeight", "Mud Weight", C.green],
          ]}
          height={212}
          legend
          tabs={["ECD", "Pore Pressure", "Mud Weight", "Annular Velocity"]}
          yLabel="Pressure (ppg)"
        />
      </div>
      <div className="wb-three">
        <Chart
          title="Flow In vs Return Flow"
          data={modelData}
          series={[
            ["flowIn", "Flow In", C.blue],
            ["returnFlowRate", "Return Flow", C.green],
          ]}
          legend
          yLabel="Flow (L/min)"
        />
        <Panel title="Tank Volumes (m3)">
          <ResponsiveContainer width="100%" height={175}>
            <BarChart data={tanks}>
              <CartesianGrid stroke={T.grid} vertical={false} />
              <XAxis dataKey="name" tick={{ fill: T.axis, fontSize: 10 }} />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} />
              <Tooltip contentStyle={T.tooltip} />
              <Bar dataKey="value" fill={C.cyan}>
                {tanks.map((item, i) => (
                  <Cell
                    key={item.name}
                    fill={[C.cyan, C.blue, C.blue, C.cyan][i]}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>
        <Chart
          title="Cuttings Concentration"
          data={modelData}
          series={[["cuttings", "Cuttings Conc. (%)", COLOR.orange]]}
          legend
          yLabel="Concentration (%)"
        />
      </div>
    </div>
  );
}
function WellBalance({ values, trend, demoMode, gto }: { values?: any; trend?: any; demoMode?: any; gto?: any }) {
  const data = dataWithTime(trend);
  const formation = gto?.formationPressure;
  const mudWeight = Number(formation?.mud_weight);
  const porePressure = Number(formation?.pore_pressure);
  const fractureGradient = Number(formation?.fracture_gradient);
  const ecdLimit = Number(formation?.ecd_limit);
  const depthData = data.map((row) => ({ ...row, pressure: Number.isFinite(porePressure) ? porePressure : null, ecd: Number.isFinite(ecdLimit) ? ecdLimit : null, fracture: Number.isFinite(fractureGradient) ? fractureGradient : null, poreMargin: Number.isFinite(mudWeight) && Number.isFinite(porePressure) ? mudWeight - porePressure : null, fractureMargin: Number.isFinite(mudWeight) && Number.isFinite(fractureGradient) ? fractureGradient - mudWeight : null }));
  return (
    <div className="wb-screen">
      <Kpis
        items={[
          ["Planned Mud Weight", val(mudWeight), "ppg", C.green],
          ["ECD Limit", val(ecdLimit), "ppg", C.blue],
          ["Pore Pressure", val(porePressure), "ppg", COLOR.yellow],
          ["Fracture Gradient", val(fractureGradient), "ppg", C.purple],
          ["Mud Window", Number.isFinite(fractureGradient) && Number.isFinite(porePressure) ? val(fractureGradient - porePressure) : null, "ppg", C.green],
        ]}
      />
      <div className="wb-three">
        <Chart
          title="Wellbore Pressure Profile"
          data={depthData}
          series={[
            ["pressure", "Pore Pressure", C.green],
            ["ecd", "Mud Weight", C.blue],
            ["fracture", "Fracture Gradient", C.red],
          ]}
        />
        <Panel title="Mud Weight Window">
          <div className="wb-window">
            <span className="wb-window-y-title">Depth (m)</span>
            <div className="wb-window-y-ticks">
              {["0", "500", "1,000", "1,500", "2,000", "2,500", "3,000", "3,426"].map((depth) => <span key={depth}>{depth}</span>)}
            </div>
            <div className="wb-window-plot">
              <span className="wb-window-zone wb-window-safe">Safe Window</span>
              <span className="wb-window-zone wb-window-risk">Fracture Risk</span>
              {[["pore", "Pore Pressure", porePressure], ["mud", "Planned Mud", mudWeight], ["ecd", "ECD Limit", ecdLimit], ["fracture", "Fracture Gradient", fractureGradient]].map(([key, label, reading]: any) => Number.isFinite(reading) ? <span key={key} className={`wb-window-marker wb-window-${key}`} style={{ left: `${Math.max(0, Math.min(100, ((reading - 8) / 12) * 100))}%` }}><b>{label}</b><strong>{reading.toFixed(1)}</strong></span> : null)}
            </div>
            <div className="wb-window-x-ticks">
              {["8", "10", "12", "14", "16", "18", "20"].map((pressure) => <span key={pressure}>{pressure}</span>)}
            </div>
            <span className="wb-window-x-title">Pressure (ppg)</span>
          </div>
        </Panel>
        <Panel title="Well Balance Status">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={[
              ["Planned Mud Weight", ppg(mudWeight)],
              ["ECD Limit", ppg(ecdLimit)],
              ["Pore Pressure", ppg(porePressure)],
              ["Fracture Gradient", ppg(fractureGradient)],
              ["Margin to Fracture", ppg(Number.isFinite(fractureGradient) && Number.isFinite(mudWeight) ? fractureGradient - mudWeight : null)],
              [
                "Well Balance Status",
                Number.isFinite(mudWeight) && Number.isFinite(porePressure) && Number.isFinite(fractureGradient) ? (mudWeight > porePressure && mudWeight < fractureGradient ? "Within GTO Window" : "Outside GTO Window") : "CONFIGURATION REQUIRED",
              ],
            ]}
          />
        </Panel>
      </div>
      <div className="wb-three">
        <Panel title="Depth Wise Pressure Data">
          <DataTable
            columns={[
              "Depth (m)",
              "Mud Weight",
              "ECD",
              "Pore Pressure",
              "Fracture Gradient",
            ]}
            rows={
              demoMode
                ? [
                    [0, "11.9", "12.1", "11.2", "15.1"],
                    [1000, "11.9", "13.0", "12.1", "15.3"],
                    [2000, "11.9", "14.2", "12.8", "15.6"],
                    [3426, "11.9", "15.4", "13.6", "16.0"],
                  ]
                : []
            }
          />
        </Panel>
        <Chart
          title="Pressure Margin Trend"
          data={depthData}
          series={[
            ["poreMargin", "Margin to Pore Pressure", C.blue],
            ["fractureMargin", "Margin to Fracture", COLOR.yellow],
          ]}
        />
        <Recommendations
          items={[
            "Maintain current mud weight",
            "Monitor ECD during high pump rates",
            "Keep safety margin above configured limit",
            "Confirm fracture gradient from latest FIT",
          ]}
        />
      </div>
      <div className="wb-three">
        <Chart
          title="Annular Pressure Loss (APL)"
          data={depthData}
          series={[["measuredApl", "Measured APL", C.blue], ["modelApl", "Model APL", C.green]]}
          legend
          yLabel="APL (ppg)"
        />
        <Chart
          title="Pore Pressure & Fracture Gradient Trend"
          data={depthData}
          series={[["pressure", "Pore Pressure", C.green], ["fracture", "Fracture Gradient", C.red]]}
          legend
          yLabel="Pressure (ppg)"
        />
        <Panel title="Formation Integrity Indicators">
          <IndicatorList values={values} demoMode={false} />
        </Panel>
      </div>
    </div>
  );
}
function HoleCleaning({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = dataWithTime(trend);
  // A direct cuttings sensor is not configured. Use only the measured return-flow
  // imbalance as a clearly derived screening index, never as a lab measurement.
  const cleaningData = data.map((row) => ({
    ...row,
    cuttings: Number.isFinite(row.returnFlow) ? clampRisk(100 - row.returnFlow) : null,
    returnFlowRate: Number.isFinite(row.flowIn) && Number.isFinite(row.returnFlow) ? row.flowIn * (row.returnFlow / 100) : null,
  }));
  const heatPoints = cleaningData.map((row) => ({ depth: row.wellDepth ?? row.bitDepth, cuttings: row.cuttings })).filter((row) => Number.isFinite(row.depth) && Number.isFinite(row.cuttings));
  const heatDepth = Math.max(...heatPoints.map((row) => row.depth), 0);
  const particles = data.map((row, i) => ({
    x: 30 + i * 6,
    y: 10 + (i % 18) * 4,
    color: i < 35 ? C.blue : i < 72 ? C.green : i < 112 ? COLOR.yellow : C.red,
  }));
  return (
    <div className="wb-screen wb-cleaning-screen">
      <Kpis
        items={[
          [
            "Cuttings Concentration",
            demoMode ? "12.4" : null,
            "%",
            COLOR.yellow,
            "Normal",
          ],
          ["Annular Velocity", demoMode ? "2.8" : null, "m/s", C.cyan, "Good"],
          [
            "Return Flow",
            Number.isFinite(values.returnFlow) ? val(values.returnFlow) : null,
            "%",
            C.green,
            "Normal",
          ],
          [
            "Pit Volume / Active",
            Number.isFinite(values.tankVolume) ? val(values.tankVolume) : null,
            "m3",
            C.cyan,
            "Adequate",
          ],
          ["Settling Trend", demoMode ? "Low" : null, "", COLOR.orange, "Good"],
        ]}
      />
      <div className="wb-three wb-cleaning-trends-row">
        <Chart
          title="Derived Cuttings Loading Trend"
          data={cleaningData}
          series={[["cuttings", "Return-flow imbalance (%)", COLOR.orange]]}
          legend
          yLabel="Concentration (%)"
        />
        <Panel title="Particle Size Distribution">
          <div className="wb-scatter">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 10, bottom: 16, left: 4 }}>
                <CartesianGrid stroke={T.grid} />
                <XAxis
                  type="number"
                  dataKey="x"
                  tick={{ fill: T.axis, fontSize: 9 }}
                  label={{ value: "Particle Size (µm)", position: "insideBottom", offset: -10, fill: T.axis, fontSize: 10 }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  tick={{ fill: T.axis, fontSize: 9 }}
                  width={44}
                  label={{ value: "Count (%)", angle: -90, position: "insideLeft", fill: T.axis, fontSize: 10 }}
                />
                <Tooltip contentStyle={T.tooltip} />
                <Scatter data={particles}>
                  {particles.map((point, index) => <Cell key={index} fill={point.color} />)}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Chart
          title="Flow In vs Return Flow"
          data={cleaningData}
          series={[
            ["flowIn", "Flow In", C.blue],
            ["returnFlowRate", "Return Flow", C.green],
          ]}
          legend
          yLabel="Flow (L/min)"
        />
      </div>
      <div className="wb-cleaning-row">
        <Panel title="Hole Cleaning Status">
          <DataTable
            columns={["Indicator", "Value"]}
            rows={[
              [
                "Cuttings Concentration",
                demoMode ? "12.4 %" : "CONFIGURATION REQUIRED",
              ],
              [
                "Annular Velocity",
                demoMode ? "2.8 m/s" : "CONFIGURATION REQUIRED",
              ],
              [
                "Return Flow",
                Number.isFinite(values.returnFlow)
                  ? `${val(values.returnFlow)} %`
                  : "SOURCE TAG REQUIRED",
              ],
              [
                "Pit Gain / Loss",
                Number.isFinite(values.gainLoss)
                  ? `${val(values.gainLoss)} m3`
                  : "SOURCE TAG REQUIRED",
              ],
              ["Bed Thickness", "CONFIGURATION REQUIRED"],
              ["Cleaning Efficiency", "CONFIGURATION REQUIRED"],
              ["Status", demoMode ? "Good" : "CONFIGURATION REQUIRED"],
            ]}
          />
        </Panel>
        <Panel title="Depth vs Cuttings Loading (Derived)">
          <div className="wb-heatmap-frame">
            {heatPoints.length ? <div className="wb-heat-chart"><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 8, right: 10, bottom: 22, left: 42 }}><CartesianGrid stroke={T.grid} /><XAxis type="number" dataKey="cuttings" domain={[0, "auto"]} tick={{ fill: T.axis, fontSize: 9 }} label={{ value: "Return-flow imbalance (%)", position: "insideBottom", offset: -13, fill: T.axis, fontSize: 10 }} /><YAxis type="number" dataKey="depth" domain={[0, heatDepth]} reversed tick={{ fill: T.axis, fontSize: 9 }} width={42} label={{ value: "Depth (m)", angle: -90, position: "insideLeft", offset: 5, fill: T.axis, fontSize: 10 }} /><Tooltip contentStyle={T.tooltip} /><Scatter name="Derived loading index" data={heatPoints}>{heatPoints.map((point, index) => <Cell key={index} fill={point.cuttings > 15 ? C.red : point.cuttings > 8 ? COLOR.yellow : C.green} />)}</Scatter></ScatterChart></ResponsiveContainer></div> : <div className="wb-empty">RETURN FLOW AND DEPTH HISTORY REQUIRED</div>}
          </div>
        </Panel>
        <Recommendations
          items={[
            "Maintain annular velocity above configured target",
            "Keep cuttings concentration below configured limit",
            "Monitor for bed build-up",
            "Ensure flow-rate balance between inlet and returns",
            "Check pump efficiency and liners",
          ]}
        />
      </div>
    </div>
  );
}
function Hydraulics({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = dataWithTime(trend);
  const hydraulicTrend = demoMode
    ? data.map((row) => ({
        ...row,
        deltaSpp: 8 + Math.sin(row.timestamp / 60000) * 1.2,
        pumpOutput: row.flowIn * 0.96,
        annularVelocity: 2.8 + Math.sin(row.timestamp / 90000) * 0.1,
        modelSpp: Number.isFinite(row.spp) ? row.spp * 0.96 : null,
      }))
    : data;
  const pie = demoMode
    ? [
        ["String Loss", 82, C.blue],
        ["Bit / Nozzle Loss", 36, COLOR.yellow],
        ["Annular Loss", 54, C.red],
        ["Surface Loss", 0, C.green],
      ]
    : [];
  const pieTotal = pie.reduce((total: any, [, value]) => total + value, 0);
  return (
    <div className="wb-screen">
      <Kpis
        items={[
          ["SPP", val(values.spp), "bar", C.green],
          ["Flow Rate", val(values.flowIn), "L/min", C.cyan],
          ["Annular Velocity", demoMode ? "2.8" : null, "m/s", COLOR.yellow],
          ["Active Pumps", demoMode ? "2" : null, "", C.green],
          ["Hydraulic Efficiency", demoMode ? "91" : null, "%", C.green],
        ]}
      />
      <div className="wb-three wb-hyd-top">
        <Chart
          title="Surface Pressure Trend"
          data={hydraulicTrend}
          series={[
            ["spp", "SPP", C.blue],
            ["deltaSpp", "Delta SPP", C.red],
          ]}
          legend
          yLabel="Pressure (bar)"
        />
        <Chart
          title="Flow Rate & Pump Output"
          data={hydraulicTrend}
          series={[
            ["flowIn", "Flow In", C.blue],
            ["pumpOutput", "Pump Output", C.green],
          ]}
          legend
          yLabel="Flow (L/min)"
        />
        <Panel title="Hydraulic Parameters">
          <DataTable
            columns={["Parameter", "Value"]}
            rows={[
              ["Actual SPP", `${val(values.spp)} bar`],
              ["Delta SPP", "CONFIGURATION REQUIRED"],
              ["Flow In", `${val(values.flowIn)} L/min`],
              ["Return Flow", `${val(values.returnFlow)} %`],
              [
                "Annular Velocity",
                demoMode ? "2.8 m/s" : "CONFIGURATION REQUIRED",
              ],
              [
                "Hydraulic Efficiency",
                demoMode ? "91 %" : "CONFIGURATION REQUIRED",
              ],
              ["Status", demoMode ? "Good" : "CONFIGURATION REQUIRED"],
            ]}
          />
        </Panel>
      </div>
      <div className="wb-hyd-middle">
        <Panel title="Pressure Loss Distribution">
          <div className="wb-pie-layout">
            <div className="wb-pie">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pie.map(([name, value]) => ({ name, value }))}
                    dataKey="value"
                    innerRadius="48%"
                    outerRadius="75%"
                  >
                    {pie.map(([, , color]: any) => (
                      <Cell key={color} fill={color} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <strong>
                {demoMode ? val(values.spp) : "--"}
                <small> bar</small>
              </strong>
            </div>
            <div className="wb-pie-legend">
              {pie.map(([name, value, color]: any) => (
                <div key={name}>
                  <i style={{ background: color }} />
                  <span>{name}</span>
                  <b>{value} bar ({pieTotal ? Math.round((value / pieTotal) * 100) : 0}%)</b>
                </div>
              ))}
            </div>
          </div>
        </Panel>
        <Chart
          title="Hydraulic Model vs Depth"
          data={hydraulicTrend}
          series={[["spp", "Actual SPP", C.blue], ["modelSpp", "Modelled SPP", COLOR.yellow]]}
          legend
          yLabel="Pressure (bar)"
        />
        <Panel title="Pump Performance">
          <DataTable
            columns={["Pump 1", "Pump 2"]}
            rows={[
              ["Online", "Online"],
              ["SPM", "CONFIGURATION REQUIRED"],
              ["Pressure", "CONFIGURATION REQUIRED"],
              ["Efficiency", "CONFIGURATION REQUIRED"],
              ["Status", demoMode ? "Good" : "CONFIGURATION REQUIRED"],
            ]}
          />
        </Panel>
      </div>
      <div className="wb-hyd-bottom">
        <Chart
          title="Annular Velocity Trend"
          data={hydraulicTrend}
          series={[["annularVelocity", "Annular Velocity", C.green]]}
          yLabel="Velocity (m/s)"
        />
        <Recommendations
          items={[
            "Maintain flow rate above configured target",
            "Monitor SPP rise for hole restriction",
            "Keep annular velocity above engineering limit",
            "Check pump efficiency and liner wear",
            "Compare actual vs modelled pressure losses",
          ]}
        />
      </div>
    </div>
  );
}
const clampRisk = (value) => Math.max(0, Math.min(100, value));
function screeningRisk(row, formation, torqueBaseline) {
  const mud = Number(formation?.mud_weight);
  const pore = Number(formation?.pore_pressure);
  const fracture = Number(formation?.fracture_gradient);
  const gainLoss = Number(row?.gainLoss);
  const returnFlow = Number(row?.returnFlow);
  const torque = Number(row?.torque);
  const loss = Number.isFinite(fracture) && Number.isFinite(mud) ? clampRisk(55 - (fracture - mud) * 25 + (Number.isFinite(gainLoss) ? Math.max(0, -gainLoss) * 15 : 0)) : null;
  const influx = Number.isFinite(pore) && Number.isFinite(mud) ? clampRisk(55 - (mud - pore) * 25 + (Number.isFinite(gainLoss) ? Math.max(0, gainLoss) * 15 : 0)) : null;
  const loading = Number.isFinite(returnFlow) ? Math.max(0, 100 - returnFlow) : null;
  const torqueRise = Number.isFinite(torque) && Number.isFinite(torqueBaseline) && torqueBaseline > 0 ? Math.max(0, (torque / torqueBaseline - 1) * 100) : null;
  return { loss, influx, packoff: loading == null && torqueRise == null ? null : clampRisk((loading || 0) * 2 + (torqueRise || 0)), stuck: torqueRise == null ? null : clampRisk(torqueRise * 1.5) };
}
function DepthRiskProfile({ trend, gto }: { trend?: any; gto?: any }) {
  const formation = gto?.formationPressure;
  const source = trend.filter((row) => Number.isFinite(row.wellDepth) || Number.isFinite(row.bitDepth));
  const baseline = source.map((row) => Number(row.torque)).filter(Number.isFinite);
  const torqueBaseline = baseline.length ? baseline.reduce((sum, value) => sum + value, 0) / baseline.length : null;
  const profile = source.map((row) => ({ depth: row.wellDepth ?? row.bitDepth, ...screeningRisk(row, formation, torqueBaseline) })).filter((row) => Number.isFinite(row.depth) && (Number.isFinite(row.stuck) || Number.isFinite(row.packoff)));
  const maximumDepth = Math.max(...profile.map((row) => row.depth), Number(gto?.activeWell?.planned_td) || 0);
  const depthTicks = maximumDepth ? [0, .15, .3, .45, .6, .75, .9, 1].map((ratio) => Math.round(maximumDepth * ratio).toLocaleString("en-IN")) : [];
  return <Panel title="Depth Risk Profile">
    <div className="wb-depth-risk-profile">
      <span className="wb-risk-depth-label">Depth (m)</span>
      <div className="wb-risk-depths">{depthTicks.map((depth) => <span key={depth}>{depth}</span>)}</div>
      <div className="wb-risk-well"><i /><b /><em /></div>
      <div className="wb-risk-profile-chart">
        {profile.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={profile} layout="vertical" margin={{ top: 8, right: 8, left: 0, bottom: 2 }}>
          <CartesianGrid stroke={T.grid} />
          <XAxis type="number" domain={[0, 100]} tick={{ fill: T.axis, fontSize: 8 }} />
          <YAxis type="number" dataKey="depth" domain={[0, maximumDepth]} reversed tick={{ fill: T.axis, fontSize: 8 }} hide />
          <Tooltip contentStyle={T.tooltip} />
          <Line dataKey="stuck" name="Stuck Pipe Risk" stroke={C.red} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
          <Line dataKey="packoff" name="Packoff Risk" stroke={COLOR.yellow} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
        </LineChart></ResponsiveContainer> : <div className="wb-empty">GTO WINDOW AND DEPTH/TREND DATA REQUIRED</div>}
      </div>
      <span className="wb-risk-level-label">Risk Level (%)</span>
      <div className="wb-risk-profile-legend"><i /> Stuck Pipe Risk <i /> Packoff Risk</div>
    </div>
  </Panel>;
}
function Risk({ values, trend, demoMode, gto }: { values?: any; trend?: any; demoMode?: any; gto?: any }) {
  const data = dataWithTime(trend);
  const torqueSamples = data.map((row) => Number(row.torque)).filter(Number.isFinite);
  const torqueBaseline = torqueSamples.length ? torqueSamples.reduce((sum, value) => sum + value, 0) / torqueSamples.length : null;
  const riskData = data.map((row) => {
    const risk = screeningRisk(row, gto?.formationPressure, torqueBaseline);
    return { ...row, lossRisk: risk.loss, influxRisk: risk.influx, packoffRisk: risk.packoff, stuckPipeRisk: risk.stuck };
  });
  const latestRisk: any = riskData.length ? riskData[riskData.length - 1] : {};
  const risks = [
    ["Loss Risk", Number.isFinite(latestRisk.lossRisk) ? val(latestRisk.lossRisk, 0) : null, "%", C.green],
    ["Influx Risk", Number.isFinite(latestRisk.influxRisk) ? val(latestRisk.influxRisk, 0) : null, "%", C.blue],
    ["Packoff Risk", Number.isFinite(latestRisk.packoffRisk) ? val(latestRisk.packoffRisk, 0) : null, "%", COLOR.yellow],
    ["Stuck Pipe Risk", Number.isFinite(latestRisk.stuckPipeRisk) ? val(latestRisk.stuckPipeRisk, 0) : null, "%", C.red],
    ["Overall Wellbore Risk", Object.values<number>(latestRisk).filter(Number.isFinite).length ? val(Math.max(...Object.values<number>(latestRisk).filter(Number.isFinite)), 0) : null, "%", C.green],
  ];
  const factors = [
    ["Flow Imbalance", 78],
    ["Cuttings Loading", 64],
    ["High Torque", 52],
    ["Rising Drag", 46],
    ["Narrow Mud Window", 38],
    ["High SPP", 28],
  ];
  return (
    <div className="wb-screen">
      <div className="wb-top wb-risk-header">
        <Kpis items={risks} />
        <KeyParameters gto={gto} title="Key Risk Parameters" />
      </div>
      <div className="wb-risk-top">
        <Chart
          title="Risk Trend (Selected Range)"
          data={riskData}
          series={[
            ["lossRisk", "Loss Risk", C.green],
            ["influxRisk", "Influx Risk", C.blue],
            ["packoffRisk", "Packoff Risk", COLOR.yellow],
            ["stuckPipeRisk", "Stuck Pipe Risk", C.red],
          ]}
        />
        <IndicatorList values={values} demoMode={demoMode} />
        <Panel title="Risk Assessment Matrix">
          <div className="wb-matrix-wrap">
            <span className="wb-matrix-y">Consequence</span>
            <div className="wb-matrix">
              {[["Loss", latestRisk.lossRisk], ["Influx", latestRisk.influxRisk], ["Packoff", latestRisk.packoffRisk], ["Stuck Pipe", latestRisk.stuckPipeRisk]].map(([label, score]) => Number.isFinite(score) ? <span key={label} style={{ left: `${Math.max(8, Math.min(88, score))}%`, top: `${Math.max(8, Math.min(88, 100 - score))}%` }}>{label}<br />{score.toFixed(0)}%</span> : null)}
            </div>
            <span className="wb-matrix-x">Likelihood</span>
            <div className="wb-risk-legend"><i /> Loss Risk <i /> Influx Risk <i /> Packoff Risk <i /> Stuck Pipe Risk</div>
          </div>
        </Panel>
      </div>
      <div className="wb-three wb-risk-detail-row">
        <DepthRiskProfile trend={trend} gto={gto} />
        <Panel title="Contributing Factors">
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={demoMode ? factors : []} layout="vertical">
              <CartesianGrid stroke={T.grid} horizontal={false} />
              <XAxis type="number" tick={{ fill: T.axis, fontSize: 9 }} />
              <YAxis
                type="category"
                dataKey="0"
                width={95}
                tick={{ fill: T.axis, fontSize: 9 }}
              />
              <Bar dataKey="1" fill={COLOR.yellow} />
            </BarChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Active Risk Events">
          <DataTable
            columns={["Time", "Event", "Severity", "Value", "Status"]}
            rows={
              demoMode
                ? [
                    ["14:12", "Increasing torque trend", "High", "18.5 kft-lb", "Active"],
                    [
                      "13:50",
                      "Cuttings concentration high",
                      "Moderate",
                      "12.4 %",
                      "Active",
                    ],
                    ["12:30", "SPP increasing", "Moderate", "172 bar", "Monitoring"],
                    ["11:18", "Reduced return flow", "Low", "98 %", "Resolved"],
                    ["09:52", "Drag trend increasing", "Moderate", "35 klbf", "Active"],
                    ["08:41", "Narrow mud window", "Low", "1.4 ppg", "Monitoring"],
                  ]
                : []
            }
          />
        </Panel>
      </div>
      <Recommendations
        items={[
          "Maintain close monitoring of return flow for early loss indications",
          "Watch cuttings concentration and optimize hole cleaning",
          "Review trip/ream plan if drag trend continues to increase",
          "Maintain mud weight within safe operating window",
        ]}
      />
    </div>
  );
}
export default function WellboreIntelligence() {
  const [tab, setTab] = useState("Overview");
  const { values, trend, live, lastSourceData, demoMode, gto } = useAnalyticsData();
  return (
    <AnalyticsLayout
      title="3. Wellbore Intelligence"
      subtitle="Understand the wellbore. Prevent problems. Optimize drilling outcomes."
      live={live}
      lastSourceData={lastSourceData}
      gto={gto}
    >
      <AnalyticsTabs
        items={[
          "Overview",
          "Well Balance",
          "Hole Cleaning",
          "Hydraulics",
          "Wellbore Risk",
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "Overview" && (
        <Overview values={values} trend={trend} demoMode={demoMode} gto={gto} />
      )}{" "}
      {tab === "Well Balance" && (
        <WellBalance values={values} trend={trend} demoMode={demoMode} gto={gto} />
      )}{" "}
      {tab === "Hole Cleaning" && (
        <HoleCleaning values={values} trend={trend} demoMode={demoMode} />
      )}{" "}
      {tab === "Hydraulics" && (
        <Hydraulics values={values} trend={trend} demoMode={demoMode} />
      )}{" "}
      {tab === "Wellbore Risk" && (
        <Risk values={values} trend={trend} demoMode={demoMode} gto={gto} />
      )}
      <Note>
        Wellbore calculations and recommendations are advisory only. No commands
        are sent to the PLC.
      </Note>
    </AnalyticsLayout>
  );
}
