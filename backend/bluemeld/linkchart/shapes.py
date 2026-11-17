"""Response shapes of the link chart: the chart itself, campaigns, and questions.

They live apart from the modules that build them (`service` and its parts, `campaigns`,
`questions`, the router) because all of those use them, and `models` stores `QuestionSource`."""

from __future__ import annotations

from typing import Literal

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import NotRequired, TypedDict

# ---- the chart ----------------------------------------------------------------------------


class ChartRange(TypedDict):
    """When the chart's first board opened and its last activity happened."""

    first: str | None
    last: str | None


class ChartActor(TypedDict):
    id: str
    name: str
    is_default: bool


class TTPEntry(TypedDict):
    """What the chart says about a TTP report on a board."""

    id: str
    key: str
    attack_id: str | None
    technique: str | None
    tactic: str | None
    status: str


class ChartTTP(TTPEntry):
    """A TTP report on a board as the chart loads it, with its suspected actor's id."""

    threat_actor_id: str | None


class BoardTTP(TTPEntry):
    """A TTP report on a board as the chart sends it: the suspected actor itself, not its id."""

    threat_actor: ChartActor | None


class BoardIOC(TypedDict):
    """An IOC only this board has: listed on the board, not drawn."""

    id: str
    type: str
    value: str
    ioc: str


class ChartBoard(TypedDict):
    """A board on the chart: its status and theory at the chart's moment, its TTP reports, and
    the IOCs only it has."""

    id: str
    number: int
    title: str
    status: str
    origin: str
    opened_at: str
    opened_by: str | None
    last_activity_at: str
    closed_at: str | None
    theory: str
    theory_source: Literal["assessment", "hypothesis"] | None
    confidence: str | None
    ttps: list[BoardTTP]
    iocs_here: list[BoardIOC]


class ChartObservable(TypedDict):
    id: str
    type: str
    subtype: str | None
    value: str
    ioc: str
    first_seen: str
    boards: int


class ChartEdge(TypedDict):
    """How one board saw one observable."""

    board: str
    observable: str
    role: str
    since: str


# `from` is a keyword, so these two use the functional syntax.
ChartRelation = TypedDict("ChartRelation", {"from": str, "to": str, "verb": str, "label": str})
ChartLink = TypedDict(
    "ChartLink",
    {"id": int, "from": str, "to": str, "relation": str, "note": str, "by": str | None, "since": str},
)


class ChartSuggestion(TypedDict):
    """A board mentions an observable another board tagged, but hasn't tagged it itself."""

    id: str
    investigation_id: str
    observable_id: str
    card_id: str
    reason: str


class IOCCandidate(TypedDict):
    id: str
    type: str
    value: str
    board_ids: list[str]


class ChartGroup(TypedDict):
    """A connected group of boards, attached to the campaign that shares most of its boards."""

    board_ids: list[str]
    observable_ids: list[str]
    campaign_id: str | None
    also: list[str]  # other campaigns that now fall in this group
    id: str
    closed: bool
    new_since_closed: list[str]


class ChartPoint(TypedDict):
    x: float
    y: float


class AnchorCount(TypedDict):
    open: int
    total: int


class CampaignDraftOut(TypedDict):
    text: str
    board_ids: list[str]
    at: str | None
    source: str | None
    pending: bool


class CampaignAuthorOut(TypedDict):
    """Who wrote part of a campaign, and for which cell (the team, or the Intel cell)."""

    name: str | None
    cell: str


class CampaignOut(TypedDict):
    """A candidate campaign with its theory and the assistant's latest draft."""

    id: str
    name: str
    confidence: str
    threat_actor: ChartActor | None
    threat_actor_id: str | None
    status: Literal["open", "closed"]
    closed_at: str | None
    board_ids: list[str]
    theory_mode: str
    theory_text: str
    draft: CampaignDraftOut
    created_by: CampaignAuthorOut  # who named it: someone of the team, or of the Intel cell
    theory_by: CampaignAuthorOut | None  # who wrote the theory by hand; none for the assistant's or unknown
    created_at: str
    updated_at: str


class Chart(TypedDict):
    """The team's link chart, now or as it stood at `at`."""

    at: str | None
    range: ChartRange
    boards: list[ChartBoard]
    observables: list[ChartObservable]
    edges: list[ChartEdge]
    relations: list[ChartRelation]
    links: list[ChartLink]
    suggestions: list[ChartSuggestion]
    ioc_candidates: list[IOCCandidate]
    groups: list[ChartGroup]
    campaigns: list[CampaignOut]
    questions: dict[str, AnchorCount]  # by anchor, "investigation:inv_…"
    positions: dict[str, ChartPoint]  # by node id


# ---- questions ----------------------------------------------------------------------------


class QuestionAnchorOut(TypedDict):
    kind: str
    id: str
    label: str


class QuestionAskerOut(TypedDict):
    id: str | None
    name: str
    cell: str


class QuestionAnswererOut(TypedDict):
    id: str
    name: str
    cell: str | None


class QuestionForOut(TypedDict):
    kind: str
    user_id: str | None
    name: str | None


class QuestionEvidenceOut(TypedDict):
    id: str
    caption: str
    investigation_id: str | None


class QuestionWorkspaceOut(TypedDict):
    id: str
    name: str | None


class QuestionSource(TypedDict, total=False):
    """Where a question came from (stored on the question): empty, or the returned TTP report it
    was raised on."""

    type: Literal["review"]
    review_id: str
    ttp_report_id: str
    key: str


QuestionOut = TypedDict(
    "QuestionOut",
    {
        "id": str,
        "anchor": QuestionAnchorOut,
        "text": str,
        "asked_by": QuestionAskerOut,
        "source": QuestionSource,
        "for": QuestionForOut,
        "status": str,
        "answer": str,
        "evidence": list[QuestionEvidenceOut],
        "answered_by": QuestionAnswererOut | None,
        "answered_at": str | None,
        "created_at": str,
        "batch_id": str | None,  # shared by the questions the Intel cell asked several teams at once
        "batch_size": int | None,  # how many teams the batch asked
        "requirement_id": str | None,  # the requirement it is filed under
        "workspace": NotRequired[QuestionWorkspaceOut],  # in the Fusion cell's cross-team list
    },
)


class PersonOut(TypedDict):
    """Someone a question can be for."""

    id: str
    name: str
    cell: Literal["team", "intel"]


class ReturnedQuestionOut(TypedDict):
    text: str
    added: bool  # already a question on the chart


class ReturnedReviewOut(TypedDict):
    """A returned TTP report's questions, from one review."""

    review_id: str
    ttp_report_id: str
    investigation_id: str
    key: str
    stage: str
    by: str | None
    at: str | None
    questions: list[ReturnedQuestionOut]
