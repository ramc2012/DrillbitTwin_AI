"""Saving a well plan failed for every plan: the range check read the rows as if they were dictionaries."""
import pytest
from fastapi import HTTPException

from services.well_gto import WellGTOService
from services.wells import GTOSection, WellWithGTO


def plan(*sections):
    rows = [GTOSection(section_name=str(i), depth_from=a, depth_to=b, hole_size=17.5, bit_size=17.5) for i, (a, b) in enumerate(sections)]
    return WellWithGTO(well={"name": "W", "rig": "R", "plannedTdM": 1000}, gto={"gto_number": "1", "gto_version": "1"}, sections=rows)


def test_a_correct_plan_is_accepted():
    WellGTOService.validate(plan((500, 1000), (0, 500)), 1000)


@pytest.mark.parametrize("sections, reason", [(((0, 0),), "less than"), (((0, 2000),), "planned TD"), (((0, 600), (500, 900)), "overlap"), ((), "At least one")])
def test_a_wrong_plan_is_refused_with_the_reason(sections, reason):
    with pytest.raises(HTTPException) as refused:
        WellGTOService.validate(plan(*sections), 1000)
    assert refused.value.status_code == 422 and reason in refused.value.detail
