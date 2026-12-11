"""Demo organization: two blue teams, every role, investigations that generate TTP
reports at each pipeline stage under a curated actor, an adjacent board, a merge suggestion,
VMs on a shared host, action requests at each step, an advisory, a Gold question, and a
published actor brief, what Management needs to know about the intrusion, and Blue team 1's plan.

All data is fictional; addresses are from documentation ranges (RFC 5737). Every demo account
uses the password `bluemeld`.

Each module seeds one part, and `seed_demo` runs them in a fixed order: tests and the recorded
API samples depend on the data and on the order it is created in.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.models import Organization
from ..attack import seed_bundled
from .common import Demo
from .cop import seed_cop
from .environment import seed_networks
from .fast_lane import seed_fast_lane
from .hypotheses import seed_hypotheses
from .intel import create_invoice_spider, publish_spider_brief, seed_advisory, vet_iocs
from .intrusion import seed_intrusion
from .investigation_plans import seed_investigation_plans
from .investigations import (
    seed_blue_team_2,
    seed_kerberoasting,
    seed_password_spraying,
    seed_rdp,
    seed_scheduled_task,
)
from .linkchart import LinkedBoards, seed_linkchart
from .organization import DEMO_SLUG, create_organization, create_people
from .plan import seed_plan
from .plan_links import seed_plan_links
from .plan_work import seed_plan_work
from .questions import seed_questions
from .reports import seed_reports
from .requirements import seed_requirements

__all__ = ["seed_demo"]


def seed_demo(db: Session) -> Organization | None:
    """Seed the demo organization and commit; None when it already exists."""
    if db.scalar(select(Organization).where(Organization.slug == DEMO_SLUG)):
        return None
    seed_bundled(db)
    org = create_organization(db)
    demo: Demo = create_people(db, org)
    seed_networks(db, demo)
    spider = create_invoice_spider(db, demo)
    story = seed_intrusion(db, demo)
    seed_fast_lane(db, demo, story)
    vet_iocs(db, demo)
    seed_reports(db, demo, story, spider)
    task = seed_scheduled_task(db, demo)
    seed_password_spraying(db, demo)
    kerberoasting = seed_kerberoasting(db, demo)
    rdp = seed_rdp(db, demo)
    seed_advisory(db, demo)
    publish_spider_brief(db, demo, spider)
    seed_cop(db, demo)
    seed_linkchart(
        db, demo, LinkedBoards(intrusion=story.board, task=task, kerberoasting=kerberoasting, rdp=rdp), spider
    )
    seed_blue_team_2(db, demo)
    seed_requirements(db, demo)
    seed_plan(db, demo)
    seed_hypotheses(db, demo)
    seed_questions(db, demo)
    seed_investigation_plans(db, demo)
    seed_plan_links(db, demo)
    seed_plan_work(db, demo)
    db.commit()
    return org
