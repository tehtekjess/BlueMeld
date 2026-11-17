"""The organization's own DNS suffixes (`settings.internal_domains`, SPEC 3.11): names under them
are its machines, as names under an internal TLD (`.local`, `.corp`) are.

An internal FQDN often ends in an ordinary TLD (`fs-port-03.halcyon.test`, `web01.corp.acme.com`).
Without its suffix named, it reads as a public domain: the extractor and the tag menu type it as a
domain, and it never matches its machine's short name (`FS-PORT-03`), so the map gets two systems
for one machine. With the suffix named, it is a host FQDN everywhere `taxonomy.is_internal_name` is
asked: the extractor, the classifier, and system matching (`environment.matching.name_variants`).
"""

from __future__ import annotations

import re
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Organization, Workspace
from ..core.request_errors import InputError
from .taxonomy import LABEL_SEP

SETTING: Final = "internal_domains"
MAX_INTERNAL_DOMAINS: Final = 50
MAX_DOMAIN_CHARS: Final = 253
# A DNS name: labels of letters, digits and inner hyphens, at least two of them, the last not all digits.
RE_DNS_NAME = re.compile(
    rf"(?=.{{1,{MAX_DOMAIN_CHARS}}}$)(?:[a-z0-9](?:[a-z0-9-]{{0,61}}[a-z0-9])?\.)+[a-z][a-z0-9-]{{0,61}}[a-z0-9]?"
)


class InternalDomainsError(InputError):
    """A list of internal domains an admin gave that is not one: the message says why, and the API
    answers it with 422 as written."""


def clean_internal_domains(value: object) -> list[str]:
    """The suffixes as kept: each trimmed, lower-cased, without a leading or trailing dot, once each,
    in the order given.

    Raises:
        InternalDomainsError: for anything but a list of at most 50 DNS names.
    """
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise InternalDomainsError("The internal domains must be a list of DNS suffixes, such as corp.example.com")
    out = list(dict.fromkeys(v.strip().strip(LABEL_SEP).lower() for v in value if v.strip().strip(LABEL_SEP)))
    bad = next((v for v in out if not RE_DNS_NAME.fullmatch(v)), None)
    if bad is not None:
        raise InternalDomainsError(f"{bad} is not a DNS suffix: write it as corp.example.com")
    if len(out) > MAX_INTERNAL_DOMAINS:
        raise InternalDomainsError(f"Name at most {MAX_INTERNAL_DOMAINS} internal domains")
    return out


def org_internal_domains(org: Organization | None) -> tuple[str, ...]:
    """The organization's internal DNS suffixes, as the admin saved them (none when unset)."""
    raw = org.setting(SETTING, []) if org is not None else []
    return tuple(v for v in raw if isinstance(v, str)) if isinstance(raw, list) else ()


def workspace_internal_domains(db: Session, ws_id: str) -> tuple[str, ...]:
    """The internal DNS suffixes of the workspace's organization."""
    org_id = db.scalar(select(Workspace.org_id).where(Workspace.id == ws_id))
    return org_internal_domains(db.get(Organization, org_id) if org_id else None)
