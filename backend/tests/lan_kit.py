"""Two teams on one network (SPEC 3.1): each imported the same COP release, so a machine one team
holds has a linked copy in the other's workspace. For the tests of what reaches the other team."""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any

from conftest import UserClient
from small_org import SmallOrg

CMDB = b"hostname,ip\nFS-01,10.4.1.10\nWKS-02,10.4.2.20\n"


@dataclass
class Lan:
    """Two teams that imported one COP release naming FS-01 and WKS-02."""

    org: SmallOrg
    ws1: str
    ws2: str
    lead2: UserClient

    def system(self, ws: str, label: str) -> Any:
        c = self.org.lead if ws == self.ws1 else self.lead2
        return next(s for s in c.ok("get", f"/v1/workspaces/{ws}/systems") if s["label"] == label)

    def values(self, ws: str, label: str) -> set[str]:
        return {i["value"] for i in self.system(ws, label)["identifiers"]}

    def cop(self) -> dict[str, Any]:
        return {s["label"]: s for s in self.org.intel_lead.ok("get", "/v1/cop/systems")}

    def cop_values(self, label: str) -> set[str]:
        return {i["value"] for i in self.cop()[label]["identifiers"]}


def set_network(org: SmallOrg, model: str) -> None:
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"network_model": model}})


def two_teams(org: SmallOrg, model: str) -> Lan:
    ws2 = org.workspace("Blue team 2")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    set_network(org, model)
    org.admin.post("/v1/cop/build", files={"file": ("cmdb.csv", io.BytesIO(CMDB), "text/csv")})
    release = org.intel_lead.ok(
        "post",
        "/v1/intel/cop/releases",
        json={"title": "COP v1", "layers": ["baseline"], "workspace_ids": [org.ws_id, ws2]},
    )
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/cop/releases/{release['id']}/import", json={"all": True})
    lead2.ok("post", f"/v1/workspaces/{ws2}/cop/releases/{release['id']}/import", json={"all": True})
    return Lan(org, org.ws_id, ws2, lead2)


def carry_out(org: SmallOrg, ws_id: str, *, gold: UserClient | None = None, **request: Any) -> Any:
    """The team's lead asks for an action on a board of its own; Intel endorses it, Management approves it,
    and `gold` (Management, who is in Gold too, when not given) carries it out. Returns the request."""
    board = org.lead.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": "Respond"})
    inv_id = board["investigation"]["id"]
    ar = org.lead.ok("post", f"/v1/investigations/{inv_id}/action-requests", json={"urgency": "urgent", **request})
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    org.mgmt.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
    return (gold or org.mgmt).ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "done"})


def contain(lan: Lan, host: str) -> None:
    """Team 1's lead asks to isolate the host; Intel endorses, Management approves, Gold contains it."""
    carry_out(lan.org, lan.ws1, action_key="isolate_host_edr", target=host)


def state(c: UserClient, ws: str, label: str) -> Any:
    return {n["label"]: n["state"] for n in c.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}[label]
