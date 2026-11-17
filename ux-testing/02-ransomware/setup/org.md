# Setup — Riverbend Regional Health (`riverbend`)

Do the steps in order. Where a control name is in **bold**, that is the exact label on the screen.

The fiction: **Riverbend Regional Health** is a regional health system. Its Active Directory domain
is `rbh.local` (NetBIOS `RBH`); its internal network is `10.72.0.0/16`. Nothing here is reused
from the demo seed.

## 1. Create the organization (server shell)

```bash
docker compose exec app bluemeld create-org \
    --name "Riverbend Regional Health" --slug riverbend \
    --admin-email admin@riverbend-health.test --admin-password 'Riverbend-Admin-2026!'
```

Do **not** pass `--exercise`: this organization uses custom labels (not the exercise preset) and we
set the coach and policy by hand below. `create-org` already sets model policy **off**.

Sign in at `/` as `admin@riverbend-health.test` and work through Admin.

## 2. Admin → Organization

Set each control, then **Save**.

| Section | Control | Value |
|---|---|---|
| General | **Organization name** | Riverbend Regional Health |
| General | **Local accounts** | on |
| Indicators and the network | **Who decides what is an IOC** | **The review cell confirms indicators** (`fusion_confirms`) |
| Indicators and the network | **How the teams' networks relate** | **Separate enclaves (typical for exercises)** (`separate_enclaves`) |
| Indicators and the network | **Internal DNS domains** | leave blank — the AD domain `rbh.local` is under the built-in internal TLD `.local`, so its FQDNs already resolve to their short names; no extra suffix is needed |
| Investigation coach and models | **Coach mode** | **Training** |
| Investigation coach and models | **Lock the coach mode** | on |
| Investigation coach and models | **Model policy** | **Off (no AI)** |
| Investigation coach and models | **PII redaction** | off |
| Play mode and exports | **Replay cluster window (seconds)** | blank (default) |
| Play mode and exports | **Allow standalone HTML replays for TLP:AMBER+STRICT and TLP:RED** | off |
| Retention and legal hold | **Retention (days)** | 365 |
| Retention and legal hold | **Legal hold** | off (the board-level hold is placed during play) |

Coach mode is **Training** with the model policy **Off**, so the coach falls back to the offline
question bank (no model calls). That is intended: this story shows the offline coach.

Network model: **separate enclaves** is a deliberate choice for this story (story 01 also uses it;
story 03 uses a shared network with a COP). Riverbend's two teams each keep their own copy of the
clinical systems, so the Hunt team and the Clinical team can each find the ransomware on their own
map without a COP. This story does not build a COP.

### Display labels (Admin → Organization → Display labels)

Do **not** click **Exercise labels**. Type these by hand, then **Save**:

| Label field | Value |
|---|---|
| `management` | Incident Command |
| `gold` | IT Operations |
| `intel_cell` | Fusion cell |
| `bulletin` | Advisory |
| `bulletins` | Advisories |
| `investigator` | Hunter |

Leave `workspace`/`workspaces` at the defaults (Workspace/Workspaces) and the rest blank. The
story's screens then read "Incident Command", "IT Operations", "Fusion cell", "Advisory" and
"Hunter". ("Management → Incident Command" and "Gold → IT Operations" are the two the brief
requires; the others read naturally for a hospital.)

## 3. Admin → Pipeline

Leave the default `[intel, management]` (opening the page creates it). The Fusion cell reviews
first; Incident Command is the last stage and accepts. No external stage.

## 4. Admin → Workspaces

**Import CSV** → `setup/teams.csv`. It creates:

| Name | Slug | Code |
|---|---|---|
| Enterprise Hunt | hunt | HUNT |
| Clinical Systems | clinical | CLIN |

(The Hunt team is the large incident-response team; Clinical Systems is the smaller team that owns
the clinical VLAN.)

## 5. Admin → Users

**Import CSV** → `setup/users.csv`. The response's errors must be empty. It creates:

| Person | Email | Role | Team | Clearance | Executor groups |
|---|---|---|---|---|---|
| Dana Okafor | dana.okafor@riverbend-health.test | Lead | Enterprise Hunt | AMBER | — |
| Marcus Bell | marcus.bell@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — |
| Priya Raman | priya.raman@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — |
| Tomas Reyes | tomas.reyes@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — |
| Grace Liu | grace.liu@riverbend-health.test | Hunter (**new member**) | Enterprise Hunt | AMBER | — |
| Carmen Ortiz | carmen.ortiz@riverbend-health.test | Lead | Clinical Systems | AMBER | — |
| Ben Adeyemi | ben.adeyemi@riverbend-health.test | Hunter (**new member**) | Clinical Systems | AMBER | — |
| Owen Fischer | owen.fischer@riverbend-health.test | Fusion analyst | (org) | RED | — |
| Leah Brandt | leah.brandt@riverbend-health.test | Fusion lead | (org) | RED | — |
| Helen Marsh | helen.marsh@riverbend-health.test | Incident Command | (org) | AMBER+STRICT | — |
| Ray Castillo | ray.castillo@riverbend-health.test | IT Operations | (org) | AMBER | gold; netops |
| Nina Park | nina.park@riverbend-health.test | NetOps executor | (org) | AMBER | netops |

Notes:
- Passwords in the CSV meet the policy (12+ characters, not common).
- **Ray** holds the `gold` role and both executor groups (`gold`, `netops`): he sees the assistance
  queue and works tasks for both groups.
- **Nina** holds no org role, only the `netops` executor group: she sees **only** Tasks in the
  IT Operations area, works the `netops` subnet-isolation task, and reads its board while the task
  is approved — the executor-without-Gold-role case.

### Advanced vs. simpler view (per person, after import)

New users start in the **simpler view** (`show_advanced_tools` defaults off). Before play, each
**experienced** person turns it on: **user menu → Show advanced tools**. Leave it **off** for the
two new members:

- turn **on** for: Dana, Marcus, Priya, Tomas, Carmen, and the Fusion/Command/IT-Operations staff;
- leave **off** for: **Grace Liu** (Hunt) and **Ben Adeyemi** (Clinical) — the junior hunters the
  study is about.

## 6. Admin → Action catalog

Keep the five seeded actions. Confirm the executor group on each; the two that matter here:

| Key | Label | Platform | Executor group | Target |
|---|---|---|---|---|
| `block_ip_firewall` | Block IP or CIDR at the firewall | pfSense | gold | ip |
| `lockout_user` | Lock out or disable a user account | Active Directory | gold | user |
| `isolate_host_edr` | Network-contain a host | CrowdStrike Falcon | gold | host |
| `isolate_subnet_router` | Isolate a subnet or change routing / ACLs | Core routers | **netops** | subnet |
| `block_dns` | Block or sinkhole a DNS name | Active Directory DNS | gold | domain |

`isolate_subnet_router` routes to **netops**; Ray and Nina both hold that group, so either can work
it. Everything else routes to **gold** (Ray).

## 7. Teams load their environments

As a member of each team, import the asset CSV through **Environment → Import systems CSV**, review
the rows, and **Accept**; then type the subnets, services, trusts and baselines. See
`setup/env-hunt.md` and `setup/env-clinical.md`.

Order: do the Hunt team first (it is where the main investigation runs), then Clinical.

## 8. Ready to play

Start the session with the artifacts under `artifacts/` and the timeline in `script/timeline.md`.
The Fusion cell creates the threat actor and advisory by hand during play — see `setup/intel.md`.
