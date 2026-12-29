"""What two analytics pages are sent, checked on the demo well: the target that is shown must be the one that was used."""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from database import Base
from services import analytics_store as store
from services import drilling_analytics_api as api
from services import overview as ovw


@pytest.fixture()
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    assert store.get_mode(session)["mode"] == "demo"                                      # a new database starts on the demo well
    yield session
    session.close()


def test_the_connection_target_shown_is_the_one_used_in_the_figures(db):
    page = api.rig_performance(view="today", rig="", well="", db=db, _=None)
    assert page["available"]
    assert page["targets"]["connection_target_min"] * 60 == page["connections"]["target_s"]


def test_the_overview_sends_the_activity_ribbon_that_matches_its_time_split(db):
    page = api.drilling_overview(range="-6h", start="", stop="", rig="", well="", db=db, _=None)
    pieces = page["timeline"]
    assert pieces and all(p["b"] > p["a"] for p in pieces)
    assert all(q["a"] >= p["b"] - 0.01 for p, q in zip(pieces, pieces[1:]))              # no second is drawn twice
    drilled = sum(p["b"] - p["a"] for p in pieces if p["cat"] == "drilling")
    listed = next(x["s"] for x in page["activity"]["items"] if x["key"] == "drilling")
    assert drilled == pytest.approx(listed, abs=2)


def test_a_page_without_data_has_an_empty_ribbon():
    assert ovw.blank("last 6 hours", "PLC not connected")["timeline"] == []
