"""Property-based tests of the replay keyframe compiler (`reports/keyframes.py`, `keyframe_steps.py`).

The timelines and maps are generated, so the properties hold for any events, not only the
examples in test_keyframes.py: every event is played exactly once, in time order; the clock and
the node states only move forward; every animation lands on a node the document draws. The
frontend's `shared/replay/engine.props.test.ts` checks the player against the same contract.
"""

from __future__ import annotations

import json
import random
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from hypothesis import example, given, settings
from hypothesis import strategies as st

from bluemeld.boards.models import EventKind
from bluemeld.environment.models import SYSTEM_STATE_RANK, Band, SystemState
from bluemeld.reports.constants import AnimationStyle, AnimationType
from bluemeld.reports.keyframe_steps import COMPROMISING_TACTICS, parse_time
from bluemeld.reports.keyframes import (
    MAX_EVENTS_UNCLUSTERED,
    UNKNOWN_DEST,
    UNKNOWN_ORIGIN,
    compile_keyframes,
    default_cluster_window,
)

FAST = settings(deadline=None, max_examples=150, derandomize=True, database=None)
DEEP = settings(deadline=None, max_examples=800, derandomize=True, database=None)

T0 = datetime(2026, 9, 21, 12, 0, tzinfo=timezone.utc)
SCOPE = {"kind": "investigation", "id": "inv_1"}
NOT_SHOWN = "sys_not_on_map"
TACTICS = (None, "discovery", "command-and-control", *sorted(COMPROMISING_TACTICS))
# Offsets an item's time may be written in: the same instant can arrive as `Z` or `+02:00`.
ZONES = (timezone.utc, timezone(timedelta(hours=2)), timezone(timedelta(hours=-5)))


def _iso(t: datetime) -> str:
    return t.isoformat().replace("+00:00", "Z")


@st.composite
def maps(draw: st.DrawFn) -> dict[str, Any]:
    """A map context: one to six systems in random bands, with an alias merged into the first."""
    bands = draw(st.lists(st.sampled_from([Band.RED, Band.GREY, Band.BLUE]), min_size=1, max_size=6))
    nodes = [{"id": f"sys_{i}", "label": f"SYS-{i}", "band": b, "x": 0.1, "y": 0.9} for i, b in enumerate(bands)]
    return {"nodes": nodes, "canonical": {"sys_alias": "sys_0"}, "subnets": [], "edges": []}


def _system_ids(ctx: Mapping[str, Any]) -> list[str | None]:
    return [None, NOT_SHOWN, "sys_alias", *(n["id"] for n in ctx["nodes"])]


@st.composite
def times(draw: st.DrawFn) -> str | None:
    """An item's time, or None: few distinct instants (so ties and windows happen), some with a
    fraction of a second, written in one of several offsets."""
    if draw(st.booleans()) and draw(st.booleans()):
        return None
    seconds = draw(st.sampled_from([0, 0, 30, 59.5, 60, 299, 300, 301, 600, 3600, 86400 + 0.25]))
    return _iso((T0 + timedelta(seconds=seconds)).astimezone(draw(st.sampled_from(ZONES))))


@st.composite
def timelines(draw: st.DrawFn, ctx: Mapping[str, Any], max_size: int = 25) -> list[dict[str, Any]]:
    """Events (as `reports.assemble.event_dict` shapes them) on the map `ctx`, with unique ids."""
    ids = _system_ids(ctx)
    n = draw(st.integers(min_value=0, max_value=max_size))
    items = []
    for i in range(n):
        items.append(
            {
                "id": f"evt_{i:03d}",
                "occurred_at": draw(times()),
                "kind": draw(st.sampled_from(list(EventKind))),
                "tactic": draw(st.sampled_from(TACTICS)),
                "source_system_id": draw(st.sampled_from(ids)),
                "target_system_id": draw(st.sampled_from(ids)),
                "affected_system_ids": draw(st.lists(st.sampled_from(ids[1:]), max_size=2)),
                "description_management": f"management {i}",
                "description_analyst": f"analyst {i}",
                "evidence_ids": [],
                "created_at": draw(st.sampled_from([None, "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"])),
            }
        )
    return items


@st.composite
def replays(draw: st.DrawFn) -> tuple[dict[str, Any], list[dict[str, Any]], int | None]:
    ctx = draw(maps())
    window = draw(st.sampled_from([None, None, -5, 0, 1, 60, 300, 1000]))
    return ctx, draw(timelines(ctx)), window


def _compile(ctx: Mapping[str, Any], timeline: Sequence[Mapping[str, Any]], window: int | None) -> dict[str, Any]:
    return compile_keyframes(ctx, timeline, SCOPE, cluster_window_s=window)


def _timed(steps: Sequence[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    return [s for s in steps if s["t"] is not None]


def _times_of(timeline: Sequence[Mapping[str, Any]]) -> dict[str, datetime]:
    """Each timed event's time, by id."""
    return {e["id"]: t for e in timeline if (t := parse_time(e["occurred_at"])) is not None}


def _time(text: str | None) -> datetime:
    """A timed step's time."""
    t = parse_time(text)
    assert t is not None
    return t


@pytest.mark.unit
@FAST
@given(replays())
def test_every_event_is_played_exactly_once(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    played = [e for s in kf["steps"] for e in s["events"]]
    assert sorted(played) == sorted(e["id"] for e in timeline)
    assert [s["index"] for s in kf["steps"]] == list(range(1, len(kf["steps"]) + 1))
    assert all(s["card"]["event_count"] == len(s["events"]) >= 1 for s in kf["steps"])


@pytest.mark.unit
@FAST
@given(replays())
def test_steps_play_in_time_order_with_unknown_times_last(replay):
    ctx, timeline, window = replay
    when = _times_of(timeline)

    kf = _compile(ctx, timeline, window)

    n_timed = len(_timed(kf["steps"]))
    timed = [s["events"] for s in kf["steps"][:n_timed]]
    untimed = [s["events"] for s in kf["steps"][n_timed:]]
    assert all(e in when for events in timed for e in events)
    assert all(len(events) == 1 and events[0] not in when for events in untimed)
    ordered = [[when[e] for e in events] for events in timed]
    assert all(max(a) <= min(b) for a, b in zip(ordered, ordered[1:]))


@pytest.mark.unit
@FAST
@given(replays())
def test_a_step_holds_the_events_within_the_window_of_its_first(replay):
    ctx, timeline, window = replay
    when = _times_of(timeline)

    kf = _compile(ctx, timeline, window)

    w = kf["cluster_window_s"]
    starts = [_time(s["t"]) for s in _timed(kf["steps"])]
    spans = [[when[e] - start for e in s["events"]] for s, start in zip(_timed(kf["steps"]), starts)]
    assert all(timedelta(0) <= d <= timedelta(seconds=w) for span in spans for d in span)
    gaps = [b - a for a, b in zip(starts, starts[1:])]
    assert all(g > timedelta(seconds=w) for g in gaps)  # a step starts only when the window has passed


@pytest.mark.unit
@FAST
@given(replays())
def test_the_clock_only_moves_forward(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    elapsed = [s["elapsed_s"] for s in kf["steps"]]
    timed = [e for e in elapsed if e is not None]
    assert elapsed == timed + [None] * (len(elapsed) - len(timed))
    assert timed == sorted(timed)
    assert timed[:1] in ([], [0])
    assert all(isinstance(e, int) and 0 <= e <= kf["total_elapsed_s"] for e in timed)
    assert (kf["total_elapsed_s"] is None) == (not timed)
    assert all(s["card"]["time_unknown"] == (s["t"] is None) for s in kf["steps"])


@pytest.mark.unit
@FAST
@given(replays())
def test_a_node_state_goes_back_only_when_a_contained_system_is_active_again(replay):
    """Every other change is upwards; that one goes to compromised, at a known time after the containment."""
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    before: dict[str, str] = {}
    contained_at: dict[str, datetime | None] = {}
    for s in kf["steps"]:
        after, now = s["node_states"], parse_time(s["t"])
        assert set(before) <= set(after)
        for n, was in before.items():
            if SYSTEM_STATE_RANK[after[n]] < SYSTEM_STATE_RANK[was]:
                assert (was, after[n]) == (SystemState.CONTAINED, SystemState.COMPROMISED)
                since = contained_at[n]
                assert now is not None and since is not None and now > since
        for n, state in after.items():
            if state == SystemState.CONTAINED and before.get(n) != SystemState.CONTAINED:
                contained_at[n] = now
        before = after


@pytest.mark.unit
@FAST
@given(replays())
def test_every_animation_lands_on_a_node_the_document_draws(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    drawn = {n["id"] for n in kf["nodes"]}
    touched = {
        n for s in kf["steps"] for a in s["animations"] for n in (a.get("from"), a.get("to"), a.get("node")) if n
    }
    assert touched <= drawn
    assert (UNKNOWN_ORIGIN in drawn) == (UNKNOWN_ORIGIN in touched)
    assert (UNKNOWN_DEST in drawn) == (UNKNOWN_DEST in touched)
    assert all(set(s["node_states"]) <= drawn for s in kf["steps"])
    assert all(a["type"] in (AnimationType.EDGE, AnimationType.PULSE) for s in kf["steps"] for a in s["animations"])


@pytest.mark.unit
@FAST
@given(replays())
def test_first_contact_is_the_one_step_drawn_as_first_contact(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    firsts = [s["index"] for s in kf["steps"] for a in s["animations"] if a["style"] == AnimationStyle.FIRST_CONTACT]
    assert firsts == ([kf["first_contact_step"]] if kf["first_contact_step"] is not None else [])


@pytest.mark.unit
@FAST
@given(replays())
def test_the_camera_follows_this_step_and_the_previous_one(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    involved = [
        {n for a in s["animations"] for n in (a.get("from"), a.get("to"), a.get("node")) if n} for s in kf["steps"]
    ]
    for i, s in enumerate(kf["steps"]):
        fit = set(s["camera"]["fit"])
        assert involved[i] <= fit <= involved[i] | (involved[i - 1] if i else set())
        assert len(fit) == len(s["camera"]["fit"])


MERGED = (
    {
        "nodes": [
            {"id": "sys_0", "label": "FS-01", "band": Band.BLUE},
            {"id": "sys_1", "label": "WKS-FIN-07", "band": Band.BLUE},
        ],
        "canonical": {"sys_alias": "sys_0"},
    },
    [
        {
            "id": "evt_000",
            "occurred_at": "2026-09-21T12:00:00Z",
            "kind": EventKind.MOVEMENT,
            "source_system_id": "sys_1",
            "target_system_id": "sys_alias",
        }
    ],
    None,
)


@pytest.mark.regression
@FAST
@given(replays())
@example(MERGED)
def test_a_step_card_names_the_systems_its_animation_draws(replay):
    """Regression: an event on a system merged into another was titled "?" (for example
    "Connection: ? → SYS-1") although the replay drew it on the surviving system."""
    ctx, timeline, window = replay
    canonical = {**ctx["canonical"], **{n["id"]: n["id"] for n in ctx["nodes"]}}
    labels = {n["id"]: n["label"] for n in ctx["nodes"]}
    by_id = {e["id"]: e for e in timeline}

    kf = _compile(ctx, timeline, window)

    singles = [(s, by_id[s["events"][0]]) for s in kf["steps"] if len(s["events"]) == 1]
    for s, e in singles:
        ends = [canonical.get(e[k] or "") for k in ("source_system_id", "target_system_id")]
        named = [labels[c] for c in ends if c]
        assert all(label in s["card"]["title"] for label in named), (s["card"]["title"], named)
        assert "?" not in s["card"]["title"] or NOT_SHOWN in (e["source_system_id"], e["target_system_id"])


@pytest.mark.unit
@FAST
@given(replays(), st.randoms(use_true_random=False))
def test_the_order_the_timeline_arrives_in_does_not_matter(replay, rnd: random.Random):
    ctx, timeline, window = replay
    for i, e in enumerate(timeline):  # distinct (time, created_at) keys, so time order is total
        e["created_at"] = f"2026-01-01T00:00:{i:02d}Z"
    shuffled = list(timeline)
    rnd.shuffle(shuffled)
    timed = [e for e in shuffled if e["occurred_at"]]
    untimed = [e for e in timeline if not e["occurred_at"]]  # unknown times keep their order

    a = _compile(ctx, timeline, window)
    b = _compile(ctx, timed + untimed, window)

    a.pop("generated_at")
    b.pop("generated_at")
    assert a == b


@pytest.mark.unit
@FAST
@given(replays())
def test_the_document_is_json(replay):
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    assert json.loads(json.dumps(kf)) == kf


@pytest.mark.unit
@FAST
@given(st.integers(min_value=0, max_value=5000), st.one_of(st.none(), st.integers(min_value=-1000, max_value=5000)))
def test_the_step_window_follows_the_clustering_rule(n_events, configured):
    window = default_cluster_window(n_events, configured)

    assert window >= 0
    if n_events > MAX_EVENTS_UNCLUSTERED:
        assert window >= max(300, configured or 0)
    elif configured is not None:
        assert window == max(0, configured)


JSON_VALUES = st.recursive(
    st.none() | st.booleans() | st.integers() | st.floats() | st.text(max_size=5),
    lambda inner: st.lists(inner, max_size=2) | st.dictionaries(st.text(max_size=2), inner, max_size=2),
    max_leaves=4,
)


@st.composite
def short_replays(draw: st.DrawFn) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ctx = draw(maps())
    return ctx, draw(timelines(ctx, max_size=5))


@pytest.mark.regression
@FAST
@given(short_replays(), JSON_VALUES)
def test_a_cluster_window_setting_that_is_no_whole_number_is_ignored(replay, setting: Any):
    """Regression: the organization setting `replay_cluster_window_s` is free-form JSON, and a
    value such as "300" made every replay and every new version fail with a server error."""
    ctx, timeline = replay
    whole = setting if isinstance(setting, int) and not isinstance(setting, bool) else None

    kf = compile_keyframes(ctx, timeline, SCOPE, cluster_window_s=setting)

    assert kf["cluster_window_s"] == default_cluster_window(len(timeline), whole)
    assert json.loads(json.dumps(kf, allow_nan=False)) == kf


@pytest.mark.unit
@pytest.mark.slow
@DEEP
@given(replays())
def test_deep_run_of_the_compiler_invariants(replay):
    """The cheap invariants above, on many more timelines."""
    ctx, timeline, window = replay

    kf = _compile(ctx, timeline, window)

    assert sorted(e for s in kf["steps"] for e in s["events"]) == sorted(e["id"] for e in timeline)
    timed = [s["elapsed_s"] for s in kf["steps"] if s["elapsed_s"] is not None]
    assert timed == sorted(timed)
    firsts = [s["index"] for s in kf["steps"] for a in s["animations"] if a["style"] == AnimationStyle.FIRST_CONTACT]
    assert firsts == ([kf["first_contact_step"]] if kf["first_contact_step"] is not None else [])
