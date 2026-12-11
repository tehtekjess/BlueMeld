"""The schema comes from Alembic migrations; the models must never drift from them."""

from __future__ import annotations

import os

import pytest
from alembic import command
from alembic.script import ScriptDirectory
from sqlalchemy import func, insert, select, table, text, update

from bluemeld.db import engine
from bluemeld.integrations.models import Job, Outbox
from bluemeld.schema import MigrationError, alembic_config, migration_connection
from bluemeld.seed.question_bank import GAP_AND_STEP_QUESTIONS

from helpers import new_board
from plan_kit import add_row, added, answer_row, ask, done, investigation_plan, source, steps_of
from small_org import SmallOrg
from upgrade import downgrade_to, schema_drift, upgrade_to

ON_SQLITE = pytest.mark.skipif(
    bool(os.environ.get("BLUEMELD_TEST_DATABASE_URL")),
    reason="PostgreSQL always enforces foreign keys and never copies a table in a migration",
)


def test_models_match_migrations(app):
    diff = schema_drift()
    assert diff == [], "models differ from the migrations; run `alembic revision --autogenerate`: " + repr(diff)[:2000]


def test_head_is_applied(app):
    head = ScriptDirectory.from_config(alembic_config()).get_current_head()
    with engine().connect() as conn:
        assert conn.execute(text("select version_num from alembic_version")).scalar() == head


def test_duplicate_boards_from_one_bulletin_keep_one_link(app, db):
    """0006_one_board_per_bulletin: where a workspace has several boards from one bulletin, only the
    board that starting from the bulletin opens keeps its link (the first not merged away)."""
    org = SmallOrg(app, db)
    boards = [
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": t})["investigation"]["id"]
        for t in ("Merged copy", "Kept", "Later copy", "Only one")
    ]
    db.close()
    downgrade_to("0005_custom_types")
    with engine().begin() as conn:
        for inv_id, bulletin_id in zip(boards, ("bul_a", "bul_a", "bul_a", "bul_b"), strict=True):
            conn.execute(
                text("UPDATE investigations SET bulletin_id = :b WHERE id = :i"), {"b": bulletin_id, "i": inv_id}
            )
        conn.execute(text("UPDATE investigations SET status = 'merged' WHERE id = :i"), {"i": boards[0]})

    upgrade_to("head")

    with engine().connect() as conn:
        links = dict(conn.execute(text("SELECT id, bulletin_id FROM investigations")).tuples().all())
    assert [links[i] for i in boards] == [None, "bul_a", None, "bul_b"]


def test_times_stored_with_a_utc_offset_are_rewritten_in_z(app, db):
    """0009_utc_times_in_z: JSON an earlier release stored with "+00:00" times (an outbox payload
    here, which the feed sends as it is) holds the same times ending in "Z"; any other string,
    including a time with another offset, is left as it was."""
    org = SmallOrg(app, db)
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})
    event_id = db.scalars(select(Outbox.id).order_by(Outbox.id)).first()
    db.close()
    old = {
        "occurred_at": "2026-09-21T14:31:07.123456+00:00",
        "history": [{"at": "2026-09-21T14:31:07+00:00", "note": "seen at 14:31+00:00"}],
        "local": "2026-09-21T16:31:07+02:00",
    }
    downgrade_to("0008_seeded_defaults")
    with engine().begin() as conn:
        conn.execute(update(Outbox).where(Outbox.id == event_id).values(payload=old))

    upgrade_to("head")

    with engine().connect() as conn:
        payload = conn.execute(select(Outbox.payload).where(Outbox.id == event_id)).scalar_one()
    assert payload == {
        "occurred_at": "2026-09-21T14:31:07.123456Z",
        "history": [{"at": "2026-09-21T14:31:07Z", "note": "seen at 14:31+00:00"}],
        "local": "2026-09-21T16:31:07+02:00",
    }


def test_existing_people_keep_the_advanced_tools_and_every_organization_shows_the_strip(app, db):
    """0011_guided_ux: everyone who existed before the upgrade keeps the board's advanced tools (a new
    member starts without them), and every organization shows the what's-next strip."""
    SmallOrg(app, db)
    db.close()
    downgrade_to("0010_board_legal_hold")

    upgrade_to("head")

    with engine().connect() as conn:
        people = conn.execute(text("SELECT show_advanced_tools FROM users")).scalars().all()
        strips = conn.execute(text("SELECT next_steps_strip FROM organizations")).scalars().all()
    assert people and all(people)
    assert strips and all(strips)


SUBNET_TABLES = ("env_subnets", "cop_subnets")


def _add_subnets_with_flags(ids: tuple[str, str], flags: dict[str, bool]) -> None:
    """At 0011, a workspace subnet and a COP subnet for each CIDR, with its `is_blue` flag, in the
    team and organization `ids` (read at head, before the downgrade: the models are the head's)."""
    ws_id, org_id = ids
    with engine().begin() as conn:
        for cidr, is_blue in flags.items():
            row = {"cidr": cidr, "is_blue": is_blue, "ws": ws_id, "org": org_id}
            conn.execute(
                text(
                    "INSERT INTO env_subnets (id, workspace_id, cidr, name, is_blue, notes) "
                    "VALUES ('sub_' || :cidr, :ws, :cidr, '', :is_blue, '')"
                ),
                row,
            )
            conn.execute(
                text(
                    "INSERT INTO cop_subnets (id, org_id, cidr, name, zone, is_blue) "
                    "VALUES ('csub_' || :cidr, :org, :cidr, '', '', :is_blue)"
                ),
                row,
            )


def _column_by_cidr(table_name: str, column: str) -> dict[str, object]:
    with engine().connect() as conn:
        return dict(conn.execute(text(f"SELECT cidr, {column} FROM {table_name}")).tuples().all())


@pytest.mark.parametrize("table_name", SUBNET_TABLES)
def test_existing_subnets_keep_their_space(app, db, table_name):
    """0012_subnet_band: a subnet's `is_blue` flag becomes its band: a customer subnet stays in blue
    space, and any other in grey, as the map drew them before."""
    org = SmallOrg(app, db)
    ids = (org.ws_id, org.org_id)
    db.close()
    downgrade_to("0011_guided_ux")
    _add_subnets_with_flags(ids, {"10.1.0.0/24": True, "198.51.100.0/24": False})

    upgrade_to("head")

    assert _column_by_cidr(table_name, "band") == {"10.1.0.0/24": "blue", "198.51.100.0/24": "grey"}


@pytest.mark.parametrize("table_name", SUBNET_TABLES)
def test_a_downgrade_flags_only_blue_subnets_as_the_customers(app, db, table_name):
    """0012_subnet_band's downgrade: `is_blue` is true for a blue subnet and false for a grey or red one,
    which the older release draws in grey space."""
    org = SmallOrg(app, db)
    ids = (org.ws_id, org.org_id)
    db.close()
    downgrade_to("0011_guided_ux")
    _add_subnets_with_flags(ids, {"10.1.0.0/24": True, "198.51.100.0/24": False, "203.0.113.0/24": False})
    upgrade_to("head")
    with engine().begin() as conn:
        conn.execute(text(f"UPDATE {table_name} SET band = 'red' WHERE cidr = '203.0.113.0/24'"))

    downgrade_to("0011_guided_ux")

    flags = {cidr: bool(v) for cidr, v in _column_by_cidr(table_name, "is_blue").items()}
    assert flags == {"10.1.0.0/24": True, "198.51.100.0/24": False, "203.0.113.0/24": False}


def _systems_by_band(org: SmallOrg, bands: dict[str, str]) -> dict[str, str]:
    """A system for each label, in its band, by label."""
    url = f"/v1/workspaces/{org.ws_id}/systems"
    return {label: org.lead.ok("post", url, json={"label": label, "band": band})["id"] for label, band in bands.items()}


def _stored_positions(columns: str) -> dict[str, tuple[object, ...]]:
    with engine().connect() as conn:
        rows = conn.execute(
            text(f"SELECT s.label, {columns} FROM system_positions p JOIN systems s ON s.id = p.system_id")
        )
        return {label: tuple(rest) for label, *rest in rows.tuples().all()}


def test_existing_positions_keep_their_place_in_their_bands_column(app, db):
    """0013_band_positions: a position stored as a share of the old 1600×1000 world (red 0–496, grey
    496–1040, blue 1040–1600) becomes a share of its system's band column, and one outside that
    column is brought inside it, its centre a badge's radius (18) clear of the neighbouring column."""
    org = SmallOrg(app, db)
    ids = _systems_by_band(org, {"C2": "red", "PARTNER": "grey", "STRAY": "grey", "DC": "blue"})
    db.close()
    downgrade_to("0012_subnet_band")
    old = {"C2": (0.155, 0.2), "PARTNER": (0.48, 0.3), "STRAY": (0.9, 0.4), "DC": (0.825, 0.5)}
    with engine().begin() as conn:
        for label, (x, y) in old.items():
            conn.execute(
                text(
                    "INSERT INTO system_positions (workspace_id, system_id, x, y, updated_at) "
                    "VALUES (:w, :s, :x, :y, CURRENT_TIMESTAMP)"
                ),
                {"w": org.ws_id, "s": ids[label], "x": x, "y": y},
            )

    upgrade_to("head")

    stored = _stored_positions("p.band, p.x, p.y")
    assert {label: band for label, (band, _, _) in stored.items()} == {
        "C2": "red",
        "PARTNER": "grey",
        "STRAY": "grey",
        "DC": "blue",
    }
    assert {label: x for label, (_, x, _) in stored.items()} == pytest.approx(
        {"C2": 0.5, "PARTNER": 0.5, "STRAY": (1040 - 18 - 496) / 544, "DC": 0.5}
    )
    assert {label: y for label, (_, _, y) in stored.items()} == {"C2": 0.2, "PARTNER": 0.3, "STRAY": 0.4, "DC": 0.5}


def test_a_downgrade_puts_positions_back_as_shares_of_the_old_world(app, db):
    """0013_band_positions' downgrade: a share of a band's column becomes a share of the old 1600×1000
    world again, in that band's column there."""
    org = SmallOrg(app, db)
    ids = _systems_by_band(org, {"C2": "red", "PARTNER": "grey", "DC": "blue"})
    with engine().begin() as conn:
        for label, band in {"C2": "red", "PARTNER": "grey", "DC": "blue"}.items():
            conn.execute(
                text(
                    "INSERT INTO system_positions (workspace_id, system_id, band, x, y, updated_at) "
                    "VALUES (:w, :s, :b, 0.5, 0.25, CURRENT_TIMESTAMP)"
                ),
                {"w": org.ws_id, "s": ids[label], "b": band},
            )
    db.close()

    downgrade_to("0012_subnet_band")

    stored = _stored_positions("p.x, p.y")
    assert {label: x for label, (x, _) in stored.items()} == pytest.approx(
        {"C2": 248 / 1600, "PARTNER": 768 / 1600, "DC": 1320 / 1600}
    )
    assert {label: y for label, (_, y) in stored.items()} == {"C2": 0.25, "PARTNER": 0.25, "DC": 0.25}


# ---- migrations keep every row: SQLite's batch rebuilds run with foreign keys off -----------------


def _counts(*tables: str) -> dict[str, int]:
    """How many rows each table holds."""
    with engine().connect() as conn:
        return {t: int(conn.execute(select(func.count()).select_from(table(t))).scalar_one()) for t in tables}


@pytest.mark.regression
def test_stage_reviews_survive_rebuilding_the_pipeline_stages(demo, db):
    """Regression: 0007_retired_stages rebuilds `pipeline_stages` on SQLite (a batch copy: create, copy,
    drop the old table, rename). Dropping a table with foreign keys on deletes, through ON DELETE CASCADE,
    every row that refers to it, so upgrading a database from 0006 lost every review of every report."""
    before = _counts("pipeline_stages", "reviews")
    assert before["reviews"]
    db.close()
    downgrade_to("0006_one_board_per_bulletin")

    upgrade_to("head")

    assert _counts("pipeline_stages", "reviews") == before


@pytest.mark.regression
def test_boards_keep_their_cards_events_and_evidence_through_0010_and_0011(demo, db):
    """Regression: a batch rebuild of `investigations` (0010_board_legal_hold's downgrade) took the
    boards' cards, events and evidence with it through ON DELETE CASCADE."""
    tables = ("investigations", "cards", "events", "evidence", "investigation_observables", "ttp_reports")
    before = _counts(*tables)
    assert all(before.values())
    db.close()
    downgrade_to("0009_utc_times_in_z")

    upgrade_to("head")

    assert _counts(*tables) == before


def test_investigation_plans_keep_all_under_them_through_0030(app, db):
    """On SQLite the migration copies the table of technical questions, which their sources refer to."""
    org = SmallOrg(app, db)
    question = done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"]
    row = done(add_row(org.lead, org, question, sources=[source("EDR", "file_open *.docm", "process *.docm")]))
    done(answer_row(org.lead, org, row["id"]))
    before = investigation_plan(org.lead, org, question)["rows"]
    db.close()

    downgrade_to("0029_plan_links")
    upgrade_to("head")

    assert investigation_plan(org.lead, org, question)["rows"] == before
    assert len(steps_of(before[0])) == 2


@ON_SQLITE
def test_a_migration_runs_with_foreign_keys_off_and_turns_them_back_on(app):
    with migration_connection(engine()) as conn:
        during = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()

    with engine().connect() as conn:
        after = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()
    assert (during, after) == (0, 1)


@ON_SQLITE
def test_a_migration_that_leaves_a_broken_reference_fails_and_saves_nothing(app, db):
    SmallOrg(app, db)
    db.close()
    before = _counts("memberships")
    # A person's membership of a workspace that doesn't exist: one broken reference.
    broken = text(
        "INSERT INTO memberships (user_id, org_id, workspace_id, role) "
        "SELECT id, org_id, 'ws_gone', 'lead' FROM users LIMIT 1"
    )

    with pytest.raises(MigrationError, match="left 1 broken reference, in memberships"):
        with migration_connection(engine()) as conn:
            conn.execute(broken)

    assert _counts("memberships") == before


@ON_SQLITE
def test_a_migration_on_a_connection_with_foreign_keys_on_is_refused(app):
    cfg = alembic_config()

    with pytest.raises(MigrationError, match="foreign keys"):
        with engine().begin() as conn:
            cfg.attributes["connection"] = conn
            command.downgrade(cfg, "0010_board_legal_hold")


def test_existing_organizations_let_the_intel_lead_approve_urgent_requests_and_nobody_their_own(app, db):
    """0014_action_authority: every organization that existed lets the Intel lead approve urgent
    requests and lets nobody decide on a request they raised; no action needs the customer's approval."""
    SmallOrg(app, db)
    db.close()
    downgrade_to("0013_band_positions")

    upgrade_to("head")

    with engine().connect() as conn:
        orgs = conn.execute(text("SELECT intel_lead_approves_urgent, allow_self_approval FROM organizations")).all()
        needs = conn.execute(text("SELECT needs_customer_approval FROM action_types")).scalars().all()
    assert orgs and all(bool(lead) and not bool(own) for lead, own in orgs)
    assert needs and not any(needs)


def test_cards_are_kept_through_0017_and_those_it_finds_have_no_history(app, db):
    """0017_card_revisions adds its columns to `cards` in place, so a downgrade and an upgrade keep
    every card. The downgrade drops the history, and the cards the upgrade finds have none."""
    org = SmallOrg(app, db)
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Beacon every 30s"})["id"]
    org.lead.ok("delete", f"/v1/cards/{card}/lock")
    org.lead.ok("patch", f"/v1/cards/{card}", json={"body": "Beacon every 60s"})
    before = _counts("cards", "card_revisions")
    db.close()
    downgrade_to("0016_requirements")

    upgrade_to("head")

    with engine().connect() as conn:
        cards = conn.execute(text("SELECT revision_due, revision_count, posting_lock FROM cards")).all()
    assert (before["card_revisions"], _counts("cards", "card_revisions")) == (
        1,
        {"cards": before["cards"], "card_revisions": 0},
    )
    assert not any(due or count or posting for due, count, posting in cards)


def test_jobs_still_to_run_learn_their_organization_through_0018(app, db):
    """0018_org_archived names the organization of each job still to run, from its payload; a job whose
    board is gone, and a finished job, keep none (they run, or ran, as before)."""
    org = SmallOrg(app, db)
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    db.close()
    downgrade_to("0017_card_revisions")
    jobs = [
        ("coach", {"investigation_id": inv}, "queued"),
        ("map_agent", {"upload_id": "upl_x", "org_id": org.org_id}, "running"),
        ("campaign_draft", {"campaign_id": "cmp_gone"}, "queued"),
        ("coach", {"investigation_id": inv}, "done"),
    ]
    with engine().begin() as conn:
        before = conn.scalar(select(func.max(Job.id))) or 0
        for kind, payload, status in jobs:
            conn.execute(insert(Job).values(kind=kind, payload=payload, status=status))

    upgrade_to("head")

    added = select(Job.org_id).where(Job.id > before).order_by(Job.id)
    with engine().connect() as conn:
        found = conn.execute(added).scalars().all()
    assert found == [org.org_id, org.org_id, None, None]


def test_0021_gives_banks_the_gap_and_step_questions_and_leaves_an_emptied_bank_empty(app, db):
    """0021_coach_reasons gives each organization's question bank the gap and step kinds it lacks, keeps the
    questions of a kind it already has, and leaves a bank the Intel cell emptied empty (DEV.md: a catalog it
    emptied stays that way)."""
    org = SmallOrg(app, db)
    db.close()
    downgrade_to("0020_coach_allowance")
    kept = org.org_id
    with engine().begin() as conn:
        emptied_org = conn.scalar(text("SELECT id FROM organizations WHERE id != :o ORDER BY id"), {"o": kept})
        conn.execute(text("DELETE FROM question_bank WHERE org_id = :o"), {"o": emptied_org})
        conn.execute(
            text(
                "DELETE FROM question_bank WHERE org_id = :o AND trigger_kind != 'gap: no hypothesis'"
                " AND (trigger_kind LIKE 'gap:%' OR trigger_kind LIKE 'step:%')"
            ),
            {"o": kept},
        )
        conn.execute(
            text(
                "UPDATE question_bank SET question = 'Our own?'"
                " WHERE org_id = :o AND trigger_kind = 'gap: no hypothesis'"
            ),
            {"o": kept},
        )

    upgrade_to("head")

    with engine().connect() as conn:
        emptied = conn.scalar(text("SELECT count(*) FROM question_bank WHERE org_id = :o"), {"o": emptied_org})
        rows = conn.execute(
            text("SELECT trigger_kind, question FROM question_bank WHERE org_id = :o"), {"o": kept}
        ).all()
    kinds = {kind for kind, _ in GAP_AND_STEP_QUESTIONS}
    assert emptied == 0
    assert kinds <= {kind for kind, _ in rows}
    assert [q for kind, q in rows if kind == "gap: no hypothesis"] == ["Our own?"]
