"""Publishing a bulletin once (SPEC 2.11, 4.22): a bulletin stays editable and deletable until it
is published, and a published bulletin is never published again, even when its release lands at
the same instant as an edit, a delete, another release, or the worker's scheduled release.

Each race lets a rival's whole request run between the request's read of the bulletin and its
write (`helpers.RivalFirst`), as when two people press at the same instant.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.bulletins import service
from bluemeld.db import utcnow

from conftest import UserClient
from helpers import RivalFirst, outbox
from small_org import SmallOrg

pytestmark = pytest.mark.regression

PUBLISHED = "bulletin.published"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _draft(org: SmallOrg) -> str:
    """A draft for the team's workspace; its id."""
    body = {"title": "Invoice lure", "all_workspaces": False, "workspace_ids": [org.ws_id]}
    return str(org.intel_lead.ok("post", "/v1/intel/bulletins", json=body)["id"])


def _publish(c: UserClient, bul_id: str, **body: Any) -> Any:
    return c.post(f"/v1/intel/bulletins/{bul_id}/publish", json=body)


def _released(db: Session, bul_id: str) -> int:
    """How many times the bulletin went out to integrations."""
    return len([o for o in outbox(db, PUBLISHED) if o.payload["bulletin"]["id"] == bul_id])


def test_a_bulletin_published_twice_at_the_same_instant_is_published_once(org, db, monkeypatch):
    """Regression: a second Publish that read the draft before the first landed delivered it again,
    sending a second bulletin.published to every webhook."""
    bul = _draft(org)
    race = RivalFirst(service.release, lambda: _publish(org.intel_lead, bul))
    monkeypatch.setattr(service, "release", race)

    second = _publish(org.intel_lead, bul)

    assert race.rival_response.status_code == 200
    assert (second.status_code, second.json()["detail"]) == (409, "This bulletin is already published")
    assert _released(db, bul) == 1


def test_an_edit_made_as_the_bulletin_is_published_is_refused(org, monkeypatch):
    """Regression: an edit that read the draft before a release landed changed the published
    bulletin, though published bulletins are immutable."""
    bul = _draft(org)
    monkeypatch.setattr(service, "edit_draft", RivalFirst(service.edit_draft, lambda: _publish(org.intel_lead, bul)))

    r = org.intel_lead.patch(f"/v1/intel/bulletins/{bul}", json={"title": "Changed after release"})

    assert (r.status_code, r.json()["detail"]) == (409, "Published bulletins are immutable; compose a new one")
    assert org.intel_lead.ok("get", f"/v1/intel/bulletins/{bul}")["title"] == "Invoice lure"


def test_a_delete_made_as_the_bulletin_is_published_is_refused(org, monkeypatch):
    """Regression: a delete that read the draft before a release landed deleted the published
    bulletin from under the workspaces it went to."""
    bul = _draft(org)
    monkeypatch.setattr(
        service, "delete_draft", RivalFirst(service.delete_draft, lambda: _publish(org.intel_lead, bul))
    )

    r = org.intel_lead.delete(f"/v1/intel/bulletins/{bul}")

    assert (r.status_code, r.json()["detail"]) == (409, "Published bulletins cannot be deleted")
    assert org.intel_lead.ok("get", f"/v1/intel/bulletins/{bul}")["status"] == "published"


def test_the_worker_never_releases_again_a_scheduled_bulletin_the_lead_published_meanwhile(org, db, monkeypatch):
    """Regression: the worker's round found a scheduled bulletin due, the lead published it now,
    and the round delivered it a second time."""
    bul = _draft(org)
    when = utcnow() + timedelta(hours=1)
    org.intel_lead.ok("post", f"/v1/intel/bulletins/{bul}/publish", json={"scheduled_for": when.isoformat()})
    monkeypatch.setattr(worker, "deliver", RivalFirst(service.deliver, lambda: _publish(org.intel_lead, bul)))

    with patch.object(worker, "utcnow", return_value=when + timedelta(minutes=1)):
        worker.publish_scheduled_bulletins()

    assert _released(db, bul) == 1


def test_a_scheduled_bulletin_stays_editable_and_can_be_published_now(org, db):
    bul = _draft(org)
    later = (utcnow() + timedelta(days=1)).isoformat()
    org.intel_lead.ok("post", f"/v1/intel/bulletins/{bul}/publish", json={"scheduled_for": later})

    org.intel_lead.ok("patch", f"/v1/intel/bulletins/{bul}", json={"title": "Invoice lure, updated"})
    now = _publish(org.intel_lead, bul)
    again = _publish(org.intel_lead, bul)

    assert (now.status_code, now.json()["title"]) == (200, "Invoice lure, updated")
    assert (again.status_code, again.json()["detail"]) == (409, "This bulletin is already published")
    assert _released(db, bul) == 1
