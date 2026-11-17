"""The fields every view of an observable carries, for the serializers that show one (this
package's `views`, report and TTP assembly). It depends only on the taxonomy and the models, so
any package can import it."""

from __future__ import annotations

from sqlalchemy.orm import object_session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and routes return these.
from typing_extensions import TypedDict

from ..core.models import Workspace
from . import custom_registry
from . import taxonomy as tx
from .models import Observable


class ObservableCore(TypedDict):
    """What an observable is, as every view shows it: its type and subtype (with the subtype's
    label), its value, and its IOC state."""

    type: str
    subtype: str | None
    label: str
    value: str
    ioc: str


def core_fields(o: Observable) -> ObservableCore:
    """The observable's type, subtype, label, value and IOC state, in that order."""
    return {
        "type": o.type,
        "subtype": o.subtype,
        "label": tx.label_for(o.type, o.subtype, org_id=_custom_type_org(o)),
        "value": o.value,
        "ioc": o.ioc,
    }


def _custom_type_org(o: Observable) -> str | None:
    """The organization whose name a custom-typed observable's label is (each organization names
    its own types; a built-in type needs none). It is read through the observable's own session,
    which keeps the workspace once loaded, so a list of observables costs one lookup per workspace
    rather than every serializer of an observable having to be handed the organization."""
    if not custom_registry.is_custom(o.type):
        return None
    db = object_session(o)
    ws = db.get(Workspace, o.workspace_id) if db is not None else None
    return ws.org_id if ws is not None else None
