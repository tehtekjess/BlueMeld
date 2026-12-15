"""The demo organization itself: its labels and settings, two blue teams, and one account for
every role. Every demo account uses the password `bluemeld`."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from sqlalchemy.orm import Session

from ...core.models import Membership, Organization, User, Workspace
from ...core.principal import load_user_principal
from ...core.security import hash_password
from ...firstrun.window import end_setup
from ..defaults import EXERCISE_LABELS, seed_org_defaults
from .common import Demo

DEMO_SLUG: Final = "demo"
PASSWORD: Final = "bluemeld"

# (display name, email, [(role, workspace slug or None for an organization role)], TLP clearance,
#  executor groups)
UserRow = tuple[str, str, list[tuple[str, str | None]], str, list[str]]

USERS: Final[list[UserRow]] = [
    ("Alice Hunter", "alice@demo.test", [("investigator", "blue-1")], "AMBER", []),
    ("Lee Park", "lee@demo.test", [("lead", "blue-1")], "AMBER", []),
    ("Bob Reyes", "bob@demo.test", [("lead", "blue-2")], "AMBER", []),
    ("Ivy Chen", "ivy@demo.test", [("intel", None)], "RED", []),
    ("Ian Walsh", "ian@demo.test", [("intel_lead", None)], "RED", []),
    ("Mara Okafor", "mara@demo.test", [("management", None)], "AMBER", []),
    ("Casey Stone", "casey@demo.test", [("management", None)], "RED", []),
    ("Gus Adams", "gus@demo.test", [("gold", None)], "AMBER", ["gold"]),
    ("Nora Diaz", "nora@demo.test", [("gold", None)], "AMBER", ["netops"]),
    ("Admin", "admin@demo.test", [("admin", None)], "RED", []),
]
# Who keeps the simpler board, as a new member starts (SPEC Part 9), so both views can be shown;
# everyone else shows the advanced tools.
SIMPLER_VIEW: Final = frozenset({"alice"})


def create_organization(db: Session) -> Organization:
    """The organization, as an exercise configures it, with the starter content every one gets.
    Making it ends the first-run setup, as making any organization does."""
    org = Organization(
        name="BlueMeld Demo (exercise configuration)",
        slug=DEMO_SLUG,
        labels_json=dict(EXERCISE_LABELS),
        coach_mode="training",
        model_policy="off",
        settings_json={"ioc_mode": "fusion_confirms", "network_model": "separate_enclaves"},
    )
    db.add(org)
    db.flush()
    seed_org_defaults(db, org)
    end_setup(db)
    return org


def create_people(db: Session, org: Organization) -> Demo:
    """The two blue teams and every account, with their principals."""
    ws = {
        "blue-1": Workspace(org_id=org.id, name="Blue team 1", slug="blue-1", code="BLUE1"),
        "blue-2": Workspace(org_id=org.id, name="Blue team 2", slug="blue-2", code="BLUE2"),
    }
    db.add_all(ws.values())
    db.flush()
    users = _users(db, org, ws)
    people = {k: load_user_principal(db, u) for k, u in users.items()}
    return Demo(org=org, ws=ws, users=users, people=people)


def _users(db: Session, org: Organization, ws: Mapping[str, Workspace]) -> dict[str, User]:
    out: dict[str, User] = {}
    for name, email, roles, tlp, groups in USERS:
        who = email.split("@", maxsplit=1)[0]
        u = User(
            org_id=org.id,
            display_name=name,
            email=email,
            password_hash=hash_password(PASSWORD),
            tlp_clearance=tlp,
            executor_groups=groups,
            show_advanced_tools=who not in SIMPLER_VIEW,
        )
        db.add(u)
        db.flush()
        for role, ws_slug in roles:
            db.add(Membership(user_id=u.id, org_id=org.id, workspace_id=ws[ws_slug].id if ws_slug else None, role=role))
        out[who] = u
    db.flush()
    return out
