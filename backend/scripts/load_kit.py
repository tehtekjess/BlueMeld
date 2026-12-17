"""What load_data.py and load_test.py share: the people of the load test (the demo organization's ten
and forty more), the boards load_data.py makes, and how a route is grouped in the results."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Final

DOMAIN: Final = "demo.test"
LEAD: Final = "lead"
GOLD: Final = "gold"
TEAM_AREA: Final = "team"
INTEL_AREA: Final = "intel"
TEAMS: Final = ("blue-1", "blue-2")
BOARDS_PER_TEAM: Final = 30
BOARD_TITLE: Final = "Load board {n:02d}"
# Each team's extra people, and the organization-wide extra people, by role.
TEAM_EXTRA: Final = {"investigator": 12, LEAD: 3}
ORG_EXTRA: Final = {"intel": 3, "intel_lead": 1, "management": 3, GOLD: 3}
EXECUTOR_GROUPS: Final = (GOLD, "netops")
WORKSPACE_ROLES: Final = frozenset({"investigator", LEAD})
INTEL_ROLES: Final = frozenset({"intel", "intel_lead"})
TEAM_CODES: Final = {"blue-1": "b1", "blue-2": "b2"}
# Every load account's email starts with this. They are made through the admin API, so their password
# meets the password policy (12 characters or more, not a common one); the demo accounts keep theirs.
LOAD_PREFIX: Final = "load-"
LOAD_PASSWORD: Final = "bluemeld-load-test"
DEMO_PASSWORD: Final = "bluemeld"
# Under uvicorn's own 5 s keep-alive, which releases up to 0.4.0 have (now `bluemeld/server.py`), so a
# request never goes out on a connection the server is just closing: a browser retries such a request,
# but httpx fails it ("Server disconnected").
KEEPALIVE_SECONDS: Final = 4.0

# A route's group in the results is its method and its path with every id replaced by `:id`.
_ID: Final = re.compile(r"(?<=/)(?:[a-z]+_[0-9A-Za-z]{10,}|\d+|T\d{4}(?:\.\d{3})?)(?=/|$)")


@dataclass(frozen=True)
class Person:
    """Someone the load test signs in as: their account, role, team (workspace slug, for team
    roles), TLP clearance and executor groups."""

    email: str
    name: str
    role: str
    team: str | None = None
    clearance: str = "AMBER"
    groups: tuple[str, ...] = ()

    @property
    def area(self) -> str:
        """Which part of BlueMeld they work in: team, intel, management, gold or admin."""
        if self.role in WORKSPACE_ROLES:
            return TEAM_AREA
        if self.role in INTEL_ROLES:
            return INTEL_AREA
        return self.role


DEMO_PEOPLE: Final = (
    Person(f"alice@{DOMAIN}", "Alice Hunter", "investigator", "blue-1"),
    Person(f"lee@{DOMAIN}", "Lee Park", "lead", "blue-1"),
    Person(f"bob@{DOMAIN}", "Bob Reyes", "lead", "blue-2"),
    Person(f"ivy@{DOMAIN}", "Ivy Chen", "intel", clearance="RED"),
    Person(f"ian@{DOMAIN}", "Ian Walsh", "intel_lead", clearance="RED"),
    Person(f"mara@{DOMAIN}", "Mara Okafor", "management"),
    Person(f"casey@{DOMAIN}", "Casey Stone", "management", clearance="RED"),
    Person(f"gus@{DOMAIN}", "Gus Adams", "gold", groups=("gold",)),
    Person(f"nora@{DOMAIN}", "Nora Diaz", "gold", groups=("netops",)),
    Person(f"admin@{DOMAIN}", "Admin", "admin", clearance="RED"),
)


def _load_people() -> tuple[Person, ...]:
    """The forty extra people load_data.py adds: fifteen per team, and Intel, Management and Gold."""
    people: list[Person] = []
    for team in TEAMS:
        for role, count in TEAM_EXTRA.items():
            for n in range(1, count + 1):
                code = TEAM_CODES[team]
                email = f"{LOAD_PREFIX}{code}-{role}-{n:02d}@{DOMAIN}"
                people.append(Person(email, f"Load {code} {role} {n}", role, team))
    for role, count in ORG_EXTRA.items():
        for n in range(1, count + 1):
            groups = (EXECUTOR_GROUPS[n % len(EXECUTOR_GROUPS)],) if role == GOLD else ()
            clearance = "RED" if role in INTEL_ROLES else "AMBER"
            email = f"{LOAD_PREFIX}{role}-{n:02d}@{DOMAIN}"
            people.append(Person(email, f"Load {role} {n}", role, None, clearance, groups))
    return tuple(people)


LOAD_PEOPLE: Final = _load_people()


def password_of(email: str) -> str:
    """The password of a demo or load account."""
    return LOAD_PASSWORD if email.startswith(LOAD_PREFIX) else DEMO_PASSWORD


EVERYONE: Final = DEMO_PEOPLE + LOAD_PEOPLE


def crowd(n: int) -> list[Person]:
    """`n` of everyone, in proportion to each area's share (the whole crowd is fifty): each area's
    people are spread evenly along the list, so any prefix of it is a fair mix."""
    by_area: dict[str, list[Person]] = {}
    for p in EVERYONE:
        by_area.setdefault(p.area, []).append(p)
    ranked = sorted(
        ((i + 0.5) / len(people), area, p) for area, people in by_area.items() for i, p in enumerate(people)
    )
    return [p for _, _, p in ranked][: max(0, n)]


def board_titles(team: str) -> list[str]:
    """The titles of the boards load_data.py makes on `team`'s workspace."""
    first = TEAMS.index(team) * BOARDS_PER_TEAM + 1
    return [BOARD_TITLE.format(n=n) for n in range(first, first + BOARDS_PER_TEAM)]


def route_group(method: str, path: str) -> str:
    """The results' name for a request: `GET /v1/investigations/:id/cards`."""
    return f"{method.upper()} {_ID.sub(':id', path.split('?', 1)[0])}"
