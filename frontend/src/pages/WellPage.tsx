import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useLocation } from "react-router-dom";
// The Reports dashboard also shows the analytics Reports section, which used to
// live as a tab inside Rig Analytics. Loaded lazily so Settings > Well is unaffected.
const AnalyticsReportsSection = React.lazy(() =>
  import("../components/Analytics/rig/pages").then(m => ({ default: m.ReportsPage })));
import {
  Box,
  Typography,
  Paper,
  Grid,
  Button,
  TextField,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Snackbar,
  Alert,
  Chip,
  MenuItem,
  FormControl,
  InputLabel,
  Select,
  Tooltip,
  Divider,
  Tabs,
  Tab,
} from "@mui/material";
import { useTheme, alpha } from "@mui/material/styles";
import {
  MapPin,
  Plus,
  Play,
  CheckCircle,
  Edit2,
  Target,
  Clock,
  Ruler,
  Layers,
  Activity,
  Database,
  FileText,
} from "lucide-react";
import api from "../api";
import { getStoredRole } from "../auth";
import WellDataArchive from "./WellDataArchive";
import WellReport from "./WellReport";
import WellGTOCreateForm from "../components/WellGTOCreateForm";

const POLL_MS = 5000;

const STATUS_COLOR = {
  planned: "#94a3b8",
  active: "#22c55e",
  complete: "#3b82f6",
};
const STATUS_LABEL = {
  planned: "Planned",
  active: "Active",
  complete: "Complete",
};

function statusColor(s) {
  return STATUS_COLOR[s] || "#64748b";
}

function StatusChip({ status }: { status?: any }) {
  const c = statusColor(status);
  return (
    <Chip
      label={STATUS_LABEL[status] || status || "--"}
      size="small"
      sx={{
        bgcolor: alpha(c, 0.18),
        color: c,
        fontWeight: "bold",
        height: 22,
        border: `1px solid ${c}`,
      }}
    />
  );
}

function formatTimestamp(ts) {
  if (!ts) return "--";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "--";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function secondsSince(ts) {
  if (!ts) return 0;
  const start = new Date(ts).getTime();
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.floor((Date.now() - start) / 1000));
}

function formatDuration(sec) {
  const total = Number(sec);
  if (!Number.isFinite(total)) return "--";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function secToHours(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n)) return "--";
  return (n / 3600).toFixed(1);
}

const EMPTY_FORM = {
  name: "",
  uwi: "",
  field: "",
  operator: "",
  rig: "",
  location: "",
  country: "",
  serviceType: "",
  jobNo: "",
  objective: "",
  companyMan: "",
  toolpusher: "",
  plannedTdM: "",
  spudDate: "",
};
const EMPTY_GTO = {
  gto_number: "",
  gto_version: "Rev-0",
  is_active: true,
  sections: [
    {
      section_name: "",
      depth_from: 0,
      depth_to: "",
      hole_size: "",
      bit_size: "",
      casing_size: "",
      casing_shoe_depth: "",
    },
  ],
  formations_pressure: [
    {
      formation_name: "",
      formation_top_depth: 0,
      formation_bottom_depth: "",
      lithology: "",
      mud_weight: "",
      pore_pressure: "",
      fracture_gradient: "",
      ecd_limit: "",
      safe_mud_window: "",
    },
  ],
  target_parameters: [
    {
      depth_from: 0,
      depth_to: "",
      target_wob_min: "",
      target_wob_max: "",
      target_rpm_min: "",
      target_rpm_max: "",
      target_flow_min: "",
      target_flow_max: "",
      target_spp_min: "",
      target_spp_max: "",
      target_rop: "",
      torque_limit: "",
      max_trip_speed: "",
      expected_trouble_zone: "",
    },
  ],
};

export default function WellPage() {
  const theme = useTheme();
  const role = getStoredRole();
  const canWrite = role === "admin" || role === "operator";

  const [wells, setWells] = useState([]);
  const [activeWell, setActiveWell] = useState(null);
  const [summary, setSummary] = useState(null);
  const [tab, setTab] = useState(0);
  // /reports gains a leading Reports tab; /well keeps its original two.
  const onReportsDashboard = useLocation().pathname === "/reports";
  const firstWellTab = onReportsDashboard ? 1 : 0;
  const [serviceTypes, setServiceTypes] = useState([]);
  const [notification, setNotification] = useState<any>({
    open: false,
    message: "",
    severity: "success",
  });
  const [nowTick, setNowTick] = useState(Date.now());
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [gto, setGto] = useState(EMPTY_GTO);
  const [addGto, setAddGto] = useState(false);
  const [activateNewGto, setActivateNewGto] = useState(false);
  const [completeTarget, setCompleteTarget] = useState(null);

  const paperSx = {
    bgcolor: "background.paper",
    border: `1px solid ${theme.palette.divider}`,
  };
  const headSx = {
    color: "text.secondary",
    fontWeight: "bold",
    borderColor: theme.palette.divider,
    whiteSpace: "nowrap",
  };
  const cellSx = {
    color: "text.primary",
    borderColor: alpha(theme.palette.divider, 0.6),
  };
  const fieldSx = {
    bgcolor: "background.default",
    input: { color: theme.palette.text.primary },
    textarea: { color: theme.palette.text.primary },
    label: { color: theme.palette.text.secondary },
    ".MuiOutlinedInput-notchedOutline": { borderColor: theme.palette.divider },
    ".MuiSvgIcon-root": { color: theme.palette.text.secondary },
    ".MuiSelect-select": { color: theme.palette.text.primary },
  };
  const modalPaperSx: any = {
    bgcolor: "#081626",
    color: "#f8fafc",
    backgroundImage: "none",
    borderRadius: "14px",
    width: "min(1480px, calc(100vw - 28px))",
    maxWidth: "none",
    maxHeight: "min(94vh, 860px)",
    overflow: "hidden",
    border: "1px solid rgba(56, 189, 248, 0.32)",
    boxShadow: "0 24px 80px rgba(2, 6, 23, 0.6)",
  };
  const modalFieldSx = {
    ...fieldSx,
    "& .MuiOutlinedInput-root": {
      bgcolor: "#0d1e31",
      color: "#f8fafc",
      borderRadius: "6px",
      minHeight: 52,
      "& fieldset": { borderColor: "rgba(148, 163, 184, 0.18)" },
      "&:hover fieldset": { borderColor: "rgba(56, 189, 248, 0.4)" },
      "&.Mui-focused fieldset": { borderColor: "#38bdf8", borderWidth: "2px" },
    },
    "& .MuiInputBase-input": {
      color: "#f1f5f9",
      fontSize: 15,
      py: 1.2,
    },
    "& .MuiInputBase-input::placeholder": {
      color: "rgba(203, 213, 225, 0.78)",
      opacity: 1,
    },
    "& .MuiInputLabel-root": {
      color: "rgba(203, 213, 225, 0.72)",
    },
    "& .MuiSvgIcon-root": {
      color: "#f8fafc",
    },
    "& .MuiSelect-select": {
      color: "#f1f5f9",
      fontSize: 15,
      py: 1.2,
    },
  };
  const modalLabelSx = {
    color: "#38bdf8",
    fontSize: 13,
    fontWeight: 500,
    lineHeight: 1,
    mb: -0.2,
    ml: 1.2,
    position: "relative",
    zIndex: 1,
    display: "inline-flex",
    px: 0.5,
    bgcolor: "#081626",
  };

  const showNote = (message, severity = "success") =>
    setNotification({ open: true, message, severity });

  const refresh = useCallback(() => {
    api
      .get("/wells", { timeout: 4500 })
      .then((r) => setWells(Array.isArray(r.data) ? r.data : []))
      .catch((e) => console.error("wells load failed:", e));
    api
      .get("/wells/active", { timeout: 4500 })
      .then((r) => {
        const w = r.data || null;
        setActiveWell(w);
        window.dispatchEvent(
          new CustomEvent("active_well_changed", { detail: w }),
        );
        if (w?.id) {
          api
            .get(`/wells/${w.id}/summary`, {
              params: { light: 1 },
              timeout: 4500,
            })
            .then((s) => setSummary(s.data))
            .catch((e) => console.error("well summary load failed:", e));
        } else {
          setSummary(null);
        }
      })
      .catch((e) => console.error("active well load failed:", e));
  }, []);

  useEffect(() => {
    refresh();
    api
      .get("/wells/service-types", { timeout: 4500 })
      .then((r) => setServiceTypes(Array.isArray(r.data) ? r.data : []))
      .catch((e) => console.error("service-types load failed:", e));
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!activeWell?.startedAt) return undefined;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeWell?.startedAt]);

  const hasActive = Boolean(activeWell);

  const openCreate = () => {
    setEditId(null);
    setFormError("");
    setForm(EMPTY_FORM);
    setGto(EMPTY_GTO);
    setAddGto(false);
    setActivateNewGto(false);
    setFormOpen(true);
  };

  const openEdit = (well) => {
    setFormError("");
    setGto(EMPTY_GTO);
    setAddGto(false);
    setActivateNewGto(false);
    setEditId(well.id);
    setForm({
      name: well.name || "",
      uwi: well.uwi || "",
      field: well.field || "",
      operator: well.operator || "",
      rig: well.rig || "",
      location: well.location || "",
      country: well.country || "",
      serviceType: well.serviceType || "",
      jobNo: well.jobNo || "",
      objective: well.objective || "",
      companyMan: well.companyMan || "",
      toolpusher: well.toolpusher || "",
      plannedTdM: well.plannedTdM ?? "",
      spudDate: well.spudDate || "",
    });
    setFormOpen(true);
  };

  const setField = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submitForm = async () => {
    setFormError("");
    if (!form.name.trim()) {
      setFormError("Well name is required.");
      return;
    }
    const body = {
      name: form.name.trim(),
      uwi: form.uwi.trim(),
      field: form.field.trim(),
      operator: form.operator.trim(),
      rig: form.rig.trim(),
      location: form.location.trim(),
      country: form.country.trim(),
      serviceType: form.serviceType || undefined,
      jobNo: form.jobNo.trim(),
      objective: form.objective.trim(),
      companyMan: form.companyMan.trim(),
      toolpusher: form.toolpusher.trim(),
      plannedTdM: form.plannedTdM === "" ? undefined : Number(form.plannedTdM),
      spudDate: form.spudDate || undefined,
    };
    try {
      if (editId && !addGto) {
        await api.put(`/wells/${editId}`, body);
        showNote(`Well "${body.name}" updated`);
      } else if (!editId) {
        await api.post('/wells/', body);
        showNote(`Well "${body.name}" created`);
      } else {
        if (!body.rig || !Number.isFinite(body.plannedTdM) || body.plannedTdM <= 0) {
          setFormError("Enter a Rig ID and a planned TD greater than zero.");
          return;
        }
        const numberize = (row) =>
          Object.fromEntries(
            Object.entries(row).map(([key, value]) => [
              key,
              [
                "depth_from",
                "depth_to",
                "hole_size",
                "bit_size",
                "casing_size",
                "casing_shoe_depth",
                "formation_top_depth",
                "formation_bottom_depth",
                "mud_weight",
                "pore_pressure",
                "fracture_gradient",
                "ecd_limit",
                "target_wob_min",
                "target_wob_max",
                "target_rpm_min",
                "target_rpm_max",
                "target_flow_min",
                "target_flow_max",
                "target_spp_min",
                "target_spp_max",
                "target_rop",
                "torque_limit",
                "max_trip_speed",
              ].includes(key)
                ? (value === "" || value == null ? null : Number(value))
                : value,
            ]),
          );
        const hasEnteredData = (row, defaultField) => Object.entries(row).some(([key, value]) =>
          key !== defaultField && value != null && String(value).trim() !== ""
        ) || (row[defaultField] !== "" && row[defaultField] != null && Number(row[defaultField]) !== 0);
        const sections = gto.sections.filter(row => hasEnteredData(row, 'depth_from')).map(numberize);
        const formations = gto.formations_pressure.filter(row => hasEnteredData(row, 'formation_top_depth')).map(numberize);
        const targets = gto.target_parameters.filter(row => hasEnteredData(row, 'depth_from')).map(numberize);
        if (sections.some((row: any) => !row.section_name?.trim() || [row.depth_from, row.depth_to, row.hole_size, row.bit_size].some(value => value == null || !Number.isFinite(value)))) {
          setFormError('For each entered section, provide its name, depth from/to, hole size and bit size.');
          return;
        }
        if (formations.some((row: any) => !row.formation_name?.trim() || [row.formation_top_depth, row.formation_bottom_depth, row.mud_weight].some(value => value == null || !Number.isFinite(value)))) {
          setFormError('For each entered formation, provide its name, top and bottom depths, and mud weight.');
          return;
        }
        if (targets.some(row => [row.depth_from, row.depth_to].some(value => value == null || !Number.isFinite(value)))) {
          setFormError('For each entered target, provide depth from and depth to.');
          return;
        }
        if (!sections.length) {
          setFormError('Add at least one complete section to save a GTO.');
          return;
        }
        await api.post(`/wells/${editId}/gto`, {
          well: body,
          gto: {
            gto_number: gto.gto_number,
            gto_version: gto.gto_version,
            is_active: activateNewGto,
          },
          sections,
          formations_pressure: formations,
          target_parameters: targets,
        });
        showNote(`GTO ${activateNewGto ? 'activated' : 'draft saved'} for "${body.name}".`);
      }
      setFormOpen(false);
      refresh();
    } catch (err) {
      console.error("save well failed:", err);
      const detail = err.response?.data?.detail || err.response?.data?.error;
      const message = Array.isArray(detail)
        ? detail.map(item => `${(item.loc || []).filter(part => part !== 'body').join('.')}: ${item.msg || 'Invalid value'}`).join('; ')
        : typeof detail === 'string' ? detail : err.response?.status === 401
          ? 'Your session has expired. Sign in again.'
          : err.response?.status === 403 ? 'Operator or administrator access is required.'
            : !err.response ? 'Cannot reach the server. Check the connection and try again.'
              : `Failed to save well (HTTP ${err.response.status}).`;
      setFormError(message);
    }
  };

  const startWell = async (well) => {
    try {
      await api.post(`/wells/${well.id}/start`);
      window.dispatchEvent(
        new CustomEvent("active_well_changed", {
          detail: {
            ...well,
            status: "active",
            startedAt: new Date().toISOString(),
          },
        }),
      );
      showNote(`Well "${well.name}" started`);
      refresh();
    } catch (err) {
      console.error("start well failed:", err);
      showNote(err.response?.data?.error || "Failed to start well", "error");
    }
  };

  const completeWell = async () => {
    const well = completeTarget;
    if (!well) return;
    try {
      await api.post(`/wells/${well.id}/complete`);
      showNote(`Well "${well.name}" completed`);
      setCompleteTarget(null);
      refresh();
    } catch (err) {
      console.error("complete well failed:", err);
      showNote(err.response?.data?.error || "Failed to complete well", "error");
      setCompleteTarget(null);
    }
  };

  const liveElapsed = useMemo(() => {
    if (!activeWell?.startedAt) return null;
    void nowTick;
    return formatDuration(secondsSince(activeWell.startedAt));
  }, [activeWell?.startedAt, nowTick]);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 2,
          flexWrap: "wrap",
        }}
      >
        <Box>
          <Typography
            variant="h6"
            sx={{
              fontWeight: "bold",
              color: "primary.main",
              display: "flex",
              alignItems: "center",
              gap: 1,
            }}
          >
            {onReportsDashboard ? <><FileText size={22} /> Reports</> : <><MapPin size={22} /> Well Management</>}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
            {onReportsDashboard ? "Drilling and well reports first; the wells they are drawn from are listed below."
              : "Plan, start and complete wells — telemetry, reports and WITSML are scoped to the active well."}
          </Typography>
        </Box>
        {canWrite && (
          <Button
            variant="contained"
            startIcon={<Plus size={18} />}
            onClick={openCreate}
            sx={{
              bgcolor: "primary.main",
              color: theme.palette.primary.contrastText,
              textTransform: "none",
              fontWeight: "bold",
            }}
          >
            New Well
          </Button>
        )}
      </Box>

      <Paper sx={{ ...paperSx, p: 0, overflow: "hidden", order: onReportsDashboard ? 3 : 0 }}>
        {hasActive ? (
          <Box>
            <Box
              sx={{ p: 2.5, borderLeft: `4px solid ${STATUS_COLOR.active}` }}
            >
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 2,
                  flexWrap: "wrap",
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1.5,
                      flexWrap: "wrap",
                    }}
                  >
                    <Typography
                      variant="h5"
                      sx={{
                        fontWeight: "bold",
                        color: "text.primary",
                        lineHeight: 1.2,
                      }}
                    >
                      {activeWell.name}
                    </Typography>
                    <StatusChip status="active" />
                    {activeWell.serviceType && (
                      <Chip
                        label={activeWell.serviceType}
                        size="small"
                        sx={{
                          bgcolor: alpha(theme.palette.primary.main, 0.18),
                          color: "primary.main",
                          fontWeight: "bold",
                          height: 22,
                        }}
                      />
                    )}
                  </Box>
                  <Typography
                    variant="body2"
                    sx={{ color: "text.secondary", mt: 0.5 }}
                  >
                    {[
                      activeWell.jobNo && `Job/AFE ${activeWell.jobNo}`,
                      activeWell.operator,
                      activeWell.field,
                    ]
                      .filter(Boolean)
                      .join("  •  ") || "—"}
                  </Typography>
                </Box>
                {canWrite && (
                  <Button
                    variant="contained"
                    startIcon={<CheckCircle size={18} />}
                    onClick={() => setCompleteTarget(activeWell)}
                    sx={{
                      bgcolor: STATUS_COLOR.complete,
                      color: "#fff",
                      textTransform: "none",
                      fontWeight: "bold",
                      "&:hover": { bgcolor: "#2563eb" },
                    }}
                  >
                    Complete Well
                  </Button>
                )}
              </Box>

              <Grid container spacing={2} sx={{ mt: 1 }}>
                <Grid size={{ xs: 6, sm: 3 }} >
                  <Typography
                    variant="caption"
                    sx={{
                      color: "text.secondary",
                      display: "flex",
                      alignItems: "center",
                      gap: 0.5,
                    }}
                  >
                    <Clock size={13} /> Started
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ color: "text.primary", fontWeight: "bold" }}
                  >
                    {formatTimestamp(activeWell.startedAt)}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }} >
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary" }}
                  >
                    Elapsed
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{
                      color: STATUS_COLOR.active,
                      fontWeight: "bold",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {liveElapsed || "--"}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }} >
                  <Typography
                    variant="caption"
                    sx={{
                      color: "text.secondary",
                      display: "flex",
                      alignItems: "center",
                      gap: 0.5,
                    }}
                  >
                    <Ruler size={13} /> Planned TD
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ color: "text.primary", fontWeight: "bold" }}
                  >
                    {activeWell.plannedTdM != null &&
                    activeWell.plannedTdM !== ""
                      ? `${activeWell.plannedTdM} m`
                      : "--"}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }} >
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary" }}
                  >
                    Started By
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ color: "text.primary", fontWeight: "bold" }}
                  >
                    {activeWell.startedBy || "--"}
                  </Typography>
                </Grid>
                {activeWell.objective && (
                  <Grid size={{ xs: 12 }} >
                    <Typography
                      variant="caption"
                      sx={{ color: "text.secondary" }}
                    >
                      Objective
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.primary" }}>
                      {activeWell.objective}
                    </Typography>
                  </Grid>
                )}
              </Grid>
            </Box>

            <Divider sx={{ borderColor: theme.palette.divider }} />
            <Box
              sx={{
                px: 2.5,
                py: 2,
                bgcolor: alpha(theme.palette.primary.main, 0.04),
              }}
            >
              <Grid container spacing={2}>
                <SummaryStat
                  icon={<Clock size={16} />}
                  label="Duration"
                  value={
                    summary
                      ? `${secToHours(summary.durationHrs != null ? summary.durationHrs * 3600 : summary.productiveSec + summary.nptSec)} h`
                      : "--"
                  }
                  color={theme.palette.primary.main}
                />
                <SummaryStat
                  icon={<Layers size={16} />}
                  label="Joints"
                  value={summary?.joints ?? "--"}
                  color={theme.palette.primary.main}
                />
                <SummaryStat
                  icon={<Activity size={16} />}
                  label="Productive"
                  value={
                    summary ? `${secToHours(summary.productiveSec)} h` : "--"
                  }
                  color={STATUS_COLOR.active}
                />
                <SummaryStat
                  icon={<Activity size={16} />}
                  label="NPT"
                  value={summary ? `${secToHours(summary.nptSec)} h` : "--"}
                  color="#f59e0b"
                />
                <SummaryStat
                  icon={<Ruler size={16} />}
                  label="Depth Δ"
                  value={
                    summary?.depthProgress != null
                      ? `${Number(summary.depthProgress).toFixed(1)} m`
                      : "--"
                  }
                  color={STATUS_COLOR.complete}
                  sub={
                    summary &&
                    summary.depthStart != null &&
                    summary.depthEnd != null
                      ? `${Number(summary.depthStart).toFixed(0)} → ${Number(summary.depthEnd).toFixed(0)} m`
                      : undefined
                  }
                />
              </Grid>
            </Box>
          </Box>
        ) : (
          <Box sx={{ p: 4, textAlign: "center" }}>
            <MapPin
              size={28}
              style={{ color: theme.palette.text.secondary, opacity: 0.6 }}
            />
            <Typography variant="body1" sx={{ color: "text.secondary", mt: 1 }}>
              No active well — start one from the list below or create a new
              well.
            </Typography>
          </Box>
        )}
      </Paper>

      <Paper sx={{ ...paperSx, order: onReportsDashboard ? 4 : 0 }}>
        <Box sx={{ p: 2 }}>
          <Typography
            variant="subtitle1"
            sx={{
              fontWeight: "bold",
              color: "primary.main",
              display: "flex",
              alignItems: "center",
              gap: 1,
            }}
          >
            <Target size={18} /> Well History
          </Typography>
        </Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={headSx}>Well</TableCell>
                <TableCell sx={headSx}>Status</TableCell>
                <TableCell sx={headSx}>Service</TableCell>
                <TableCell sx={headSx}>Job No</TableCell>
                <TableCell sx={headSx}>Started</TableCell>
                <TableCell sx={headSx}>Completed</TableCell>
                <TableCell sx={headSx} align="right">
                  Duration (h)
                </TableCell>
                <TableCell sx={headSx} align="right">
                  Depth Δ (m)
                </TableCell>
                <TableCell sx={headSx} align="right">
                  Joints
                </TableCell>
                {canWrite && (
                  <TableCell sx={headSx} align="right">
                    Actions
                  </TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {wells.map((w) => {
                const s = w.summary || null;
                const durationH =
                  s?.durationHrs != null
                    ? Number(s.durationHrs).toFixed(1)
                    : w.status === "active" && w.startedAt
                      ? (secondsSince(w.startedAt) / 3600).toFixed(1)
                      : "--";
                const depthDelta =
                  s?.depthProgress != null
                    ? Number(s.depthProgress).toFixed(1)
                    : "--";
                const joints = s?.joints ?? "--";
                return (
                  <TableRow key={w.id} hover>
                    <TableCell sx={cellSx}>
                      <Typography
                        variant="body2"
                        sx={{ fontWeight: "bold", color: "text.primary" }}
                      >
                        {w.name}
                      </Typography>
                      {w.uwi && (
                        <Typography
                          variant="caption"
                          sx={{ color: "text.secondary" }}
                        >
                          {w.uwi}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={cellSx}>
                      <StatusChip status={w.status} />
                    </TableCell>
                    <TableCell sx={cellSx}>{w.serviceType || "--"}</TableCell>
                    <TableCell sx={cellSx}>{w.jobNo || "--"}</TableCell>
                    <TableCell sx={cellSx}>
                      {formatTimestamp(w.startedAt)}
                    </TableCell>
                    <TableCell sx={cellSx}>
                      {formatTimestamp(w.completedAt)}
                    </TableCell>
                    <TableCell sx={cellSx} align="right">
                      {durationH}
                    </TableCell>
                    <TableCell sx={cellSx} align="right">
                      {depthDelta}
                    </TableCell>
                    <TableCell sx={cellSx} align="right">
                      {joints}
                    </TableCell>
                    {canWrite && (
                      <TableCell sx={cellSx} align="right">
                        <Box
                          sx={{
                            display: "flex",
                            gap: 1,
                            justifyContent: "flex-end",
                            flexWrap: "wrap",
                          }}
                        >
                          {w.status === "planned" &&
                            (hasActive ? (
                              <Tooltip title="complete the active well first">
                                <span>
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    disabled
                                    startIcon={<Play size={14} />}
                                    sx={{
                                      textTransform: "none",
                                      borderColor: theme.palette.divider,
                                    }}
                                  >
                                    Start
                                  </Button>
                                </span>
                              </Tooltip>
                            ) : (
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={<Play size={14} />}
                                onClick={() => startWell(w)}
                                sx={{
                                  color: STATUS_COLOR.active,
                                  borderColor: alpha(STATUS_COLOR.active, 0.5),
                                  textTransform: "none",
                                }}
                              >
                                Start
                              </Button>
                            ))}
                          {w.status === "active" && (
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<CheckCircle size={14} />}
                              onClick={() => setCompleteTarget(w)}
                              sx={{
                                color: STATUS_COLOR.complete,
                                borderColor: alpha(STATUS_COLOR.complete, 0.5),
                                textTransform: "none",
                              }}
                            >
                              Complete
                            </Button>
                          )}
                          <Button
                            size="small"
                            variant="outlined"
                            startIcon={<Edit2 size={14} />}
                            onClick={() => openEdit(w)}
                            sx={{
                              color: "primary.main",
                              borderColor: theme.palette.divider,
                              textTransform: "none",
                            }}
                          >
                            Edit
                          </Button>
                        </Box>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
              {wells.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={canWrite ? 10 : 9}
                    align="center"
                    sx={{
                      color: "text.secondary",
                      py: 4,
                      borderColor: alpha(theme.palette.divider, 0.6),
                    }}
                  >
                    No wells yet. {canWrite ? "Create one to get started." : ""}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Paper sx={{ ...paperSx, px: 1, order: onReportsDashboard ? 1 : 0 }}>
        <Tabs
          value={tab}
          onChange={(e, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{
            minHeight: 42,
            "& .MuiTab-root": {
              minHeight: 42,
              fontSize: 12.5,
              textTransform: "none",
            },
          }}
        >
          {onReportsDashboard && (
            <Tab
              icon={<FileText size={15} />}
              iconPosition="start"
              label="Reports"
            />
          )}
          <Tab
            icon={<FileText size={15} />}
            iconPosition="start"
            label="Well Report"
          />
          <Tab
            icon={<Database size={15} />}
            iconPosition="start"
            label="Data Export & Archive"
          />
        </Tabs>
      </Paper>
      <Box sx={{ mt: -1, order: onReportsDashboard ? 2 : 0 }}>
        {onReportsDashboard && tab === 0 && (
          <React.Suspense fallback={null}><AnalyticsReportsSection /></React.Suspense>
        )}
        {tab === firstWellTab && <WellReport wells={wells} />}
        {tab === firstWellTab + 1 && <WellDataArchive wells={wells} />}
      </Box>

      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        maxWidth={false}
        fullWidth
        slotProps={{ paper: { sx: modalPaperSx } }}
      >
        <DialogTitle
          sx={{
            color: "#e6f7ff",
            fontWeight: 700,
            fontSize: 27,
            px: 3.5,
            pt: 2.7,
            pb: 1.5,
            borderBottom: "1px solid rgba(56,189,248,.22)",
          }}
        >
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 2, flexWrap: "wrap" }}>
            <Box><Typography component="div" sx={{ fontSize: 27, fontWeight: 800 }}>{editId ? "Edit Well" : "Create New Well"}</Typography><Typography sx={{ mt: .4, color: "#8fb4c8", fontSize: 14, fontWeight: 400 }}>Enter the approved well plan once, then use it as depth-matched planned reference across Rig Analytics.</Typography></Box>
            {!editId && <Chip label="Required: Well name" size="small" sx={{ mt: .6, bgcolor: "rgba(22,141,255,.16)", color: "#8fd4ff", border: "1px solid rgba(56,189,248,.36)", fontWeight: 700 }} />}
          </Box>
        </DialogTitle>
        <DialogContent
          sx={{
            px: 3.5,
            pt: 2,
            pb: 2,
            overflowY: "auto",
            "&::-webkit-scrollbar": { width: "10px" },
            "&::-webkit-scrollbar-track": { background: "transparent" },
            "&::-webkit-scrollbar-thumb": {
              background: "rgba(226, 232, 240, 0.38)",
              borderRadius: "999px",
            },
          }}
        >
          <Box
            sx={{
              p: { xs: 1.5, md: 2.25 },
              border: "1px solid rgba(56,189,248,.2)",
              bgcolor: "rgba(12, 31, 49, .72)",
              borderRadius: 1.5,
              mt: 0,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
              columnGap: 3,
              rowGap: 2.8,
              alignItems: "start",
            }}
          >
            <Box sx={{ gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", alignItems: "center", pb: 1, borderBottom: "1px solid rgba(56,189,248,.15)" }}><Box><Typography sx={{ color: "#e6f7ff", fontSize: 17, fontWeight: 800 }}>1. Well Information</Typography><Typography sx={{ color: "#8fb4c8", fontSize: 13 }}>Start with the three required fields, then add operating details where available.</Typography></Box><Chip label="Well profile" size="small" sx={{ color: "#8fd4ff", bgcolor: "rgba(22,141,255,.13)" }} /></Box>
            <Box>
              <Typography sx={modalLabelSx}>Well name *</Typography>
              <TextField
                required
                fullWidth
                size="small"
                autoFocus
                value={form.name}
                onChange={setField("name")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="UWI / API"
                fullWidth
                size="small"
                value={form.uwi}
                onChange={setField("uwi")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Field"
                fullWidth
                size="small"
                value={form.field}
                onChange={setField("field")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Operator"
                fullWidth
                size="small"
                value={form.operator}
                onChange={setField("operator")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Rig"
                fullWidth
                size="small"
                value={form.rig}
                onChange={setField("rig")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Location (block / lat-long)"
                fullWidth
                size="small"
                value={form.location}
                onChange={setField("location")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Country"
                fullWidth
                size="small"
                value={form.country}
                onChange={setField("country")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <FormControl fullWidth size="small" sx={modalFieldSx}>
                <InputLabel sx={{ color: "rgba(226, 232, 240, 0.72)" }}>
                  Service Type
                </InputLabel>
                <Select
                  label="Service Type"
                  value={form.serviceType}
                  onChange={setField("serviceType")}
                  MenuProps={{
                    slotProps: { paper: {
                      sx: { bgcolor: "#121a2e", color: "#f8fafc" },
                    } },
                  }}
                >
                  <MenuItem value="">
                    <em>None</em>
                  </MenuItem>
                  {serviceTypes.map((t) => (
                    <MenuItem key={t} value={t}>
                      {t}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
            <Box>
              <TextField
                placeholder="Job / AFE No"
                fullWidth
                size="small"
                value={form.jobNo}
                onChange={setField("jobNo")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Planned TD (m)"
                type="number"
                fullWidth
                size="small"
                value={form.plannedTdM}
                onChange={setField("plannedTdM")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Company Man"
                fullWidth
                size="small"
                value={form.companyMan}
                onChange={setField("companyMan")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <TextField
                placeholder="Toolpusher"
                fullWidth
                size="small"
                value={form.toolpusher}
                onChange={setField("toolpusher")}
                sx={modalFieldSx}
              />
            </Box>
            <Box>
              <Typography sx={modalLabelSx}>Spud Date</Typography>
              <TextField
                type="date"
                fullWidth
                size="small"
                slotProps={{ inputLabel: { shrink: true } }}
                value={form.spudDate}
                onChange={setField("spudDate")}
                sx={modalFieldSx}
              />
            </Box>
            <Box sx={{ gridColumn: { xs: "auto", md: "1 / -1" } }}>
              <TextField
                placeholder="Objective"
                fullWidth
                size="small"
                multiline
                minRows={4}
                value={form.objective}
                onChange={setField("objective")}
                sx={modalFieldSx}
              />
            </Box>
          </Box>
          {editId && <Box sx={{ mt: 2 }}>
            <Button variant="outlined" onClick={() => setAddGto(value => !value)}>{addGto ? 'Hide GTO entry' : 'Add GTO draft'}</Button>
            {addGto && <><Alert severity="info" sx={{ mt: 1 }}>This creates a new GTO. Save well details separately before adding it. Activate only after engineering review.</Alert><WellGTOCreateForm value={gto} onChange={setGto} plannedTdM={form.plannedTdM} /><label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, color: '#cbd5e1' }}><input type="checkbox" checked={activateNewGto} onChange={event => setActivateNewGto(event.target.checked)} />Activate this verified GTO now (replaces the current active GTO)</label></>}
          </Box>}
        </DialogContent>
        {formError && <Alert severity="error" role="alert" sx={{ mx: 3.5, mb: 1 }}>{formError}</Alert>}
        <DialogActions
          sx={{
            px: 3.5,
            py: 1.5,
            justifyContent: "flex-end",
            gap: 1.5,
            bgcolor: "#0b1b2c",
            borderTop: "1px solid rgba(56,189,248,.18)",
          }}
        >
          <Button
            onClick={() => setFormOpen(false)}
            sx={{
              color: "rgba(226, 232, 240, 0.72)",
              fontSize: 17,
              fontWeight: 500,
              minWidth: 112,
            }}
          >
            Cancel
          </Button>
          <Button
            onClick={submitForm}
            variant="contained"
            sx={{
              bgcolor: "#38bdf8",
              color: "#0f172a",
              px: 3.25,
              py: 1.05,
              minWidth: 196,
              fontSize: 17,
              fontWeight: 700,
              borderRadius: "6px",
              boxShadow: "none",
              "&:hover": { bgcolor: "#0ea5e9", boxShadow: "none" },
            }}
          >
            {editId ? (addGto ? (activateNewGto ? "Save and Activate GTO" : "Save GTO Draft") : "Save Changes") : "Create Well"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(completeTarget)}
        onClose={() => setCompleteTarget(null)}
        slotProps={{ paper: {
          sx: {
            bgcolor: "background.paper",
            color: "text.primary",
            backgroundImage: "none",
            minWidth: 380,
          },
        } }}
      >
        <DialogTitle sx={{ fontWeight: "bold" }}>Complete Well</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Complete{" "}
            <strong style={{ color: theme.palette.text.primary }}>
              {completeTarget?.name}
            </strong>
            ? This logs the end time and finalizes its summary. Telemetry and
            reports will no longer be scoped to this well.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={() => setCompleteTarget(null)}
            sx={{ color: "text.secondary" }}
          >
            Cancel
          </Button>
          <Button
            onClick={completeWell}
            variant="contained"
            sx={{
              bgcolor: STATUS_COLOR.complete,
              color: "#fff",
              "&:hover": { bgcolor: "#2563eb" },
            }}
          >
            Complete Well
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notification.open}
        autoHideDuration={4000}
        onClose={() => setNotification((n) => ({ ...n, open: false }))}
      >
        <Alert
          severity={notification.severity}
          variant="filled"
          onClose={() => setNotification((n) => ({ ...n, open: false }))}
        >
          {notification.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}

function SummaryStat({ icon, label, value, color, sub }: { icon?: any; label?: any; value?: any; color?: any; sub?: any }) {
  return (
    <Grid size={{ xs: 6, sm: 4, md: 2.4 }} >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
        <Typography
          variant="caption"
          sx={{
            color: "text.secondary",
            display: "flex",
            alignItems: "center",
            gap: 0.5,
            textTransform: "uppercase",
            letterSpacing: 0.5,
          }}
        >
          {icon} {label}
        </Typography>
        <Typography
          variant="h6"
          sx={{ color, fontWeight: "bold", lineHeight: 1.2 }}
        >
          {value}
        </Typography>
        {sub && (
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {sub}
          </Typography>
        )}
      </Box>
    </Grid>
  );
}
