"""Starter content an organization is given once (DEV.md quirk 12): a TTP template, the question
bank, the data sources and the canned questions an organization deletes stay deleted. Every
start-up used to give them back."""

from __future__ import annotations

from typing import Final

import pytest
from sqlalchemy import inspect, select

from bluemeld.app import bootstrap
from bluemeld.core.models import Organization
from bluemeld.db import engine
from bluemeld.seed.defaults import CATALOG_SEEDS, TEMPLATE_ITEM, seed_org_defaults, seeded_items
from bluemeld.ttp.templates import BASE_KEY, SEED_COMMENT_KEY, seed_data

from small_org import SmallOrg
from upgrade import downgrade_to, upgrade_to

# A seed template the Intel cell may delete (the base template cannot be deleted).
SEED_TEMPLATE: Final = "T1071.001"
# The catalogs the Intel cell edits as a whole in the library, by route.
LIBRARY_CATALOGS: Final = ("/v1/intel/question-bank", "/v1/intel/data-sources", "/v1/intel/canned-questions")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _template_keys(org: SmallOrg) -> set[str]:
    return {t["attack_id"] or BASE_KEY for t in org.intel_lead.ok("get", "/v1/ttp-templates")}


def test_a_deleted_seed_template_stays_deleted_after_a_restart(org):
    """Regression: start-up wrote back every seed template an organization lacked, so a template
    the Intel cell deleted came back on the next start."""
    assert SEED_TEMPLATE in _template_keys(org)
    org.intel_lead.ok("delete", f"/v1/intel/ttp-templates/{SEED_TEMPLATE}")

    bootstrap()

    assert SEED_TEMPLATE not in _template_keys(org)


@pytest.mark.parametrize("route", LIBRARY_CATALOGS)
def test_an_emptied_library_catalog_stays_empty_after_a_restart(org, route):
    """Regression: start-up seeded a catalog whenever it had no entries, so emptying the question
    bank, the data sources or the canned questions in the library undid itself on the next start."""
    assert org.intel_lead.ok("get", route)
    org.intel_lead.ok("put", route, json={"items": []})

    bootstrap()

    assert org.intel_lead.ok("get", route) == []


def test_a_new_organization_gets_every_seed_template_once(org, db):
    """A new organization is given the whole starter content; seeding it again adds nothing."""
    expected = {k for k in seed_data() if k != SEED_COMMENT_KEY}
    assert _template_keys(org) >= expected
    org_row = db.scalar(select(Organization).where(Organization.id == org.org_id))
    assert org_row is not None
    org.intel_lead.ok("delete", f"/v1/intel/ttp-templates/{SEED_TEMPLATE}")

    seed_org_defaults(db, org_row)
    db.commit()

    assert _template_keys(org) == expected - {SEED_TEMPLATE}


def test_upgrading_records_the_starter_content_every_organization_already_has(org, db):
    """0008_seeded_defaults: an organization made before the record existed was given everything,
    so a template it deleted before the upgrade stays deleted after it."""
    org.intel_lead.ok("delete", f"/v1/intel/ttp-templates/{SEED_TEMPLATE}")
    db.close()
    downgrade_to("0007_retired_stages")
    with engine().connect() as conn:
        assert "seeded_defaults" not in inspect(conn).get_table_names()

    upgrade_to("head")
    bootstrap()

    expected = {*CATALOG_SEEDS, *(TEMPLATE_ITEM + k for k in seed_data() if k != SEED_COMMENT_KEY)}
    assert seeded_items(db, org.org_id) == expected
    assert SEED_TEMPLATE not in _template_keys(org)
