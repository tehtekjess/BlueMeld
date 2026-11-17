"""Races the platform answers for every feature: a write a unique key refuses, the organization's
settings saved at the same instant, a change under way as the incident is archived, and two workers
(two API processes, or the standalone worker beside one) running a round at the same instant: jobs,
the outbox fan-out and webhook deliveries.

The request races hold both requests together just past their checks (`helpers.held_together`).
The worker races let a rival round land between a round's look for due work and its claim
(`helpers.RivalFirst`), as two worker threads would.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from functools import partial
from http import HTTPStatus

import httpx
import pytest
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.admin import settings as org_settings
from bluemeld.boards import service as board_service
from bluemeld.boards.models import Card
from bluemeld.core import teams
from bluemeld.core.principal import ARCHIVED_MESSAGE
from bluemeld.core.unique import SAVED_MEANWHILE
from bluemeld.db import as_utc, new_session, utcnow
from bluemeld.incident import archive as archive_service
from bluemeld.integrations import webhooks
from bluemeld.integrations.models import Job, Outbox, WebhookDelivery
from bluemeld.integrations.outbox import enqueue

from agents_testkit import other_team
from conftest import Demo, UserClient
from helpers import RivalFirst, at_once, held_together, new_board, outcomes, tab

pytestmark = pytest.mark.regression


# ---- requests -------------------------------------------------------------------------------


def test_a_unique_key_that_refuses_a_write_made_at_the_same_instant_is_a_conflict(app, demo, client_for, monkeypatch):
    """Regression: two admins adding the same team at the same instant both passed the check for
    its slug; the second failed with a 500 on the unique key instead of a 409 that says why. Any
    write a unique key refuses is answered this way (`app.unique_conflict`)."""
    admin = client_for("admin")
    tabs = [tab(app, admin), tab(app, admin)]

    with held_together(monkeypatch, [(teams, "suggest_code")], len(tabs)):
        responses = at_once([partial(c.post, "/v1/admin/workspaces", json={"name": "Red team"}) for c in tabs])

    assert sorted(outcomes(responses)) == [(HTTPStatus.CREATED, None), (HTTPStatus.CONFLICT, SAVED_MEANWHILE)]
    assert [w["name"] for w in admin.ok("get", "/v1/admin/workspaces")].count("Red team") == 1


def test_two_admins_changing_different_settings_at_the_same_instant_keep_both(app, demo, client_for, monkeypatch):
    """Regression: the organization's settings are one JSON column; two admins changing different
    settings at the same instant each wrote back the settings as they had read them, so the
    change saved first was lost."""
    admin = client_for("admin")
    before = admin.ok("get", "/v1/admin/organization")["settings"]
    changes = [{"ioc_mode": "review_cell"}, {"network_model": "shared_network"}]
    sends = [partial(tab(app, admin).put, "/v1/admin/organization", json={"settings": ch}) for ch in changes]

    with held_together(monkeypatch, [(org_settings, "_apply_settings")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    after = admin.ok("get", "/v1/admin/organization")["settings"]
    assert after == {**before, "ioc_mode": "review_cell", "network_model": "shared_network"}


def _cards_saved_after(db: Session, inv_id: str, at: str) -> int:
    """How many of the board's cards were saved after the time `at` (ISO 8601, as the API writes it)."""
    db.expire_all()
    since = as_utc(datetime.fromisoformat(at))
    later = select(func.count()).select_from(Card).where(Card.investigation_id == inv_id, Card.created_at > since)
    return db.scalar(later) or 0


def test_a_change_under_way_as_the_incident_is_archived_is_refused(app, db, monkeypatch):
    """Regression: archiving was checked only as a request began, so a card posted at the instant an
    admin archived the incident was saved after it. The request's commit checks again (SPEC 2.20)."""
    team = other_team(app, db)
    board = new_board(team.lead, team.ws_id, complete=False)
    archiving = RivalFirst(board_service.post_card, partial(team.admin.ok, "post", "/v1/admin/organization/archive"))
    monkeypatch.setattr(board_service, "post_card", archiving)

    r = team.lead.post(f"/v1/investigations/{board['id']}/cards", json={"body": "One more thing"})

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.CONFLICT, ARCHIVED_MESSAGE)
    assert archiving.rival_response["archived_at"]
    assert len(team.lead.ok("get", f"/v1/investigations/{board['id']}/cards")) == 1


def test_a_change_and_archiving_at_the_same_instant_never_save_the_change_after_it(app, db, monkeypatch):
    """Regression: a card posted at the same instant as the incident was archived could be saved after
    the archive. Now the card is saved before the archive, or refused."""
    team = other_team(app, db)
    board = new_board(team.lead, team.ws_id, complete=False)
    sends = [
        partial(tab(app, team.lead).post, f"/v1/investigations/{board['id']}/cards", json={"body": "Late note"}),
        partial(tab(app, team.admin).post, "/v1/admin/organization/archive"),
    ]

    with held_together(monkeypatch, [(board_service, "post_card"), (archive_service, "lock_and_reload")], len(sends)):
        card, archived = at_once(sends)

    assert archived.status_code == HTTPStatus.OK
    assert card.status_code in {HTTPStatus.CREATED, HTTPStatus.CONFLICT}
    assert _cards_saved_after(db, board["id"], archived.json()["archived_at"]) == 0


# ---- worker rounds --------------------------------------------------------------------------


def test_two_job_rounds_at_the_same_instant_claim_each_job_once(app, db):
    """Regression: on SQLite (no row locks) two worker rounds at the same instant both found the
    queued job and both marked it running, so its work ran twice."""
    enqueue(db, "coach", {"investigation_id": "inv_gone"}, org_id=None, run_after=utcnow())
    db.commit()
    (job_id,) = db.scalars(select(Job.id)).all()
    rival = RivalFirst(worker.take_jobs, worker.claim_jobs)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(worker, "take_jobs", rival)
        mine = worker.claim_jobs()

    assert sorted(mine + rival.rival_response) == [job_id]
    db.expire_all()
    assert db.get_one(Job, job_id).attempts == 1


class _Receiver:
    """A webhook endpoint that keeps what it is sent."""

    def __init__(self) -> None:
        self.received: list[httpx.Request] = []

    def client(self) -> httpx.Client:
        def answer(request: httpx.Request) -> httpx.Response:
            self.received.append(request)
            return httpx.Response(HTTPStatus.OK)

        return httpx.Client(transport=httpx.MockTransport(answer))

    def deliver(self) -> int:
        """One worker's delivery round, on a session of its own."""
        db = new_session()
        try:
            with self.client() as c:
                return webhooks.deliver_due(db, "https://bluemeld.example", c)
        finally:
            db.close()


def _fan_out() -> int:
    """One worker's fan-out, on a session of its own."""
    db = new_session()
    try:
        return webhooks.fan_out(db)
    finally:
        db.close()


def _one_event_for_a_hook(demo: Demo, db: Session, client_for: Callable[[str], UserClient]) -> None:
    """A webhook for new boards, and one new board; nothing else waits in the outbox."""
    db.execute(update(Outbox).values(dispatched=True))
    db.commit()
    hook = {"name": "SOC", "url": "https://soc.example/hook", "event_types": ["investigation.created"]}
    client_for("admin").ok("post", "/v1/admin/webhooks", json=hook)
    new_board(client_for("lee"), demo["ws"]["blue-1"].id, complete=False)


def test_two_delivery_rounds_at_the_same_instant_send_each_delivery_once(demo, db, client_for):
    """Regression: two workers delivering at the same instant both picked up the due delivery and
    both sent it: the receiver got the event twice."""
    _one_event_for_a_hook(demo, db, client_for)
    _fan_out()
    receiver = _Receiver()
    rival = RivalFirst(webhooks.claim_delivery, receiver.deliver)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(webhooks, "claim_delivery", rival)
        receiver.deliver()

    assert len(receiver.received) == 1
    db.expire_all()
    assert [d.status for d in db.scalars(select(WebhookDelivery)).all()] == ["delivered"]


def test_two_fan_outs_at_the_same_instant_make_one_delivery_per_hook(demo, db, client_for):
    """Regression: two workers fanning the outbox out at the same instant both made a delivery of
    the same event to the same hook, so it was sent twice."""
    _one_event_for_a_hook(demo, db, client_for)
    rival = RivalFirst(webhooks.claim_outbox, _fan_out)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(webhooks, "claim_outbox", rival)
        _fan_out()

    db.expire_all()
    assert len(db.scalars(select(WebhookDelivery)).all()) == 1
