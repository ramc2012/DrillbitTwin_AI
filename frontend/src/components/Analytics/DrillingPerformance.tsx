import type { ReactNode } from 'react';
import React, { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Legend,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  Clock3,
  Database,
  Gauge,
  ShieldAlert,
  Target,
  Waves,
  Zap,
} from "lucide-react";
import { AnalyticsLayout, MetricCard, Panel } from "./AnalyticsLayout";
import { AnalyticsTabs, DataTable, Note } from "./AnalyticsWidgets";
import useAnalyticsData from "./useAnalyticsData";
import {
  analyticsChartTheme as T,
  analyticsColors as C,
} from "./analyticsTheme";
import { downsampleTrend } from "./analyticsData";

const COLORS = { yellow: "#f5c542", orange: "#ff8a2a" };
const icons = [
  Activity,
  Target,
  Gauge,
  Waves,
  Zap,
  ShieldAlert,
  Database,
  Clock3,
];
const timeData = (trend) =>
  downsampleTrend(trend).map((row) => ({
    ...row,
    time: new Date(row.timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
  }));
const value = (values, key, digits = 1) =>
  Number.isFinite(values[key])
    ? values[key].toLocaleString("en-IN", { maximumFractionDigits: digits })
    : null;

function MiniKpis({ items }: { items?: any }) {
  return (
    <div className="dp-kpis">
      {items.map(([label, val, unit, color], i) => (
        <MetricCard
          key={label}
          label={label}
          value={val}
          unit={unit}
          color={color}
          icon={icons[i % icons.length]}
          noData={val == null}
        />
      ))}
    </div>
  );
}
function TrendPanel({
  title,
  data,
  series,
  height = 190,
  action,
  xLabel,
  yLabel,
  legend = false,
}: { title?: any; data?: any; series?: any; height?: number; action?: any; xLabel?: any; yLabel?: any; legend?: boolean }) {
  const valid = data.some((row) =>
    series.some(([key]) => Number.isFinite(row[key])),
  );
  return (
    <Panel title={title} action={action} trendRange>
      <div className="dp-chart" style={{ height }}>
        {valid ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 8, right: 12, left: 4, bottom: xLabel ? 17 : 0 }}
            >
              <CartesianGrid stroke={T.grid} />
              <XAxis
                dataKey="time"
                tick={{ fill: T.axis, fontSize: 9 }}
                minTickGap={28}
                stroke={T.grid}
                label={
                  xLabel
                    ? {
                        value: xLabel,
                        position: "insideBottom",
                        offset: -10,
                        fill: T.axis,
                        fontSize: 10,
                      }
                    : undefined
                }
              />
              <YAxis
                tick={{ fill: T.axis, fontSize: 9 }}
                width={xLabel ? 52 : 38}
                stroke={T.grid}
                label={
                  yLabel
                    ? {
                        value: yLabel,
                        angle: -90,
                        position: "insideLeft",
                        offset: 4,
                        fill: T.axis,
                        fontSize: 10,
                      }
                    : undefined
                }
              />
              <Tooltip contentStyle={T.tooltip} />
              {legend ? (
                <Legend
                  verticalAlign="top"
                  height={20}
                  iconType="square"
                  wrapperStyle={{ fontSize: 10, color: T.axis }}
                />
              ) : null}
              {series.map(([key, name, color]) => (
                <Line
                  key={key}
                  dataKey={key}
                  name={name}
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
          <div className="dp-empty">INSUFFICIENT DATA</div>
        )}
      </div>
    </Panel>
  );
}
function Bars({ items }: { items?: any }) {
  return (
    <div className="dp-bars">
      {items.map(([label, val, color]) => (
        <div key={label}>
          <span>{label}</span>
          <i>
            <b style={{ width: `${val || 0}%`, background: color }} />
          </i>
          <strong>{val == null ? "--" : `${val}%`}</strong>
        </div>
      ))}
    </div>
  );
}
function ScatterPanel({ title, data, xKey, yKey, children }: { title?: any; data?: any; xKey?: any; yKey?: any; children?: ReactNode }) {
  return (
    <Panel title={title}>
      <div className="dp-scatter">
        {children}
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart>
            <CartesianGrid stroke={T.grid} />
            <XAxis
              type="number"
              dataKey={xKey}
              tick={{ fill: T.axis, fontSize: 9 }}
            />
            <YAxis
              type="number"
              dataKey={yKey}
              tick={{ fill: T.axis, fontSize: 9 }}
            />
            <Tooltip contentStyle={T.tooltip} />
            <Scatter data={data} fill={C.cyan} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}
function Overview({ values, trend, demoMode, gto, rigConfig }: { values?: any; trend?: any; demoMode?: any; gto?: any; rigConfig?: any }) {
  const data = timeData(trend);
  const bitTrend = data.map((row) => ({
    ...row,
    // MSE is a simulated display series only in the application's existing demo mode.
    mse: demoMode && Number.isFinite(row.rop)
      ? 35.6 + Math.sin(row.timestamp / 180000) * 3
      : null,
  }));
  const v = (key, d = 1) => value(values, key, d);
  const hasGtoTargets = Object.values(gto?.targetParameters || {}).some(value => value != null && value !== '' && Number.isFinite(Number(value)));
  const hasRigTargets = Object.values(rigConfig || {}).some(value => value != null && value !== '' && Number.isFinite(Number(value)));
  const targets = hasGtoTargets ? gto.targetParameters : hasRigTargets ? rigConfig : null;
  const mapPoints = data.filter((row) => Number.isFinite(row.wob) && Number.isFinite(row.rpm) && Number.isFinite(row.rop));
  const wobTarget = Number(targets?.target_wob_min) + (Number(targets?.target_wob_max) - Number(targets?.target_wob_min)) / 2;
  const rpmTarget = Number(targets?.target_rpm_min) + (Number(targets?.target_rpm_max) - Number(targets?.target_rpm_min)) / 2;
  const hasTargetMap = targets?.target_wob_min != null && targets?.target_wob_max != null && targets?.target_rpm_min != null && targets?.target_rpm_max != null && Number.isFinite(wobTarget) && Number.isFinite(rpmTarget);
  const targetRange = (minimum, maximum) => targets?.[minimum] != null && targets?.[maximum] != null && Number.isFinite(Number(targets[minimum])) && Number.isFinite(Number(targets[maximum])) ? `${targets[minimum]} - ${targets[maximum]}` : "CONFIGURATION REQUIRED";
  const metrics = [
    ["ROP", v("rop"), "m/hr", C.cyan],
    ["On-bottom ROP", v("rop"), "m/hr", C.blue],
    ["MSE", demoMode ? "35.6" : null, "MPa", C.green],
    ["DOC", demoMode ? "4.3" : null, "mm/rev", C.purple],
    ["WOB", v("wob"), "t", C.amber],
    ["RPM", v("rpm"), "rpm", C.blue],
    ["Torque", v("torque"), "kNm", C.red],
    ["Efficiency", demoMode ? "89" : null, "%", C.green],
  ];
  return (
    <div className="dp-screen dp-overview-screen">
      <div className="dp-overview-top">
        <div>
          <MiniKpis items={metrics} />
          <div className="dp-overview-charts">
            <TrendPanel
              title="ROP, WOB & Torque Trend"
              data={data}
              series={[
                ["rop", "ROP (m/hr)", C.cyan],
                ["wob", "WOB (t)", C.amber],
                ["torque", "Torque (kNm)", COLORS.yellow],
              ]}
              xLabel="Time"
              yLabel="ROP / WOB / Torque"
            />
            <Panel title="WOB vs RPM Optimization Map">
              <div className="dp-map-frame">
                {mapPoints.length ? <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 12, bottom: 24, left: 30 }}>
                    <CartesianGrid stroke={T.grid} />
                    <XAxis type="number" dataKey="wob" name="WOB" unit=" t" tick={{ fill: T.axis, fontSize: 9 }} label={{ value: "WOB (t)", position: "insideBottom", offset: -14, fill: T.axis, fontSize: 10 }} />
                    <YAxis type="number" dataKey="rpm" name="RPM" unit=" rpm" tick={{ fill: T.axis, fontSize: 9 }} width={38} label={{ value: "RPM (rpm)", angle: -90, position: "insideLeft", offset: 5, fill: T.axis, fontSize: 10 }} />
                    <Tooltip contentStyle={T.tooltip} formatter={(number, name) => [Number(number).toFixed(1), name]} />
                    <Scatter name="Recorded operating points" data={mapPoints}>
                      {mapPoints.map((point, index) => <Cell key={point.timestamp || index} fill={point.rop >= (Number(targets?.target_rop) || Infinity) ? C.green : C.cyan} />)}
                    </Scatter>
                    {hasTargetMap ? <Scatter name="GTO target centre" data={[{ wob: wobTarget, rpm: rpmTarget }]} fill={C.amber} shape="star" /> : null}
                  </ScatterChart>
                </ResponsiveContainer> : <div className="dp-empty">RECORDED WOB, RPM AND ROP DATA REQUIRED</div>}
              </div>
              <div className="dp-legend">● Recorded point &nbsp; ★ Approved GTO target centre &nbsp; Green: target ROP met</div>
            </Panel>
          </div>
        </div>
        <div className="dp-stack">
          <Panel title="Drilling Parameter Roadmap">
            <DataTable
              columns={["Parameter", "Current", "Target", "Status"]}
              rows={[
                ["WOB", v("wob"), targetRange("target_wob_min", "target_wob_max"), targets?.target_wob_min != null ? "REFERENCE" : "--"],
                ["RPM", v("rpm", 0), targetRange("target_rpm_min", "target_rpm_max"), targets?.target_rpm_min != null ? "REFERENCE" : "--"],
                ["Flow", v("flowIn", 0), targetRange("target_flow_min", "target_flow_max"), targets?.target_flow_min != null ? "REFERENCE" : "--"],
                ["SPP", v("spp", 0), targetRange("target_spp_min", "target_spp_max"), targets?.target_spp_min != null ? "REFERENCE" : "--"],
                ["ROP", v("rop"), targets?.target_rop ?? "CONFIGURATION REQUIRED", targets?.target_rop != null ? "REFERENCE" : "--"],
              ]}
            />
          </Panel>
          <Panel title="Performance Indicators">
            <Bars
              items={[
                ["Energy Efficiency", 87, C.cyan],
                ["Mechanical Efficiency", 89, C.green],
                ["Hydraulic Efficiency", 91, C.green],
                ["Overall Performance", 89, C.green],
              ]}
            />
          </Panel>
        </div>
      </div>
      <div className="dp-overview-bottom">
        <TrendPanel
          title="Drilling Parameter Trends"
          data={data}
          series={[
            ["wob", "WOB (t)", C.amber],
            ["rpm", "RPM (rpm)", C.blue],
            ["spp", "SPP (bar)", C.green],
            ["torque", "Torque (kNm)", C.red],
          ]}
          height={170}
          action={<span>SELECTED RANGE</span>}
          xLabel="Time"
          yLabel="Value"
          legend
        />
        <Panel title="Bit Performance">
          <div className="dp-bit-cards">
            {[
              ["Bit Depth", v("bitDepth"), "m", Activity, C.cyan],
              ["Bit Run Hours", demoMode ? "56.4" : null, "hr", Clock3, C.blue],
              ["Bit Wear", demoMode ? "23" : null, "%", Database, C.green],
              ["IADC Code", demoMode ? "437" : null, "", Gauge, C.green],
            ].map(([label, stat, unit, Icon, color]) => (
              <div key={label}>
                <Icon color={color} size={20} />
                <span>{label}</span>
                <strong>{stat == null ? "CONFIGURATION REQUIRED" : `${stat}${unit ? ` ${unit}` : ""}`}</strong>
              </div>
            ))}
          </div>
          <TrendPanel
            title="Bit Performance Trend"
            data={bitTrend}
            series={[
              ["rop", "ROP (m/hr)", C.cyan],
              ["mse", "MSE (MPa)", C.amber],
            ]}
            height={112}
            xLabel="Time"
            yLabel="ROP / MSE"
            legend
          />
        </Panel>
      </div>
      <Note>
        Demo values are simulated for display only. Engineering limits and bit
        records remain advisory until configured.
      </Note>
    </div>
  );
}
function Optimization({ values, trend, demoMode, gto, rigConfig }: { values?: any; trend?: any; demoMode?: any; gto?: any; rigConfig?: any }) {
  const data = timeData(trend);
  const optimizationTrend = data.map((row) => ({
    ...row,
    // Forecasts are display-only in demo mode until an approved optimizer is configured.
    optimizedRop:
      demoMode && Number.isFinite(row.rop) ? row.rop * 1.22 : null,
  }));
  const v = (key) => value(values, key);
  const hasGtoTargets = Object.values(gto?.targetParameters || {}).some(value => value != null && value !== '' && Number.isFinite(Number(value)));
  const hasRigTargets = Object.values(rigConfig || {}).some(value => value != null && value !== '' && Number.isFinite(Number(value)));
  const targets = hasGtoTargets ? gto.targetParameters : hasRigTargets ? rigConfig : null;
  const average = (key) => {
    const samples = data.map((row) => Number(row[key])).filter(Number.isFinite);
    return samples.length ? samples.reduce((sum, sample) => sum + sample, 0) / samples.length : null;
  };
  const actualRop = average("rop");
  const targetRop = targets?.target_rop == null ? NaN : Number(targets.target_rop);
  const averageFuel = average("fuelRate");
  const hoursPer100m = Number.isFinite(actualRop) && actualRop > 0 ? 100 / actualRop : null;
  const targetHoursPer100m = Number.isFinite(targetRop) && targetRop > 0 ? 100 / targetRop : null;
  const timeSaved = Number.isFinite(hoursPer100m) && Number.isFinite(targetHoursPer100m) ? Math.max(0, hoursPer100m - targetHoursPer100m) : null;
  const fuelSaved = Number.isFinite(timeSaved) && Number.isFinite(averageFuel) ? timeSaved * averageFuel : null;
  const targetRange = (minimum, maximum) => targets?.[minimum] != null && targets?.[maximum] != null && Number.isFinite(Number(targets[minimum])) && Number.isFinite(Number(targets[maximum])) ? `${targets[minimum]} - ${targets[maximum]}` : "CONFIGURATION REQUIRED";
  const sensitivity = [
    ["WOB", 32],
    ["RPM", 26],
    ["Flow", 18],
    ["SPP", 14],
    ["DOC", 10],
  ];
  return (
    <div className="dp-screen">
      <MiniKpis
        items={[
          ["ROP", v("rop"), "m/hr", C.cyan],
          ["WOB", v("wob"), "t", C.amber],
          ["RPM", v("rpm"), "rpm", C.blue],
          ["Torque", v("torque"), "kNm", C.red],
          ["SPP", v("spp"), "bar", C.amber],
          ["MSE", demoMode ? "35.6" : null, "MPa", C.green],
        ]}
      />
      <div className="dp-optimization-top">
        <Panel title="Optimization Targets">
          <div className="dp-form">
            <label>
              Optimization Goal
              <select defaultValue="Maximize ROP">
                <option>Maximize ROP</option>
                <option>Minimize Cost</option>
              </select>
            </label>
            <h3>Parameter Limits</h3>
            {[
              ["WOB (t)", targetRange("target_wob_min", "target_wob_max")],
              ["RPM (rpm)", targetRange("target_rpm_min", "target_rpm_max")],
              ["Flow (L/min)", targetRange("target_flow_min", "target_flow_max")],
              ["SPP (bar)", targetRange("target_spp_min", "target_spp_max")],
              ["Target ROP (m/hr)", targets?.target_rop ?? "CONFIGURATION REQUIRED"],
            ].map(([a, b]) => (
              <p key={a}>
                <span>{a}</span>
                <b>{b}</b>
              </p>
            ))}
          </div>
        </Panel>
        <Panel title="ROP Sensitivity Analysis">
          <ResponsiveContainer width="100%" height={244}>
            <BarChart
              layout="vertical"
              data={sensitivity}
              margin={{ left: 5, right: 22 }}
            >
              <CartesianGrid stroke={T.grid} horizontal={false} />
              <XAxis
                type="number"
                domain={[0, 50]}
                tick={{ fill: T.axis, fontSize: 9 }}
              />
              <YAxis
                type="category"
                dataKey="0"
                tick={{ fill: T.axis, fontSize: 10 }}
                width={42}
              />
              <Bar
                dataKey="1"
                fill={C.blue}
                label={{ position: "right", fill: C.cyan, fontSize: 11 }}
              />
            </BarChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Recommended Setpoints">
          <DataTable
            columns={["Parameter", "Recommended", "Current"]}
            rows={[
              ["WOB (t)", targetRange("target_wob_min", "target_wob_max"), v("wob")],
              ["RPM (rpm)", targetRange("target_rpm_min", "target_rpm_max"), v("rpm")],
              ["Flow (L/min)", targetRange("target_flow_min", "target_flow_max"), v("flowIn")],
              ["SPP (bar)", targetRange("target_spp_min", "target_spp_max"), v("spp")],
              ["ROP (m/hr)", targets?.target_rop ?? "CONFIGURATION REQUIRED", v("rop")],
            ]}
          />
          <button type="button" className="dp-advisory-button" disabled>
            Apply Setpoints
          </button>
        </Panel>
      </div>
      <div className="dp-optimization-bottom">
        <TrendPanel
          title="ROP Optimization Trend"
          data={optimizationTrend}
          series={[
            ["rop", "Actual ROP", C.green],
            ["optimizedRop", "Optimized ROP", C.blue],
          ]}
          height={184}
          xLabel="Time"
          yLabel="ROP (m/hr)"
          legend
        />
        <Panel title="Cost & Time Impact (Projected)">
          <div className="dp-impact-cards">
            {[
              ["Time per 100 m", Number.isFinite(hoursPer100m) ? `${hoursPer100m.toFixed(1)} hr actual${Number.isFinite(targetHoursPer100m) ? ` / ${targetHoursPer100m.toFixed(1)} hr target` : ""}` : "ROP history required", Clock3],
              ["Fuel saved per 100 m", Number.isFinite(fuelSaved) ? `${fuelSaved.toFixed(0)} L at target ROP` : "Fuel-rate history required", Database],
              ["Operating cost", Number.isFinite(timeSaved) ? `${timeSaved.toFixed(1)} hr time opportunity / 100 m` : "Target ROP required", Target],
            ].map(([label, result, Icon]: any) => (
              <div key={label}>
                <span>{label}</span>
                <Icon size={34} color={C.green} />
                <strong>{result}</strong>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Note>
        Recommended setpoints are advisory only. No automatic PLC command or
        control action is enabled.
      </Note>
    </div>
  );
}
function BitPerformance({ values, trend, demoMode }: { values?: any; trend?: any; demoMode?: any }) {
  const data = timeData(trend);
  const v = (key) => value(values, key);
  const bitTrend = data.map((row, index) => ({
    ...row,
    runDepth: demoMode ? 2000 + (index / Math.max(1, data.length - 1)) * 2000 : row.bitDepth,
    mse: demoMode && Number.isFinite(row.rop) ? 35.6 + Math.sin(row.timestamp / 180000) * 3 : null,
    bitWear: demoMode ? 8 + (index / Math.max(1, data.length - 1)) * 15 + Math.sin(index / 9) * 1.5 : null,
  }));
  const previousRun = demoMode
    ? bitTrend.map((row, index) => ({
        runDepth: row.runDepth,
        rop: 14 + Math.sin(index / 7) * 5 + (index % 5),
      }))
    : [];
  return (
    <div className="dp-screen">
      <MiniKpis
        items={[
          ["Bit Depth", v("bitDepth"), "m", C.cyan],
          ["ROP", v("rop"), "m/hr", C.cyan],
          ["WOB", v("wob"), "t", C.amber],
          ["RPM", v("rpm"), "rpm", C.blue],
          ["Torque", v("torque"), "kNm", C.red],
          ["MSE", demoMode ? "35.6" : null, "MPa", C.green],
          ["Bit Run Hours", demoMode ? "56.4" : null, "hr", C.cyan],
          ["Bit Wear", null, "%", C.green],
        ]}
      />
      <div className="dp-bit-row dp-bit-row-top">
        <TrendPanel
          title="Bit Performance Trend"
          data={bitTrend}
          series={[
            ["rop", "ROP (m/hr)", C.cyan],
            ["wob", "WOB (t)", C.amber],
            ["torque", "Torque (kNm)", C.red],
            ["mse", "MSE (MPa)", C.green],
          ]}
          height={170}
          legend
        />
        <Panel title="Bit Depth vs ROP">
          <div className="dp-scatter dp-bit-scatter">
            {bitTrend.some((row) => Number.isFinite(row.runDepth) && Number.isFinite(row.rop)) ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 10, right: 12, bottom: 6, left: 4 }}>
                  <CartesianGrid stroke={T.grid} />
                  <XAxis type="number" dataKey="runDepth" name="Bit Depth" tick={{ fill: T.axis, fontSize: 9 }} label={{ value: "Bit Depth (m)", position: "insideBottom", offset: -4, fill: T.axis, fontSize: 10 }} />
                  <YAxis type="number" dataKey="rop" name="ROP" tick={{ fill: T.axis, fontSize: 9 }} width={38} label={{ value: "ROP (m/hr)", angle: -90, position: "insideLeft", fill: T.axis, fontSize: 10 }} />
                  <Tooltip contentStyle={T.tooltip} />
                  <Legend verticalAlign="top" height={20} iconType="circle" wrapperStyle={{ fontSize: 10, color: T.axis }} />
                  <Scatter name="Current Run" data={bitTrend} fill={C.blue} />
                  {previousRun.length ? <Scatter name="Previous Runs" data={previousRun} fill="#8394a7" /> : null}
                </ScatterChart>
              </ResponsiveContainer>
            ) : <div className="dp-empty">INSUFFICIENT DATA</div>}
          </div>
        </Panel>
        <TrendPanel
          title="Bit Wear Trend"
          data={bitTrend}
          series={[["bitWear", "Bit Wear (%)", COLORS.orange]]}
          height={170}
        />
      </div>
      <div className="dp-bit-row dp-bit-row-middle">
        <Panel title="Bit Information">
          <div className="dp-bit-info">
            <Database size={58} color={C.amber} />
            <div>{[["Bit Type", demoMode ? "PDC" : "CONFIGURATION REQUIRED"], ["Bit Size", demoMode ? "12 1/4 in" : "CONFIGURATION REQUIRED"], ["IADC Code", demoMode ? "437" : "CONFIGURATION REQUIRED"], ["Serial No.", demoMode ? "PDC-1256" : "CONFIGURATION REQUIRED"], ["Manufacturer", demoMode ? "NOV" : "CONFIGURATION REQUIRED"]].map(([label, stat]) => <p key={label}><span>{label}</span><b>{stat}</b></p>)}</div>
          </div>
        </Panel>
        <Panel title="Bit Run Summary">
          <div className="dp-run-summary">
            {[["Bit Run Hours", demoMode ? "56.4 hr" : null], ["Depth In", demoMode ? "2,834 m" : null], ["Depth Out", v("bitDepth")], ["Total Drilled", demoMode ? "592 m" : null], ["Average ROP", v("rop") && `${v("rop")} m/hr`], ["Average WOB", v("wob") && `${v("wob")} t`], ["Average Torque", v("torque") && `${v("torque")} kNm`], ["Average MSE", demoMode ? "35.6 MPa" : null]].map(([label, stat]) => <div key={label}><span>{label}</span><b>{stat || "CONFIGURATION REQUIRED"}</b></div>)}
          </div>
        </Panel>
        <Panel title="Bit Efficiency">
          <Bars
            items={[
              ["ROP Efficiency", 78, C.green],
              ["Energy Efficiency", 82, C.green],
              ["Depth Efficiency", 76, C.green],
              ["Bit Life Efficiency", 69, C.amber],
              ["Overall Efficiency", 76, C.amber],
            ]}
          />
        </Panel>
      </div>
      <div className="dp-bit-row dp-bit-row-bottom">
        <TrendPanel
          title="Depth Based Analysis"
          data={bitTrend}
          series={[
            ["rop", "ROP (m/hr)", C.cyan],
            ["mse", "MSE (MPa)", C.green],
          ]}
          height={130}
          legend
        />
        <ScatterPanel
          title="Parameter Correlation"
          data={data}
          xKey="wob"
          yKey="rop"
        />
        <Panel title="Bit Run Comparison">
          {demoMode ? <ResponsiveContainer width="100%" height={158}>
            <BarChart data={[{ run: "Current", rop: 24.8, fill: C.blue }, { run: "Offset 1", rop: 21.4, fill: C.green }, { run: "Offset 2", rop: 18.6, fill: C.green }, { run: "Offset 3", rop: 26.1, fill: C.green }]} margin={{ top: 18, right: 10, bottom: 2, left: -15 }}>
              <CartesianGrid stroke={T.grid} vertical={false} />
              <XAxis dataKey="run" tick={{ fill: T.axis, fontSize: 9 }} />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} />
              <Tooltip contentStyle={T.tooltip} />
              <Bar dataKey="rop" name="Average ROP (m/hr)" fill={C.green} />
            </BarChart>
          </ResponsiveContainer> : <div className="dp-empty">OFFSET DATA NOT AVAILABLE</div>}
        </Panel>
      </div>
      <Note>
        Bit type, wear, manufacturer, serial number and run history require
        configured sources.
      </Note>
    </div>
  );
}
function Dysfunction({ trend, demoMode }: { trend?: any; demoMode?: any }) {
  const data = timeData(trend);
  const diagnostics = data.map((row, index) => ({
    ...row,
    stickSlip: demoMode ? 0.14 + Math.sin(index / 8) * 0.04 : null,
    torqueOscillation: demoMode ? 12.5 + Math.sin(index / 11) * 3 : null,
    vibration: demoMode ? 0.28 + Math.sin(index / 9) * 0.06 : null,
    pressureSurge: demoMode ? 0.18 + Math.sin(index / 13) * 0.04 : null,
    spectrum: demoMode ? Math.max(0.02, Math.sin(index / 5) * 0.04 + (index % 17 === 0 ? 0.35 : 0.06)) : null,
  }));
  const rows = [
    ["Stick-Slip Index", "0.32", "> 0.60", "● Normal"],
    ["Torque Oscillation", "12.5 %", "> 30 %", "● Normal"],
    ["Vibration Level", "0.28 g", "> 1.00 g", "● Normal"],
    ["Pressure Surge Index", "0.18", "> 0.50", "● Normal"],
    ["Flow Instability", "0.42", "> 0.60", "● Watch"],
    ["Bit Bounce Index", "0.25", "> 0.50", "● Normal"],
    ["Reaming Index", "0.15", "> 0.40", "● Normal"],
    ["Dysfunction Risk", "Low", "--", "● Normal"],
  ].map((row) => demoMode ? row : [row[0], "INSUFFICIENT DATA", "CONFIGURATION REQUIRED", "NO DATA"]);
  return (
    <div className="dp-screen dp-dysfunction-screen">
      <MiniKpis
        items={[
          ["Stick-Slip Index", demoMode ? "0.32" : null, "", C.red],
          ["Torque Oscillation", demoMode ? "12.5" : null, "%", C.purple],
          ["Vibration Level", demoMode ? "0.28" : null, "g", COLORS.orange],
          ["Pressure Surge Index", demoMode ? "0.18" : null, "", C.cyan],
          ["Flow Instability", demoMode ? "0.42" : null, "", C.amber],
          ["Dysfunction Risk", demoMode ? "Low" : null, "", C.green],
        ]}
      />
      <div className="dp-dysfunction-top">
        <TrendPanel
          title="1. Dysfunction Indicators (Selected Range)"
          data={diagnostics}
          series={[
            ["stickSlip", "Stick-Slip Index", C.red],
            ["torqueOscillation", "Torque Oscillation (%)", C.amber],
            ["vibration", "Vibration (g)", C.blue],
            ["pressureSurge", "Pressure Surge Index", C.green],
          ]}
          height={190}
          legend
        />
        <Panel title="2. Real-time Dysfunction Status">
          <DataTable
            columns={["Parameter", "Current", "Threshold", "Status"]}
            rows={rows}
          />
        </Panel>
      </div>
      <div className="dp-dysfunction-middle">
        <ScatterPanel
          title="3. Torque vs RPM (Stick-Slip Analysis)"
          data={data}
          xKey="rpm"
          yKey="torque"
        />
        <ScatterPanel
          title="4. WOB vs ROP (Dysfunction Zones)"
          data={data}
          xKey="wob"
          yKey="rop"
        />
        <Panel title="5. Vibration Spectrum (Current)">
          {demoMode ? <ResponsiveContainer width="100%" height={170}>
            <LineChart data={diagnostics} margin={{ top: 12, right: 10, left: 2, bottom: 0 }}>
              <CartesianGrid stroke={T.grid} />
              <XAxis dataKey="time" tick={{ fill: T.axis, fontSize: 9 }} minTickGap={30} />
              <YAxis tick={{ fill: T.axis, fontSize: 9 }} width={34} />
              <Tooltip contentStyle={T.tooltip} />
              <Line dataKey="spectrum" name="Amplitude (g)" stroke={C.cyan} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer> : <div className="dp-empty">VIBRATION DATA NOT AVAILABLE</div>}
        </Panel>
      </div>
      <div className="dp-dysfunction-bottom">
        <Panel title="6. Recent Dysfunction Events">
          <DataTable
            columns={[
              "Date/Time",
              "Depth",
              "Event",
              "Severity",
              "Duration",
              "Remarks",
            ]}
            rows={demoMode ? [["22-12-2024 15:42", "3,412", "Torque Spike", "Medium", "4 min", "Slight stick-slip"], ["22-12-2024 14:18", "3,285", "Flow Instability", "Low", "6 min", "Pump fluctuation"], ["22-12-2024 12:30", "3,120", "Bit Bounce", "Medium", "3 min", "WOB variation"], ["22-12-2024 11:30", "2,980", "Stick-Slip", "High", "8 min", "High torque oscillation"]] : []}
          />
        </Panel>
        <Panel title="7. Recommendations">
          <div className="dp-recommendations">
            <p>✓ Maintain operating parameters within validated limits.</p>
            <p>✓ Monitor torque trend for stick-slip.</p>
            <p>⚠ Check flow-rate stability and pump condition.</p>
            <p>
              ⓘ Continue monitoring until a validated dysfunction model is
              configured.
            </p>
          </div>
        </Panel>
      </div>
      <Note>
        Downhole vibration and dysfunction indicators are not generated from
        RPM. Suitable validated sensor data is required.
      </Note>
    </div>
  );
}
export default function DrillingPerformance() {
  const [tab, setTab] = useState("Overview");
  const { values, trend, live, lastSourceData, demoMode, gto, rigConfig } = useAnalyticsData();
  return (
    <AnalyticsLayout
      title="Drilling Performance"
      subtitle="Optimize drilling performance. Maximize ROP. Minimize cost."
      live={live}
      lastSourceData={lastSourceData}
      gto={gto}
    >
      <AnalyticsTabs
        items={[
          "Overview",
          "Optimization",
          "Bit Performance",
          "Drilling Dysfunction",
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "Overview" && (
        <Overview values={values} trend={trend} demoMode={demoMode} gto={gto} rigConfig={rigConfig} />
      )}{" "}
      {tab === "Optimization" && (
        <Optimization values={values} trend={trend} demoMode={demoMode} gto={gto} rigConfig={rigConfig} />
      )}{" "}
      {tab === "Bit Performance" && (
        <BitPerformance values={values} trend={trend} demoMode={demoMode} />
      )}{" "}
      {tab === "Drilling Dysfunction" && <Dysfunction trend={trend} demoMode={demoMode} />}
    </AnalyticsLayout>
  );
}
