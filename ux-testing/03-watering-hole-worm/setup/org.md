# Setup — Northgate Polytechnic (`northgate`)

Do these in order. All values are exact; where a control is a toggle or a radio, the chosen value is in **bold**.

## 1. Create the organization and its admin

From the repository root, with the dev stack running (see the README's "Try the demo" for the compose command, but do **not** set `BLUEMELD_DEMO_MODE`):

```bash
docker compose exec app bluemeld create-org \
    --name "Northgate Polytechnic" --slug northgate \
    --admin-email admin@northgate.test --admin-password 'Northgate-Admin-2026!'
```

Do **not** pass `--exercise`: this story sets the labels, coach and pipeline by hand below, and `--exercise` would turn the coach to training and rename six labels. `create-org` already sets the model policy to **Off**, which is what this story wants.

Sign in at <http://localhost:8000> as `admin@northgate.test` / `Northgate-Admin-2026!` and work through Admin.

## 2. Admin → Organization

Open **Admin → Organization** and set every control below, then **Save**.

| Section | Control | Value |
|---|---|---|
| General | **Organization name** | `Northgate Polytechnic` (already set) |
| General | **Local accounts** | **On** (default) |
| Indicators and the network | **Who decides what is an IOC** | **The review cell confirms indicators** (`fusion_confirms`) |
| Indicators and the network | **How the teams' networks relate** | **One shared network** (`shared_network`) |
| Indicators and the network | **Internal DNS domains** | **blank, on purpose** (see below) |
| Investigation coach and models | **Coach mode** | **Guided** |
| Investigation coach and models | **Lock the coach mode** | **On** (locked) |
| Investigation coach and models | **Model policy** | **Off (no AI)** |
| Investigation coach and models | **PII redaction** | **Off** (no model calls are made anyway) |
| Play mode and exports | **Replay cluster window (seconds)** | blank (the default) |
| Play mode and exports | **Allow standalone HTML replays for TLP:AMBER+STRICT and TLP:RED** | **Off** (default) |
| Retention and legal hold | **Retention (days)** | blank (keep everything) |
| Retention and legal hold | **Legal hold** | **Off** |

**Internal DNS domains stays empty on purpose.** Story 01 sets it; this story keeps the duplicate that comes from the portal server being listed by its FQDN while the logs use its short name, so the hunters meet the merge suggestion and the Merge systems dialog. (Checked: the suggestion appears with the field empty.) With it empty, campus names the department doesn't hold, such as `ns-core-01.campus.northgate.test`, read as public domains; they are noise and stay untagged.

Set **How the teams' networks relate** to **One shared network before any team links systems** (the page warns about this): a linked system is then the same machine for every department, and containment and the COP reach all three.

### Display labels

In the **Display labels** panel, set only these; leave every other label blank (so it keeps its default):

| Label key | Value |
|---|---|
| `workspace` | `Department` |
| `workspaces` | `Departments` |
| `intel_cell` | `Fusion cell` |

Leave `management` (Management), `gold` (Gold team), `bulletin`/`bulletins` (Bulletin/Bulletins) and `investigation`/`investigations` at their defaults. Do **not** press **Exercise labels** (it would also rename the bulletin and Gold labels and is not what this story wants). **Save**.

The coach mode is **guided and locked**, so the per-department coach override on the Workspaces page is ignored; you do not need to set it. (The model policy is Off, so the coach falls back to its question bank — this story measures the question bank's prompts, not a model.)

## 3. Admin → Pipeline

Leave the default pipeline **`[Fusion cell, Management]`** (the page shows the renamed labels). The Fusion cell reviews first and the Fusion lead's version check gates the forward into Management; Management is the last stage and accepts. No external stage. **Save pipeline** only if you changed something.

## 4. Admin → Action catalog

Keep the five seeded actions; confirm their executor groups match the table, then **Save** only if you edited anything:

| Key | Label | Platform | Executor group | Target type |
|---|---|---|---|---|
| `block_ip_firewall` | Block IP or CIDR at the firewall | pfSense | `gold` | ip |
| `block_dns` | Block or sinkhole a DNS name | Active Directory DNS | `gold` | domain |
| `lockout_user` | Lock out or disable a user account | Active Directory | `gold` | user |
| `isolate_host_edr` | Network-contain a host | CrowdStrike Falcon | `gold` | host |
| `isolate_subnet_router` | Isolate a subnet or change routing / ACLs | Core routers | `netops` | subnet |

This story uses **Network-contain a host** (gold → FS-CORE-01 and infected workstations), **Isolate a subnet** (netops → the student lab subnet, a CIDR target), **Block IP or CIDR at the firewall** (gold → the worm C2) and **Block or sinkhole a DNS name** (gold → the C2 domain).

## 5. Admin → Workspaces, then Users

1. **Workspaces → Import CSV** with `teams.csv`. Three departments are created: Engineering (`ENG`), Finance & Admin (`FINA`), Student Services (`STU`).
2. **Users → Import CSV** with `users.csv`. Twelve people are created. The import result callout must read **12 created, 0 updated** with no error lines. (The admin from step 1 is unaffected; the file does not touch `admin@northgate.test`.)

Everyone's password is `Northgate-Hunt-2026!` (the admin's is `Northgate-Admin-2026!`). All sign in with a password.

## 6. Environment — each department imports its systems

Sign in as a member of each department and, on **Environment → Import systems CSV**, upload and **accept** the department's file, then set its subnets and other rows from `env-<team>.md`:

- Engineering (sign in as `dana@northgate.test` or `theo@northgate.test`): `env-eng.csv`, then `env-eng.md`.
- Finance & Admin (`priya@` or `sam@`): `env-finadmin.csv`, then `env-finadmin.md`.
- Student Services (`lena@` or `marco@`): `env-studentsvc.csv`, then `env-studentsvc.md`.

## 7. Fusion cell — build and release the COP

Sign in as the Fusion lead `felix@northgate.test` and follow `intel.md`: create the threat actor, build the COP from `cop-build.csv` (**Intel → COP → Build from a CSV or diagram**), then release it to all three departments. Each department then imports it from the COP banner (see the department role files in `script/`).

The order that matters: organization settings (step 2) **before** teams link systems; the COP is built and released **after** the departments import their own assets, so the Link candidates tab can match the shared core systems.
