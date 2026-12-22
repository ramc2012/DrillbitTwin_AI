import React, { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileText,
  Filter,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import axios from "../../api";
import { downloadCsv, downloadXlsx } from "../Common/dataExport";
import { AnalyticsLayout, Panel } from "./AnalyticsLayout";
import {
  AnalyticsTabs,
  Bars,
  ColumnChart,
  DataTable,
  Metrics,
  Note,
  Trend,
  show,
} from "./AnalyticsWidgets";
import { FIELDS, normalizeHistory } from "./analyticsData";
import { withHistoryGaps } from "../../telemetry";
import useAnalyticsData, { adaptTelemetry, rangeBounds } from "./useAnalyticsData";

const PRESETS = [
  [
    "Daily Drilling Report",
    "Depth, ROP, WOB",
    ["wellDepth", "bitDepth", "rop", "wob", "torque", "spp"],
  ],
  ["Shift Report", "Shift parameters", ["hookLoad", "rop", "rpm", "flowIn"]],
  [
    "Wellbore Report",
    "Balance & circulation",
    ["gainLoss", "tankVolume", "returnFlow", "flowIn"],
  ],
  [
    "Equipment Report",
    "Top drive & hoist",
    ["rpm", "torque", "hookLoad", "blockPosition"],
  ],
  ["Energy Report", "Engine power & fuel inputs", ["fuelRate", "engineLoad"]],
  [
    "Connection Report",
    "Connection parameters",
    ["hookLoad", "blockPosition", "torque", "rpm"],
  ],
  [
    "Trip Report",
    "Travel & load parameters",
    ["blockPosition", "blockSpeed", "hookLoad"],
  ],
];
const localDate = (date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
const initialRange = () => ({
  start: localDate(new Date(Date.now() - 86400000)),
  stop: localDate(new Date()),
});

export default function AnalyticsReports() {
  const { live, trend, demoMode, gto, historyRange, historyStatus } = useAnalyticsData();
  const [tab, setTab] = useState("Predefined Reports");
  const [range, setRange] = useState(initialRange);
  const [applied, setApplied] = useState(null);
  const [selected, setSelected] = useState([
    "hookLoad",
    "blockPosition",
    "rop",
  ]);
  const [search, setSearch] = useState("");
  const [format, setFormat]: any = useState<any>("csv");
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState(0);
  const [history, setHistory] = useState([]);
  const [preview, setPreview]: any = useState<any>(null);
  useEffect(() => {
    const bounds = rangeBounds(historyRange);
    setRange({ start: localDate(new Date(bounds.start)), stop: localDate(new Date(bounds.stop)) });
    setApplied(null);
    setRows([]);
    setLoaded(false);
    setPage(0);
  }, [historyRange]);
  const parameters = (keys) =>
    keys.map((key) => ({
      key: FIELDS[key][0],
      label: FIELDS[key][1],
      unit: FIELDS[key][2],
      precision: 2,
    }));
  const query = (keys) => {
    const start = new Date(range.start).getTime(),
      stop = new Date(range.stop).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start)
      throw new Error("Choose an end time after the start time.");
    if (!keys.length) throw new Error("Select at least one parameter.");
    return new URLSearchParams({
      start: new Date(start).toISOString(),
      stop: new Date(stop).toISOString(),
    });
  };
  const fetchRows = async (keys) => {
    if (demoMode) return trend;
    const params = query(keys);
    params.set("metrics", keys.map((key) => FIELDS[key][0]).join(","));
    const { data } = await axios.get("/rig/history-range?" + params, {
      timeout: 30000,
    });
    if (!Array.isArray(data)) throw new Error("Unexpected history response.");
    return data.map(adaptTelemetry);
  };
  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await fetchRows(selected);
      setRows(result);
      setApplied({ ...range, keys: [...selected] });
      setLoaded(true);
      setPage(0);
    } catch (e) {
      setError(
        e.response?.data?.error || e.message || "Unable to load history.",
      );
    } finally {
      setBusy(false);
    }
  };
  const exportRows = (raw, keys, name) => {
    const normalized = normalizeHistory(raw);
    // The existing export helpers accept normalized numeric cells; absent cells stay undefined.
    const output = normalized.map((row) => ({
      timestamp: row.timestamp,
      ...Object.fromEntries(
        keys.map((k) => [FIELDS[k][0], row[k] ?? undefined]),
      ),
    }));
    const filename = `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${Date.now()}.${format}`;
    (format === "csv" ? downloadCsv : downloadXlsx)(
      output,
      parameters(keys),
      filename,
    );
  };
  const generate = async (name, keys) => {
    setBusy(true);
    setError("");
    try {
      const raw = await fetchRows(keys);
      if (!raw.some((row) => keys.some((k) => row[FIELDS[k][0]] != null)))
        throw new Error("No readings are available in this date range.");
      exportRows(raw, keys, name);
      setHistory((previous) =>
        [
          {
            name,
            keys,
            format,
            raw,
            range: { ...range },
            timestamp: Date.now(),
          },
          ...previous,
        ].slice(0, 10),
      );
    } catch (e) {
      setError(
        e.response?.data?.error || e.message || "Report generation failed.",
      );
    } finally {
      setBusy(false);
    }
  };
  const chartRows = useMemo(() => normalizeHistory(rows), [rows]);
  const plottedRows = useMemo(() => applied ? withHistoryGaps(chartRows) : trend, [applied, chartRows, trend]);
  const visibleKeys = applied?.keys || selected;
  const tableRows = chartRows
    .slice(page * 8, page * 8 + 8)
    .map((row) => [
      new Date(row.timestamp).toLocaleString(),
      ...visibleKeys.map((k) => show(row[k], 2)),
    ]);
  const rawTable = (
    <Panel title="Data Explorer (Raw Data)">
      <DataTable
        columns={[
          "Timestamp",
          ...visibleKeys.map((k) => `${FIELDS[k][1]} (${FIELDS[k][2]})`),
        ]}
        rows={tableRows}
        empty={
          loaded
            ? "No historical data for this range"
            : "Select parameters and apply a date range"
        }
      />
      <div className="an-pagination">
        <button
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => setPage((p) => p - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(rows.length / 8))}
        </span>
        <button
          aria-label="Next page"
          disabled={(page + 1) * 8 >= rows.length}
          onClick={() => setPage((p) => p + 1)}
        >
          <ChevronRight size={17} />
        </button>
        <span>{rows.length} records</span>
      </div>
    </Panel>
  );
  return (
    <AnalyticsLayout
      title="8. Reports & Data Explorer"
      subtitle="Generate reports and explore historical data."
      live={live}
      gto={gto}
    >
      <AnalyticsTabs
        items={[
          "Predefined Reports",
          "Custom Reports",
          "Data Explorer",
          "Trend Analysis",
          "Parameter Correlation",
          "Data Statistics",
          "Raw Data Viewer",
        ]}
        value={tab}
        onChange={setTab}
        label="Reports and data explorer views"
      />
      <div className="an-toolbar">
        <label>
          From
          <input
            type="datetime-local"
            value={range.start}
            onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))}
          />
        </label>
        <label>
          To
          <input
            type="datetime-local"
            value={range.stop}
            onChange={(e) => setRange((r) => ({ ...r, stop: e.target.value }))}
          />
        </label>
        <button className="an-primary" disabled={busy} onClick={apply}>
          {busy ? "Loading..." : "Apply"}
        </button>
        {applied && (
          <small>
            Loaded {new Date(applied.start).toLocaleString()} to{" "}
            {new Date(applied.stop).toLocaleString()}
          </small>
        )}
      </div>
      {error && (
        <div className="an-error" role="alert">
          {error}
        </div>
      )}
      {tab === "Predefined Reports" && (
        <div className="an-report-cards">
          {PRESETS.map(([name, description, keys]: any) => (
            <article key={name}>
              <FileText size={31} />
              <h3>{name}</h3>
              <p>{description}</p>
              <button
                className="an-primary"
                disabled={busy}
                onClick={() => generate(name, keys)}
              >
                Generate
              </button>
            </article>
          ))}
        </div>
      )}
      {["Predefined Reports", "Data Explorer"].includes(tab) && (
        <div className="an-grid" role="tabpanel" aria-label={tab}>
          <div className="an-span7">
            <Trend
              title="Historical Trend"
              data={plottedRows}
              series={visibleKeys}
              height={260}
              message={historyStatus || "NO HISTORICAL DATA"}
            />
          </div>
          <div className="an-span3">
            <Panel title="Parameter Selection">
              <div className="an-search">
                <Search size={16} />
                <input
                  aria-label="Search parameter"
                  placeholder="Search parameter..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="an-parameters">
                {Object.entries(FIELDS)
                  .filter(([, f]: any) =>
                    f[1].toLowerCase().includes(search.toLowerCase()),
                  )
                  .map(([key, field]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={selected.includes(key)}
                        onChange={() =>
                          setSelected((keys) =>
                            keys.includes(key)
                              ? keys.filter((k) => k !== key)
                              : [...keys, key],
                          )
                        }
                      />
                      {field[1]} ({field[2]})
                    </label>
                  ))}
              </div>
            </Panel>
          </div>
          <div className="an-span2">
            <Panel
              title={tab === "Custom Reports" ? "Custom Report" : "Data Export"}
            >
              <div className="an-export">
                <label>
                  Format
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                  >
                    <option value="csv">CSV</option>
                    <option value="xlsx">Excel (XLSX)</option>
                  </select>
                </label>
                <span>{selected.length} parameters</span>
                <span>Historian sample interval</span>
                <button
                  className="an-primary"
                  disabled={busy || !selected.length}
                  onClick={() => generate("Custom Analytics Report", selected)}
                >
                  <Download size={16} />
                  Export Data
                </button>
              </div>
            </Panel>
          </div>
          {tab === "Predefined Reports" && (
            <div className="an-span5">
              <Panel title="Report History (This Session)">
                <DataTable
                  columns={["Date", "Report", "Format", "Action"]}
                  rows={history.map((record) => [
                    new Date(record.timestamp).toLocaleTimeString(),
                    record.name,
                    record.format.toUpperCase(),
                    <button
                      key={record.timestamp}
                      onClick={() => setPreview(record)}
                    >
                      View
                    </button>,
                  ])}
                  empty="No reports generated in this session"
                />
              </Panel>
            </div>
          )}
          <div className={tab === "Data Explorer" ? "an-span12" : "an-span7"}>
            {rawTable}
          </div>
        </div>
      )}
      {tab === "Custom Reports" && (
        <div className="an-grid re-custom" role="tabpanel" aria-label={tab}>
          <div className="an-span4">
            <Panel title="Report Builder">
              <div className="an-export">
                <label>
                  Report Type
                  <select>
                    <option>Operational Summary</option>
                    <option>Drilling Performance</option>
                    <option>Wellbore Risk</option>
                  </select>
                </label>
                <label>
                  Shift
                  <select>
                    <option>All Shifts</option>
                    <option>Day Shift</option>
                    <option>Night Shift</option>
                  </select>
                </label>
                <label>
                  Section
                  <select>
                    <option>All Sections</option>
                  </select>
                </label>
                <span>
                  <input type="checkbox" defaultChecked /> Charts{" "}
                  <input type="checkbox" defaultChecked /> Tables{" "}
                  <input type="checkbox" defaultChecked /> Summary
                </span>
              </div>
            </Panel>
          </div>
          <div className="an-span3">
            <Panel title="Selected Parameters">
              <div className="an-search">
                <Search size={16} />
                <input
                  aria-label="Search selected parameters"
                  placeholder="Search parameters..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="an-parameters">
                {Object.entries(FIELDS)
                  .filter(([, f]: any) =>
                    f[1].toLowerCase().includes(search.toLowerCase()),
                  )
                  .map(([key, field]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={selected.includes(key)}
                        onChange={() =>
                          setSelected((keys) =>
                            keys.includes(key)
                              ? keys.filter((k) => k !== key)
                              : [...keys, key],
                          )
                        }
                      />
                      {field[1]} ({field[2]})
                    </label>
                  ))}
              </div>
            </Panel>
          </div>
          <div className="an-span3">
            <Panel title="Filters & Grouping">
              <div className="an-export">
                <label>
                  By Shift
                  <select>
                    <option>All Shifts</option>
                  </select>
                </label>
                <label>
                  By Section
                  <select>
                    <option>All Sections</option>
                  </select>
                </label>
                <label>
                  By Equipment
                  <select>
                    <option>All Equipment</option>
                  </select>
                </label>
                <label>
                  Group By
                  <select>
                    <option>Hour</option>
                    <option>Day</option>
                    <option>Section</option>
                  </select>
                </label>
                <span>
                  <input type="checkbox" defaultChecked /> Include Summary
                  Statistics
                </span>
              </div>
            </Panel>
          </div>
          <div className="an-span2">
            <Panel title="Report Preview Summary">
              <DataTable
                columns={["Field", "Value"]}
                rows={[
                  ["Report Title", "Custom Operational Report"],
                  ["Well Name", "CONFIGURATION REQUIRED"],
                  ["Rig", "CONFIGURATION REQUIRED"],
                  [
                    "Period",
                    applied ? "Selected range" : "Select and apply a range",
                  ],
                  ["Parameter Count", selected.length],
                  ["Estimated Pages", "--"],
                ]}
              />
            </Panel>
          </div>
          <div className="an-span5">
            <Trend
              title="Preview Trend"
              data={plottedRows}
              series={visibleKeys.slice(0, 4)}
              height={220}
              message={historyStatus || "NO HISTORICAL DATA"}
            />
          </div>
          <div className="an-span5">{rawTable}</div>
          <div className="an-span2">
            <Panel title="Generate & Export">
              <div className="an-export">
                <label>
                  Export Format
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                  >
                    <option value="csv">CSV</option>
                    <option value="xlsx">Excel</option>
                    <option value="pdf">PDF (not configured)</option>
                  </select>
                </label>
                <button
                  className="an-primary"
                  disabled={busy || format === "pdf"}
                  onClick={() => generate("Custom Analytics Report", selected)}
                >
                  <Download size={16} />
                  Generate Report
                </button>
                <Note>
                  {format === "pdf"
                    ? "REPORT EXPORT SERVICE CONFIGURATION REQUIRED"
                    : "Reports are generated only when you click Generate."}
                </Note>
              </div>
            </Panel>
          </div>
          <div className="an-span12">
            <Panel title="Saved Templates">
              <div className="re-templates">
                {[
                  ["Daily Custom Summary", "Daily operational overview"],
                  ["Trip Analysis", "Trip in/out performance"],
                  ["Wellbore Risk Summary", "Balance and risk indicators"],
                  ["Equipment Runtime", "Equipment and runtime"],
                  ["Shift Efficiency", "Shift performance metrics"],
                ].map(([name, description]) => (
                  <article key={name}>
                    <FileText size={22} />
                    <strong>{name}</strong>
                    <span>{description}</span>
                    <small>Template storage configuration required</small>
                    <button disabled>Load</button>
                  </article>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
      {tab === "Trend Analysis" && (
        <div className="an-grid re-analysis" role="tabpanel" aria-label={tab}>
          <div className="an-span12">
            <Metrics
              columns={6}
              items={
                demoMode
                  ? [
                      {
                        label: "Selected Parameter",
                        value: "Hookload",
                        unit: "",
                      },
                      { label: "Current Value", value: "--", unit: "" },
                      { label: "Average Value", value: "--", unit: "" },
                      { label: "Minimum Value", value: "--", unit: "" },
                      { label: "Maximum Value", value: "--", unit: "" },
                      { label: "Trend Direction", value: "--", unit: "" },
                    ]
                  : [
                      {
                        label: "Selected Parameter",
                        value: "Hookload",
                        unit: "",
                      },
                      {
                        label: "Historical Data",
                        value: "SELECT RANGE",
                        unit: "",
                      },
                    ]
              }
            />
          </div>
          <div className="an-span7">
            <Trend
              title="Parameter Trend"
              data={plottedRows}
              series={visibleKeys.slice(0, 1)}
              height={290}
              message={historyStatus || "NO HISTORICAL DATA"}
            />
          </div>
          <div className="an-span5">
            <Trend
              title="Multi-Parameter Overlay"
              data={plottedRows}
              series={visibleKeys.slice(0, 6)}
              height={290}
              message={historyStatus || "NO HISTORICAL DATA"}
            />
          </div>
          <div className="an-span7">
            <Trend
              title="Min / Max / Average Trend"
              data={[]}
              series={[]}
              height={180}
              message="AGGREGATED TREND SERVICE CONFIGURATION REQUIRED"
            />
          </div>
          <div className="an-span5">
            <Panel title="Event Overlay">
              <Note>
                ALARM, CONNECTION, TRIP AND NPT EVENT SERVICES ARE NOT
                CONFIGURED
              </Note>
            </Panel>
          </div>
          <div className="an-span7">
            <Panel title="Trend Summary">
              <DataTable
                columns={[
                  "Parameter",
                  "Current",
                  "Average",
                  "Min",
                  "Max",
                  "Std Dev",
                  "Status",
                ]}
                rows={visibleKeys.map((key) => [
                  FIELDS[key][1],
                  "--",
                  "--",
                  "--",
                  "--",
                  "--",
                  loaded ? "INSUFFICIENT DATA" : "SELECT RANGE",
                ])}
              />
            </Panel>
          </div>
          <div className="an-span5">
            <Panel title="Insights">
              <Note>
                Insights require configured thresholds and event overlays. No
                automated recommendations are generated.
              </Note>
            </Panel>
          </div>
        </div>
      )}
      {tab === "Parameter Correlation" && (
        <div className="an-grid re-analysis" role="tabpanel" aria-label={tab}>
          <div className="an-span12">
            <Metrics
              columns={5}
              items={[
                { label: "Selected X Parameter", value: "WOB", unit: "" },
                { label: "Selected Y Parameter", value: "ROP", unit: "" },
                {
                  label: "Correlation Strength",
                  value: "INSUFFICIENT DATA",
                  unit: "",
                },
                {
                  label: "Sample Count",
                  value: loaded ? rows.length : "--",
                  unit: "",
                },
                {
                  label: "Data Confidence",
                  value: "CONFIGURATION REQUIRED",
                  unit: "",
                },
              ]}
            />
          </div>
          <div className="an-span7">
            <Panel title="Scatter Plot">
              <div className="re-scatter">
                <Note>
                  {loaded && rows.length >= 30
                    ? "SCATTER VISUALIZATION REQUIRES A COMMISSIONED CORRELATION SERVICE"
                    : "INSUFFICIENT DATA - select a range with at least 30 samples."}
                </Note>
              </div>
            </Panel>
          </div>
          <div className="an-span5">
            <Panel title="Correlation Matrix">
              <DataTable
                columns={[
                  "",
                  "WOB",
                  "RPM",
                  "Torque",
                  "SPP",
                  "Flow",
                  "ROP",
                  "Hookload",
                ]}
                rows={[]}
              />
              <Note>CORRELATION SERVICE CONFIGURATION REQUIRED</Note>
            </Panel>
          </div>
          <div className="an-span7">
            <Trend
              title="Parameter Relationship Trend"
              data={plottedRows}
              series={visibleKeys.slice(0, 2)}
              height={200}
              message="SELECT TWO PARAMETERS AND APPLY"
            />
          </div>
          <div className="an-span5">
            <Panel title="Best Operating Window">
              <Note>
                INSUFFICIENT DATA - no operating-window recommendations are
                produced without a validated sample set.
              </Note>
            </Panel>
          </div>
          <div className="an-span7">
            <Panel title="Correlation Summary">
              <DataTable
                columns={[
                  "Parameter Pair",
                  "Correlation",
                  "Sample Count",
                  "Confidence",
                  "Remarks",
                ]}
                rows={[]}
              />
              <Note>INSUFFICIENT DATA</Note>
            </Panel>
          </div>
          <div className="an-span5">
            <Panel title="Insights">
              <Note>
                Formation context and validated correlation thresholds are
                required.
              </Note>
            </Panel>
          </div>
        </div>
      )}
      {tab === "Data Statistics" && (
        <div className="an-grid re-analysis" role="tabpanel" aria-label={tab}>
          <div className="an-span12">
            <Metrics
              columns={5}
              items={[
                {
                  label: "Total Samples",
                  value: loaded ? rows.length : "--",
                  unit: "",
                },
                { label: "Valid Samples", value: "--", unit: "" },
                { label: "Missing Samples", value: "--", unit: "" },
                { label: "Outliers", value: "--", unit: "" },
                {
                  label: "Data Confidence",
                  value: "CONFIGURATION REQUIRED",
                  unit: "",
                },
              ]}
            />
          </div>
          <div className="an-span7">
            <Panel title="Parameter Statistics Table">
              <DataTable
                columns={[
                  "Parameter",
                  "Count",
                  "Valid %",
                  "Min",
                  "Max",
                  "Average",
                  "Median",
                  "Std Dev",
                  "Unit",
                ]}
                rows={visibleKeys.map((key) => [
                  FIELDS[key][1],
                  loaded ? rows.length : "--",
                  "--",
                  "--",
                  "--",
                  "--",
                  "--",
                  "--",
                  FIELDS[key][2],
                ])}
              />
              <Note>STATISTICS SERVICE CONFIGURATION REQUIRED</Note>
            </Panel>
          </div>
          <div className="an-span5">
            <ColumnChart title="Distribution Chart" data={[]} unit="count" />
          </div>
          <div className="an-span4">
            <Panel title="Box Plot / Range View">
              <Note>RANGE ANALYSIS CONFIGURATION REQUIRED</Note>
            </Panel>
          </div>
          <div className="an-span4">
            <ColumnChart title="Missing Data Analysis" data={[]} unit="%" />
          </div>
          <div className="an-span4">
            <Panel title="Data Quality Summary">
              <Note>DATA QUALITY CLASSIFICATION CONFIGURATION REQUIRED</Note>
            </Panel>
          </div>
          <div className="an-span12">
            <Panel title="Out of Range Analysis">
              <DataTable
                columns={[
                  "Parameter",
                  "Out of Range Count",
                  "Max Deviation",
                  "Last Occurrence",
                  "Status",
                ]}
                rows={[]}
              />
              <Note>CONFIGURED LIMITS REQUIRED</Note>
            </Panel>
          </div>
        </div>
      )}
      {tab === "Raw Data Viewer" && (
        <div className="an-grid re-analysis" role="tabpanel" aria-label={tab}>
          <div className="an-span12">
            <Metrics
              columns={5}
              items={[
                {
                  label: "Raw Records",
                  value: loaded ? rows.length : "--",
                  unit: "",
                },
                { label: "Data Source", value: "InfluxDB", unit: "" },
                { label: "Query Duration", value: "--", unit: "ms" },
                {
                  label: "Last Record Time",
                  value: loaded ? "AVAILABLE" : "--",
                  unit: "",
                },
                { label: "Data Latency", value: "--", unit: "ms" },
              ]}
            />
          </div>
          <div className="an-span8">{rawTable}</div>
          <div className="an-span4">
            <Panel title="Tag Browser">
              <div className="an-parameters">
                {[
                  "PLC / S7",
                  "WITSML",
                  "OPC UA",
                  "Sensor Network",
                  "Edge Server",
                  "Database",
                ].map((item) => (
                  <label key={item}>
                    <input type="checkbox" disabled />
                    {item} <small>TAG MAPPING REQUIRED</small>
                  </label>
                ))}
              </div>
            </Panel>
          </div>
          <div className="an-span5">
            <Panel title="Query Inspector">
              <DataTable
                columns={["Query", "Value"]}
                rows={[
                  ["Selected source", "InfluxDB / modbus"],
                  ["Selected tags", visibleKeys.length],
                  ["From time", range.start],
                  ["To time", range.stop],
                  ["Aggregation", "Raw"],
                  ["Row count", loaded ? rows.length : "--"],
                  ["Query time", "--"],
                ]}
              />
            </Panel>
          </div>
          <div className="an-span4">
            <Trend
              title="Raw Trend Preview"
              data={plottedRows}
              series={visibleKeys.slice(0, 1)}
              height={160}
              message="SELECT RANGE AND APPLY"
            />
          </div>
          <div className="an-span3">
            <Panel title="Export Raw Data">
              <div className="an-export">
                <label>
                  Format
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                  >
                    <option value="csv">CSV</option>
                    <option value="xlsx">Excel</option>
                    <option value="json">JSON (not configured)</option>
                  </select>
                </label>
                <button
                  className="an-primary"
                  disabled={busy || !loaded || format === "json"}
                  onClick={() => generate("Raw Data Export", visibleKeys)}
                >
                  <Download size={16} />
                  Export visible
                </button>
                <Note>
                  {format === "json"
                    ? "EXPORT SERVICE NOT CONFIGURED"
                    : "Export is limited to the queried range."}
                </Note>
              </div>
            </Panel>
          </div>
        </div>
      )}
      {preview && (
        <div className="an-modal-backdrop" onClick={() => setPreview(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-label={preview.name}
            className="an-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPreview(null);
            }}
          >
            <header>
              <h2>{preview.name}</h2>
              <button
                autoFocus
                aria-label="Close report"
                onClick={() => setPreview(null)}
              >
                <X size={20} />
              </button>
            </header>
            <Note>
              {preview.raw.length} records | {preview.range.start} to{" "}
              {preview.range.stop}
            </Note>
            <DataTable
              columns={["Timestamp", ...preview.keys.map((k) => FIELDS[k][1])]}
              rows={normalizeHistory(preview.raw)
                .slice(0, 20)
                .map((row) => [
                  new Date(row.timestamp).toLocaleString(),
                  ...preview.keys.map((k) => show(row[k])),
                ])}
            />
            <button
              className="an-primary"
              onClick={() =>
                exportRows(preview.raw, preview.keys, preview.name)
              }
            >
              <Download size={16} />
              Download {format.toUpperCase()}
            </button>
          </section>
        </div>
      )}
    </AnalyticsLayout>
  );
}
