"""Property-based tests of scoring and ordering (SPEC.md 4.6, 4.7 and Part 1): deconfliction's
trigram similarity and its parity with PostgreSQL's pg_trgm, TLP clearance as a total order that
the API, the SQL filters and the live stream all apply alike, and adjacency's noise filter."""

from __future__ import annotations

import asyncio
from typing import Final, cast

import pytest
from hypothesis import HealthCheck, assume, given, settings
from hypothesis import strategies as st
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bluemeld.boards import adjacency
from bluemeld.boards.deconfliction import THRESHOLD, similarity, trigrams
from bluemeld.core.models import TLP_LEVELS
from bluemeld.core.principal import Principal
from bluemeld.core.scoping import tlp_allowed
from bluemeld.db import is_postgres
from bluemeld.realtime import Bus

from small_org import SmallOrg

PROPERTY: Final = settings(deadline=None, max_examples=300, derandomize=True, database=None)

# ---- deconfliction: trigram similarity ----------------------------------------------------

# Text as titles are written: ASCII, accented Latin, Turkish, Greek, Cyrillic, Chinese, Japanese,
# Korean and Arabic letters, digits and other numbers, separators and odd spaces.
TITLE_CHARS: Final = (
    "abcxyzABCXYZ0129 -_.,/:;'\"()\t\n"
    "éÉüÜßçñøåæ"
    "ŞşİıĞğ"
    "αβγΣσςΩ"
    "фишнгкаФИШ"
    "北京攻击あいう한국مرحب"
    "²½Ⅻ٣٤"
    "  "
)
TITLES: Final = st.text(alphabet=TITLE_CHARS, max_size=40)
WORDS: Final = st.lists(st.text(alphabet="abcxyzβγфиш北京", min_size=1, max_size=6), min_size=1, max_size=5)


@pytest.mark.unit
@PROPERTY
@given(a=TITLES, b=TITLES)
def test_similarity_is_symmetric_and_between_zero_and_one(a, b):
    score = similarity(a, b)

    assert score == similarity(b, a)  # pylint: disable=arguments-out-of-order  # the swap is the property
    assert 0.0 <= score <= 1.0


@pytest.mark.unit
@PROPERTY
@given(a=TITLES)
def test_a_text_with_a_word_is_wholly_similar_to_itself(a):
    assume(trigrams(a))

    assert similarity(a, a) == 1.0


@pytest.mark.unit
@PROPERTY
@given(a=st.text(alphabet=" -_.,/:;'\"()\t\n²½ ", max_size=20), b=TITLES)
def test_a_text_without_words_matches_nothing(a, b):
    assert similarity(a, b) == 0.0


@pytest.mark.unit
@PROPERTY
@given(words=WORDS, b=TITLES)
def test_word_order_and_separators_do_not_change_the_score(words, b):
    assert similarity(" ".join(words), b) == similarity(" -- ".join(reversed(words)), b)


@pytest.mark.unit
@PROPERTY
@given(a=st.text(alphabet="abcxyzABCXYZ0129 -.", max_size=30), b=TITLES)
def test_case_does_not_change_the_score(a, b):
    assert similarity(a.upper(), b) == similarity(a.lower(), b)


# Scores PostgreSQL 16's pg_trgm gives (postgres:16-alpine, en_US.utf8), as the port must.
@pytest.mark.regression
@pytest.mark.parametrize(
    ("a", "b", "pg_trgm"),
    [
        ("Фишинг кампания", "Фишинг кампания", 1.0),
        ("Фишинг кампания", "фишинговая кампания", 5 / 7),
        ("北京 攻击", "北京 攻击", 1.0),
        ("İSTANBUL", "istanbul", 1.0),
        ("ŞAHİN", "şahin", 1.0),
        ("ΟΔΥΣΣΕΥΣ", "οδυσσευσ", 1.0),
        ("Ⅻ test", "XII test", 5 / 11),
        ("٣٤ test", "34 test", 5 / 11),
        ("abc²", "abc2", 0.5),
        ("naïve beacon", "naive beacon", 0.625),
    ],
)
def test_similarity_reads_words_in_every_script_as_pg_trgm_does(a, b, pg_trgm):
    """Regression: the port split words on ASCII letters and digits only, so on SQLite a
    Cyrillic or Chinese title matched nothing (0.0) where PostgreSQL scored it 1.0, and İ, Ş and
    a final Σ lowered differently."""
    assert similarity(a, b) == pytest.approx(pg_trgm, abs=1e-6)


@settings(PROPERTY, suppress_health_check=[HealthCheck.function_scoped_fixture])  # the test only reads
@given(a=TITLES, b=TITLES)
def test_similarity_agrees_with_pg_trgm(db, a, b):
    """On PostgreSQL (BLUEMELD_TEST_DATABASE_URL), the port gives pg_trgm's own scores."""
    if not is_postgres(db):
        pytest.skip("needs PostgreSQL: pg_trgm is the reference")

    assert similarity(a, b) == pytest.approx(db.scalar(select(func.similarity(a, b))), abs=1e-6)


@pytest.mark.regression
def test_a_board_exactly_at_the_similarity_threshold_is_a_match(app, db):
    """Regression: PostgreSQL compared pg_trgm's single-precision score with the double 0.35, so a
    board scoring exactly 0.35 was no match there, while SQLite listed it."""
    org = SmallOrg(app, db)
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})

    matches = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/investigations/deconflict", json={"title": "Beacon from staging"}
    )

    assert [(m["investigation"]["title"], m["similarity"], m["reason"]) for m in matches] == [
        ("Beacon", THRESHOLD, "text")
    ]


# ---- TLP clearance ------------------------------------------------------------------------

# TLP 2.0's levels, and TLP 1.0's WHITE, which reads as CLEAR.
MARKINGS: Final = st.sampled_from([*TLP_LEVELS, "WHITE"])
LEVELS: Final = st.sampled_from(TLP_LEVELS)


def cleared(clearance: str) -> Principal:
    """Someone in Management with this clearance."""
    return Principal(kind="user", id="usr_mgmt", org_id="org_1", name="Mona", tlp_clearance=clearance)


@pytest.mark.unit
@PROPERTY
@given(a=LEVELS, b=LEVELS)
def test_clearances_are_totally_ordered(a, b):
    assert cleared(a).cleared_for(b) or cleared(b).cleared_for(a)
    assert (cleared(a).cleared_for(b) and cleared(b).cleared_for(a)) == (a == b)


@pytest.mark.unit
@PROPERTY
@given(a=LEVELS, b=LEVELS, c=MARKINGS)
def test_clearance_is_transitive(a, b, c):
    assume(cleared(a).cleared_for(b) and cleared(b).cleared_for(c))

    assert cleared(a).cleared_for(c)


@pytest.mark.unit
@PROPERTY
@given(pair=st.lists(LEVELS, min_size=2, max_size=2), marking=MARKINGS)
def test_a_higher_clearance_reaches_all_a_lower_one_does(pair, marking):
    low, high = sorted(pair, key=TLP_LEVELS.index)

    assert not cleared(low).cleared_for(marking) or cleared(high).cleared_for(marking)


@pytest.mark.unit
@PROPERTY
@given(clearance=LEVELS)
def test_the_sql_filter_allows_exactly_the_markings_a_clearance_reaches(clearance):
    p = cleared(clearance)

    assert set(tlp_allowed(p)) == {m for m in [*TLP_LEVELS, "WHITE"] if p.cleared_for(m)}


async def _delivered(clearance: str, marking: str) -> bool:
    """Whether a message marked `marking` reaches a live stream filtered at `clearance`."""
    bus = Bus()
    sub = bus.subscribe({"mgmt"}, clearance=clearance)
    bus.broadcast("mgmt", {"type": "versions", "version_id": "ver_1", "tlp": marking})
    await asyncio.sleep(0)
    return not sub.queue.empty()


@pytest.mark.unit
@PROPERTY
@given(clearance=LEVELS, marking=MARKINGS)
def test_the_live_stream_delivers_a_marked_message_exactly_to_those_cleared(clearance, marking):
    assert asyncio.run(_delivered(clearance, marking)) == cleared(clearance).cleared_for(marking)


# ---- adjacency: noise ---------------------------------------------------------------------


class _NoCommonObservables:
    """A session in which no observable is marked common: the database boundary of
    `adjacency.noisy_observables`, which looks up only that."""

    def scalars(self, _statement: object) -> _NoCommonObservables:
        return self

    @staticmethod
    def all() -> list[str]:
        return []


NO_COMMON: Final = cast(Session, _NoCommonObservables())
OBSERVABLE: Final = "obs_vpn_ip"


@pytest.mark.unit
@PROPERTY
@given(boards=st.integers(min_value=1, max_value=40), open_count=st.integers(min_value=0, max_value=200))
def test_an_observable_is_noise_on_four_boards_over_a_quarter_of_the_open_ones(boards, open_count):
    obs_by_inv = {f"inv_{i}": {OBSERVABLE} for i in range(boards)}

    noisy = OBSERVABLE in adjacency.noisy_observables(NO_COMMON, obs_by_inv, open_count)

    assert noisy == (boards >= 4 and 4 * boards > open_count)


OBS_BY_INV: Final = st.dictionaries(
    st.sampled_from([f"inv_{i}" for i in range(12)]), st.sets(st.sampled_from(["obs_a", "obs_b", "obs_c"]))
)


@pytest.mark.unit
@PROPERTY
@given(obs_by_inv=OBS_BY_INV, open_count=st.integers(min_value=0, max_value=30))
def test_noise_grows_with_the_boards_that_share_a_value_and_shrinks_with_open_boards(obs_by_inv, open_count):
    noisy = adjacency.noisy_observables(NO_COMMON, obs_by_inv, open_count)

    with_one_more_board = {**obs_by_inv, "inv_new": {"obs_a", "obs_b", "obs_c"}}

    assert noisy <= adjacency.noisy_observables(NO_COMMON, with_one_more_board, open_count)
    assert adjacency.noisy_observables(NO_COMMON, obs_by_inv, open_count + 1) <= noisy


@pytest.mark.regression
def test_an_observable_on_four_boards_is_noise_when_no_board_is_open():
    """Regression: with every board closed (no open board to take a share of), an observable on
    four or more boards stopped being noise, while with one open board it was."""
    obs_by_inv = {f"inv_{i}": {OBSERVABLE} for i in range(4)}

    assert adjacency.noisy_observables(NO_COMMON, obs_by_inv, 0) == {OBSERVABLE}


NOISE_BOARDS: Final = 4
CLOSED_BOARDS: Final = 12


@pytest.mark.regression
def test_an_observable_adjacency_ignores_as_noise_posts_no_overlap_card(app, db):
    """Regression: overlap cards took the share of noise over every live board, closed ones
    included, while adjacency took it over the open boards; with many closed boards a value on
    every open board was noise for adjacency but still announced an overlap."""
    org = SmallOrg(app, db)
    boards = f"/v1/workspaces/{org.ws_id}/investigations"
    for n in range(CLOSED_BOARDS):
        closed = org.lead.ok("post", boards, json={"title": f"Old phishing wave {n}"})["investigation"]["id"]
        org.lead.ok("post", f"/v1/investigations/{closed}/close", json={"reason": "Done"})
    sharing = [
        org.lead.ok("post", boards, json={"title": f"VPN logons {n}"})["investigation"]["id"]
        for n in range(NOISE_BOARDS)
    ]
    for inv in sharing:
        org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "198.51.100.7"})

    cards = org.lead.ok("get", f"/v1/investigations/{sharing[-1]}/cards")
    adjacent = org.lead.ok("get", f"/v1/investigations/{sharing[-1]}/adjacent")

    assert adjacent == []
    assert [c["body"] for c in cards if c["meta"].get("type") == "deconfliction"] == []
