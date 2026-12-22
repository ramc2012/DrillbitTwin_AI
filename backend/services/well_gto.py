"""Well plan / GTO validation and depth-scoped reference lookup."""
from fastapi import HTTPException
from db_models import WellGTO, WellGTOSection, WellGTOFormationPressure, WellGTOTargetParameter


def _row(row):
    return {column.name: getattr(row, column.name) for column in row.__table__.columns}


def _validate_ranges(rows, start, end, planned_td, label):
    ordered = sorted(rows, key=lambda row: float(getattr(row, start)))
    previous = None
    for row in ordered:
        low, high = float(getattr(row, start)), float(getattr(row, end))
        if low >= high:
            raise HTTPException(422, detail=f"{label}: depth from must be less than depth to")
        if high > planned_td:
            raise HTTPException(422, detail=f"{label}: depth cannot exceed planned TD")
        if previous is not None and low < previous:
            raise HTTPException(422, detail=f"{label}: depth ranges must not overlap")
        previous = high


class WellGTOService:
    @staticmethod
    def validate(payload, planned_td):
        sections = payload.sections or []
        formations = payload.formations_pressure or []
        targets = payload.target_parameters or []
        if not sections:
            raise HTTPException(422, detail="At least one section plan row is required")
        _validate_ranges(sections, "depth_from", "depth_to", planned_td, "Section plan")
        _validate_ranges(formations, "formation_top_depth", "formation_bottom_depth", planned_td, "Formation plan")
        _validate_ranges(targets, "depth_from", "depth_to", planned_td, "Target parameters")
        for row in sections:
            if row.hole_size is None or row.bit_size is None:
                raise HTTPException(422, detail="Section plan: hole size and bit size are required")
            if row.casing_shoe_depth is not None and not (row.depth_from <= row.casing_shoe_depth <= row.depth_to):
                raise HTTPException(422, detail="Section plan: casing shoe depth must be inside its section")
        for row in formations:
            if row.mud_weight is None:
                raise HTTPException(422, detail="Formation plan: mud weight is required")

    @staticmethod
    def active(db, well_id):
        return db.query(WellGTO).filter(WellGTO.well_id == well_id, WellGTO.is_active.is_(True)).first()

    @staticmethod
    def activate(db, well_id, gto_id):
        gto = db.query(WellGTO).filter(WellGTO.id == gto_id, WellGTO.well_id == well_id).first()
        if not gto:
            raise HTTPException(404, detail="GTO not found")
        db.query(WellGTO).filter(WellGTO.well_id == well_id).update({"is_active": False})
        gto.is_active, gto.status = True, "active"
        return gto

    @staticmethod
    def payload(gto):
        if not gto:
            return None
        return {"id": gto.id, "well_id": gto.well_id, "rig_id": gto.rig_id, "gto_number": gto.gto_number, "gto_version": gto.gto_version, "is_active": gto.is_active, "status": gto.status, "sections": [_row(row) for row in gto.sections], "formations_pressure": [_row(row) for row in gto.formations], "target_parameters": [_row(row) for row in gto.targets]}

    @staticmethod
    def at_depth(gto, depth):
        if not gto:
            return {"configurationStatus": "ACTIVE_GTO_NOT_SELECTED", "activeGTO": None}
        find = lambda rows, low, high: next((row for row in rows if getattr(row, low) <= depth <= getattr(row, high)), None)
        section = find(gto.sections, "depth_from", "depth_to")
        formation = find(gto.formations, "formation_top_depth", "formation_bottom_depth")
        target = find(gto.targets, "depth_from", "depth_to")
        return {"configurationStatus": "OK" if section and formation and target else "GTO_CONFIGURATION_REQUIRED", "activeGTO": WellGTOService.payload(gto), "activeSection": _row(section) if section else None, "formationPressure": _row(formation) if formation else None, "targetParameters": _row(target) if target else None}
