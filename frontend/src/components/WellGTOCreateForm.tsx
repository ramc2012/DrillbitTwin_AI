import React, { useState } from "react";
import { Alert, Box, Button, Chip, Tab, Tabs, TextField, Typography } from "@mui/material";

const blank = (fields) =>
  Object.fromEntries(fields.map((field) => [field, ""]));
const groups = {
  sections: [
    "section_name",
    "depth_from",
    "depth_to",
    "hole_size",
    "bit_size",
    "casing_size",
    "casing_shoe_depth",
  ],
  formations_pressure: [
    "formation_name",
    "formation_top_depth",
    "formation_bottom_depth",
    "lithology",
    "mud_weight",
    "pore_pressure",
    "fracture_gradient",
    "ecd_limit",
    "safe_mud_window",
  ],
  target_parameters: [
    "depth_from",
    "depth_to",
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
    "expected_trouble_zone",
  ],
};
const labels = {
  sections: "Section Plan",
  formations_pressure: "Formation & Pressure",
  target_parameters: "Target Parameters & Risks",
};

const fieldLabels = {
  section_name: ["Section name", ""], depth_from: ["Depth from", "m"], depth_to: ["Depth to", "m"], hole_size: ["Hole size", "in"], bit_size: ["Bit size", "in"], casing_size: ["Casing size", "in"], casing_shoe_depth: ["Casing shoe depth", "m"],
  formation_name: ["Formation name", ""], formation_top_depth: ["Top depth", "m"], formation_bottom_depth: ["Bottom depth", "m"], lithology: ["Lithology", ""], mud_weight: ["Planned mud weight", "ppg"], pore_pressure: ["Pore pressure", "ppg"], fracture_gradient: ["Fracture gradient", "ppg"], ecd_limit: ["ECD limit", "ppg"], safe_mud_window: ["Safe mud window", ""],
  target_wob_min: ["WOB minimum", "t"], target_wob_max: ["WOB maximum", "t"], target_rpm_min: ["RPM minimum", "rpm"], target_rpm_max: ["RPM maximum", "rpm"], target_flow_min: ["Flow minimum", "L/min"], target_flow_max: ["Flow maximum", "L/min"], target_spp_min: ["SPP minimum", "bar"], target_spp_max: ["SPP maximum", "bar"], target_rop: ["Target ROP", "m/hr"], torque_limit: ["Torque limit", "kNm"], max_trip_speed: ["Maximum trip speed", "m/min"], expected_trouble_zone: ["Expected trouble zone", ""],
};

const sectionHelp = {
  sections: "Depth-based hole, bit and casing plan used by hydraulics, hole cleaning and torque/drag analytics.",
  formations_pressure: "Formation and safe operating-window data used by well balance, pressure and risk analytics.",
  target_parameters: "Depth-based advisory targets used for performance compliance, optimization and early-warning analytics.",
};

export default function WellGTOCreateForm({ value, onChange, plannedTdM }: { value?: any; onChange?: (...args: any[]) => void; plannedTdM?: any }) {
  const [tab, setTab] = useState(0);
  const key = Object.keys(groups)[Math.max(0, tab - 1)];
  const rows = value[key] || [];
  const depthRange = (row) => key === "formations_pressure"
    ? [Number(row.formation_top_depth), Number(row.formation_bottom_depth)]
    : [Number(row.depth_from), Number(row.depth_to)];
  const warnings = rows.flatMap((row, index) => {
    const [from, to] = depthRange(row);
    const messages = [];
    if (row.depth_from !== "" && row.depth_to !== "" && from >= to) messages.push(`Row ${index + 1}: start depth must be less than end depth.`);
    if (row.formation_top_depth !== "" && row.formation_bottom_depth !== "" && from >= to) messages.push(`Row ${index + 1}: top depth must be less than bottom depth.`);
    if (plannedTdM && to > Number(plannedTdM)) messages.push(`Row ${index + 1}: end depth exceeds planned TD.`);
    if (key === "sections" && row.casing_shoe_depth !== "" && (Number(row.casing_shoe_depth) < from || Number(row.casing_shoe_depth) > to)) messages.push(`Row ${index + 1}: casing shoe depth is outside the section.`);
    return messages;
  });
  const sortedRanges = rows.map((row, index) => ({ index, ...Object.fromEntries([["from", depthRange(row)[0]], ["to", depthRange(row)[1]]]) })).filter(({ from, to }) => Number.isFinite(from) && Number.isFinite(to)).sort((a, b) => a.from - b.from);
  sortedRanges.slice(1).forEach((range, index) => {
    if (range.from < sortedRanges[index].to) warnings.push("Depth ranges overlap. Correct them before saving.");
    if (key === "sections" && range.from > sortedRanges[index].to) warnings.push("A section depth gap exists. Confirm this is intended.");
  });
  const update = (index, field, next) =>
    onChange({
      ...value,
      [key]: rows.map((row, i) =>
        i === index ? { ...row, [field]: next } : row,
      ),
    });
  const add = () =>
    onChange({ ...value, [key]: [...rows, blank(groups[key])] });
  const remove = (index) => onChange({ ...value, [key]: rows.filter((_, i) => i !== index) });
  const updateIdentity = (field, next) => onChange({ ...value, [field]: next });
  return (
    <Box sx={{ mt: 3, border: "1px solid rgba(56,189,248,.28)", bgcolor: "#0a1727", borderRadius: 1.5, overflow: "hidden" }}>
      <Box sx={{ px: 2, py: 1.5, borderBottom: "1px solid rgba(56,189,248,.2)", display: "flex", justifyContent: "space-between", gap: 2, alignItems: "center", flexWrap: "wrap" }}>
        <Box><Typography sx={{ color: "#e6f7ff", fontWeight: 800 }}>2. GTO / Well Plan Reference</Typography><Typography variant="caption" sx={{ color: "#8fb4c8" }}>Depth-specific planned reference data saved to this well. It never writes to the PLC.</Typography></Box>
        <Chip size="small" label={value.is_active ? "ACTIVE ON SAVE" : "DRAFT"} sx={{ bgcolor: value.is_active ? "rgba(16,185,129,.18)" : "rgba(245,158,11,.16)", color: value.is_active ? "#47f0a6" : "#fbbf24" }} />
      </Box>
      <Tabs
        value={tab}
        onChange={(_, next) => setTab(next)}
        variant="scrollable"
      >
        <Tab label="Plan Identity" />
        <Tab label="Section Plan" />
        <Tab label="Formation & Pressure" />
        <Tab label="Targets & Risks" />
      </Tabs>
      {tab === 0 ? <Box sx={{ p: 2, display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 1.5 }}>
        <TextField size="small" label="GTO number" value={value.gto_number} onChange={(event) => updateIdentity("gto_number", event.target.value)} />
        <TextField size="small" label="GTO version / revision" value={value.gto_version} onChange={(event) => updateIdentity("gto_version", event.target.value)} />
        <Alert severity="info" sx={{ gridColumn: { xs: "auto", md: "1 / -1" }, bgcolor: "rgba(14,116,144,.16)", color: "#bae6fd", border: "1px solid rgba(56,189,248,.2)" }}>Use the approved GTO number and revision. Enter only approved plan values in the next three tabs; unconfigured values stay unavailable in analytics.</Alert>
      </Box> : <Box sx={{ p: 2 }}>
      <Typography variant="body2" sx={{ color: "#9cc6dc", mb: 1.5 }}>{sectionHelp[key]}</Typography>
      {[...new Set(warnings)].map((warning: any) => <Alert key={warning} severity="warning" sx={{ mb: 1, py: 0, bgcolor: "rgba(245,158,11,.12)", color: "#fde68a" }}>{warning}</Alert>)}
      {rows.map((row, index) => (
        <Box
          key={index}
          sx={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))",
            gap: 1,
            mt: 1.5,
            p: 1.2,
            bgcolor: "#10192b",
            border: "1px solid rgba(56,189,248,.18)",
          }}
        >
          <Box sx={{ gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", alignItems: "center" }}><Typography sx={{ color: "#38bdf8", fontSize: 13, fontWeight: 700 }}>{labels[key]} {index + 1}</Typography><Button size="small" color="error" disabled={rows.length === 1} onClick={() => remove(index)}>Remove</Button></Box>
          {groups[key].map((field) => (
            <TextField
              key={field}
              size="small"
              label={fieldLabels[field]?.[1] ? `${fieldLabels[field][0]} (${fieldLabels[field][1]})` : fieldLabels[field]?.[0] || field.replaceAll("_", " ")}
              value={row[field]}
              type={
                field.includes("depth") ||
                field.includes("size") ||
                field.includes("min") ||
                field.includes("max") ||
                field.includes("weight") ||
                field.includes("pressure") ||
                field.includes("gradient") ||
                field.includes("limit") ||
                field.includes("rop") ||
                field.includes("speed")
                  ? "number"
                  : "text"
              }
              onChange={(event) => update(index, field, event.target.value)}
            />
          ))}
        </Box>
      ))}
      <Button variant="outlined" size="small" onClick={add} sx={{ mt: 1.5, borderColor: "#168dff", color: "#78caff" }}>
        Add {labels[key]} Row
      </Button>
      </Box>}
    </Box>
  );
}
