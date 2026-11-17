"""A separately run worker (`bluemeld worker`, DEV.md quirk 11) loads what its jobs need before it
starts: it skipped the API's start-up, so its jobs never knew the custom observable types."""

from __future__ import annotations

from bluemeld import worker
from bluemeld.observables import custom_registry
from bluemeld.observables import taxonomy as tx

from small_org import SmallOrg


def test_a_separate_worker_knows_the_custom_types_before_its_first_job(app, db):
    """Regression: the standalone worker only migrated the schema, so a job it ran saw none of the
    organization's custom observable types."""
    org = SmallOrg(app, db)
    key = org.lead.ok("post", "/v1/observable-types", json={"label": "Mutex name"})["key"]
    custom_registry.replace([])  # a new process: nothing loaded yet

    worker.prepare()

    assert key in tx.types(org.org_id)
