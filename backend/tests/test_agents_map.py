"""Map agent: an uploaded network diagram read into a proposal the uploader reviews,
with the Messages API faked at the HTTP layer and a small organization instead of the demo. A
diagram with more hosts than one answer holds is read in parts: tests/test_agents_map_parts.py."""

from __future__ import annotations

import hashlib
import io
import json
from typing import Any

import pytest
from sqlalchemy import func, select

from bluemeld.agents.map_agent import (
    LINKS_PROMPT,
    LINKS_SCHEMA,
    MAX_HOST_NAMES_CHARS,
    NODES_PROMPT,
    NODES_SCHEMA,
    run_map_agent,
)
from bluemeld.agents.map_parts import OUTLINE_PROMPT, OUTLINE_SCHEMA
from bluemeld.agents.models import AgentMessage
from bluemeld.agents.prompts import MAP_SYSTEM
from bluemeld.environment.uploads import NO_MODEL_ERROR

from agents_testkit import PDF, PNG, FakeClaude, Team, b64, cloud_team, upload_diagram
from conftest import run_jobs


def _host(hostname: str, ip: str, role: str = "", subnet: str = "", device: str = "") -> dict[str, str]:
    return {"hostname": hostname, "ip": ip, "role": role, "subnet": subnet, "device": device}


NODES = {
    "hosts": [
        _host("DC-01", "10.20.0.10", "Domain controller", "10.20.0.0/24", "domain controller"),
        _host("FS-01", "10.20.0.11", "File server", "10.20.0.0/24", "file server"),
        _host("", "192.0.2.50", "Partner gateway", "", "Cisco ASA firewall"),
    ],
    "subnets": [{"cidr": "10.20.0.0/24", "name": "Servers"}],
}
LINKS = {"links": [{"from": "DC-01", "to": "FS-01"}, {"from": "fs-01", "to": "192.0.2.50"}]}
# The outline the map agent asks for first: few enough hosts to be read in one answer.
OUTLINE = {"areas": [{"name": "Servers", "cidr": "10.20.0.0/24", "hosts": 2}], "hosts_outside": 1}
NO_LINKS: dict[str, Any] = {"links": []}
TEAM_CSV = b"hostname,ip,role\nFS-01,10.20.0.11,File server\nBACKUP-01,10.20.0.12,Backups\n"


@pytest.fixture
def team(app, db, monkeypatch):
    return cloud_team(app, db, monkeypatch)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


def _read(team: Team, claude: FakeClaude, nodes: Any, links: Any, data: bytes = PNG, mime: str = "image/png") -> Any:
    """Upload a diagram, have the map agent read it with a small outline and these two answers, and
    return the upload with its whole proposal (JSON)."""
    claude.answer(json.dumps(OUTLINE))
    claude.answer(json.dumps(nodes))
    claude.answer(json.dumps(links))
    upload_id = upload_diagram(team.lead, team.ws_id, data, mime)
    team.lead.ok("post", f"/v1/environment/uploads/{upload_id}/build-map")
    run_jobs()
    return team.lead.ok("get", f"/v1/environment/uploads/{upload_id}")


def _map_log(team: Team) -> Any:
    return team.admin.ok("get", "/v1/admin/agent-log", params={"agent": "map"})


# ---- reading a diagram ----------------------------------------------------------------------


def test_diagram_is_read_into_a_proposal_for_review(team, claude):
    up = _read(team, claude, NODES, LINKS)

    assert up["status"] == "proposal_ready" and up["error"] is None
    assert up["proposal"] == {
        "hosts": [
            {
                "hostname": "DC-01",
                "ip": "10.20.0.10",
                "role": "Domain controller",
                "subnet": "10.20.0.0/24",
                "device_type": "domain_controller",
                "band": "blue",
                "existing_system_id": None,
            },
            {
                "hostname": "FS-01",
                "ip": "10.20.0.11",
                "role": "File server",
                "subnet": "10.20.0.0/24",
                "device_type": "file_server",
                "band": "blue",
                "existing_system_id": None,
            },
            {
                "hostname": "",
                "ip": "192.0.2.50",
                "role": "Partner gateway",
                "subnet": "",
                "device_type": "firewall",
                "band": "blue",
                "existing_system_id": None,
            },
        ],
        "subnets": [{"cidr": "10.20.0.0/24", "name": "Servers"}],
        "links": LINKS["links"],
        "summary": "3 machines, 1 subnets, 2 links proposed",
        "source": "map_agent",
    }


def test_an_outline_and_both_passes_send_the_diagram_and_the_last_names_the_hosts_found(team, claude):
    _read(team, claude, NODES, LINKS)

    image = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64(PNG)}}
    outline, nodes_pass, links_pass = claude.bodies
    assert outline["system"] == nodes_pass["system"] == links_pass["system"] == MAP_SYSTEM
    assert outline["messages"] == [{"role": "user", "content": [image, {"type": "text", "text": OUTLINE_PROMPT}]}]
    assert nodes_pass["messages"] == [{"role": "user", "content": [image, {"type": "text", "text": NODES_PROMPT}]}]
    assert links_pass["messages"][0]["content"][1]["text"] == LINKS_PROMPT.format(names="192.0.2.50, DC-01, FS-01")
    assert [b["output_config"]["format"]["schema"] for b in claude.bodies] == [
        OUTLINE_SCHEMA,
        NODES_SCHEMA,
        LINKS_SCHEMA,
    ]


def test_pdf_diagram_is_sent_as_a_document(team, claude):
    _read(team, claude, NODES, NO_LINKS, data=PDF, mime="application/pdf")

    first = claude.bodies[0]["messages"][0]["content"][0]
    assert first == {
        "type": "document",
        "source": {"type": "base64", "media_type": "application/pdf", "data": b64(PDF)},
    }


def test_long_host_list_is_cut_in_the_links_prompt(team, claude):
    hosts = [_host(f"WKS-{i:04d}", "") for i in range(2010)]  # 20,098 characters of names
    up = _read(team, claude, {"hosts": hosts, "subnets": []}, NO_LINKS)

    names = ", ".join(h["hostname"] for h in hosts)[:MAX_HOST_NAMES_CHARS]
    assert claude.bodies[2]["messages"][0]["content"][1]["text"] == LINKS_PROMPT.format(names=names)
    assert up["proposal"]["summary"] == "2010 machines, 0 subnets, 0 links proposed"


# ---- cleaning the model's answer ------------------------------------------------------------


def test_hosts_are_kept_once_and_need_a_name_or_an_address(team, claude):
    nodes = {
        "hosts": [
            _host("WEB-01", "10.20.0.20"),
            _host("web-01", "10.20.0.20"),  # the same host again
            _host("WEB-01", "10.20.0.21"),  # the same name at another address
            _host("  ", "not-an-address"),
            _host("", ""),
            _host("PRN-02", "10.20.0.300"),  # keeps its name; the address is not one
        ],
        "subnets": [],
    }

    up = _read(team, claude, nodes, NO_LINKS)

    kept = [(h["hostname"], h["ip"]) for h in up["proposal"]["hosts"]]
    assert kept == [("WEB-01", "10.20.0.20"), ("WEB-01", "10.20.0.21"), ("PRN-02", "")]
    assert up["proposal"]["summary"].startswith("2 machines,")  # WEB-01 is one machine with two addresses


def test_addresses_and_subnets_are_normalized(team, claude):
    nodes = {
        "hosts": [_host(" APP-01 ", " 10.20.0.40 ", " App server "), _host("", "2001:DB8::1")],
        "subnets": [
            {"cidr": "10.20.0.7/24", "name": "Servers"},
            {"cidr": "2001:db8::/64", "name": "Lab v6"},
            {"cidr": "not-a-subnet", "name": "Broken"},
        ],
    }

    up = _read(team, claude, nodes, NO_LINKS)

    hosts = up["proposal"]["hosts"]
    assert [(h["hostname"], h["ip"], h["role"]) for h in hosts] == [
        ("APP-01", "10.20.0.40", "App server"),
        ("", "2001:db8::1", ""),
    ]
    assert up["proposal"]["subnets"] == [
        {"cidr": "10.20.0.0/24", "name": "Servers"},
        {"cidr": "2001:db8::/64", "name": "Lab v6"},
    ]


def test_only_links_between_two_different_proposed_hosts_are_kept(team, claude):
    links = {
        "links": [
            {"from": "dc-01", "to": "FS-01"},  # names match whatever their case
            {"from": "FS-01", "to": "192.0.2.50"},  # an address names a host without a name
            {"from": "DC-01", "to": "MAIL-01"},  # not a proposed host
            {"from": "", "to": "DC-01"},
            {"from": "DC-01", "to": "dc-01"},  # a host linked to itself
        ]
    }

    up = _read(team, claude, NODES, links)

    assert up["proposal"]["links"] == links["links"][:2]
    assert up["proposal"]["summary"].endswith("2 links proposed")


def test_hosts_match_the_teams_systems_and_take_their_subnets_band(team, claude):
    team.lead.post(
        f"/v1/workspaces/{team.ws_id}/environment/systems/import",
        files={"file": ("cmdb.csv", io.BytesIO(TEAM_CSV), "text/csv")},
    )
    team.lead.ok(
        "post",
        f"/v1/workspaces/{team.ws_id}/environment/subnets",
        json={"cidr": "172.16.5.0/24", "name": "Partner", "band": "grey"},
    )
    systems = {s["label"]: s["id"] for s in team.lead.ok("get", f"/v1/workspaces/{team.ws_id}/environment")["systems"]}
    nodes = {
        "hosts": [_host("fs-01", "10.20.0.99"), _host("", "10.20.0.12"), _host("VPN-01", "172.16.5.9")],
        "subnets": [],
    }

    up = _read(team, claude, nodes, NO_LINKS)

    assert [(h["existing_system_id"], h["band"]) for h in up["proposal"]["hosts"]] == [
        (systems["FS-01"], "blue"),  # by name, whatever its case
        (systems["BACKUP-01"], "blue"),  # by address
        (None, "grey"),  # a new host in a subnet that is not the team's
    ]


# ---- what the run leaves behind -------------------------------------------------------------


def test_read_is_logged_with_the_model_and_the_diagrams_hash(team, claude):
    _read(team, claude, NODES, LINKS)

    [entry] = _map_log(team)
    assert (entry["status"], entry["model"], entry["trigger"]) == ("ok", "anthropic/claude-sonnet-5", "upload")
    assert entry["prompt_hash"] == hashlib.sha256(PNG).hexdigest()
    assert entry["response"] == "3 machines, 1 subnets, 2 links proposed"


def test_model_failure_fails_the_upload_and_is_logged(team, claude):
    claude.fail(500, "api_error", "Internal server error")
    upload_id = upload_diagram(team.lead, team.ws_id)

    team.lead.ok("post", f"/v1/environment/uploads/{upload_id}/build-map")
    run_jobs()

    up = team.lead.ok("get", f"/v1/environment/uploads/{upload_id}")
    assert up["status"] == "failed" and up["proposal"] == {}
    assert up["error"].startswith("The map agent could not read this diagram: anthropic/claude-sonnet-5: API error 500")
    assert up["error"].endswith("A CSV asset list needs no model.")
    [entry] = _map_log(team)
    assert (entry["status"], entry["model"]) == ("error", None) and "API error 500" in entry["error"]


def test_local_only_policy_without_a_local_model_fails_the_upload(team, claude):
    # SPEC 3.3: without a local endpoint a local-only policy behaves as off, so it fails at once
    team.set_policy(model_policy="local")
    upload_id = upload_diagram(team.lead, team.ws_id)

    built = team.lead.ok("post", f"/v1/environment/uploads/{upload_id}/build-map")
    run_jobs()

    up = team.lead.ok("get", f"/v1/environment/uploads/{upload_id}")
    assert built["status"] == up["status"] == "failed" and up["error"] == NO_MODEL_ERROR
    assert claude.requests == []


def test_cop_diagram_hosts_are_blue_and_match_no_team_system(team, claude):
    team.lead.post(
        f"/v1/workspaces/{team.ws_id}/environment/systems/import",
        files={"file": ("cmdb.csv", io.BytesIO(TEAM_CSV), "text/csv")},
    )
    claude.answer(json.dumps(OUTLINE))
    claude.answer(json.dumps({"hosts": [_host("FS-01", "10.20.0.11"), _host("", "203.0.113.9")], "subnets": []}))
    claude.answer(json.dumps(NO_LINKS))
    built = team.intel.post("/v1/cop/build", files={"file": ("cop.png", io.BytesIO(PNG), "image/png")})

    run_jobs()

    up = team.intel.ok("get", f"/v1/environment/uploads/{built.json()['upload']['id']}")
    assert up["status"] == "proposal_ready"
    assert [(h["band"], h["existing_system_id"]) for h in up["proposal"]["hosts"]] == [("blue", None), ("blue", None)]


def test_job_for_an_upload_that_is_gone_does_nothing(team, db):
    run_map_agent(db, {"upload_id": "upl_00000000000000000000000000", "org_id": team.org_id})

    assert db.scalar(select(func.count()).select_from(AgentMessage)) == 0
