# Setup: create and configure the Halcyon Maritime organization

Do these in order. All of it is done once, by the facilitator (admin), before the session. The
commands assume the dev stack is up (DEV.md); for the Docker stack, replace the CLI call as noted.

## 1. Create the organization and its admin

Default labels, so do **not** pass `--exercise`. The password meets the 12-character policy.

```bash
docker compose exec app bluemeld create-org \
    --name "Halcyon Maritime" --slug halcyon \
    --admin-email admin@halcyon.test --admin-password 'Halcyon-Hunt-2026!'
```

(Local dev without Docker: `bluemeld create-org --name "Halcyon Maritime" --slug halcyon
--admin-email admin@halcyon.test --admin-password 'Halcyon-Hunt-2026!'`.)

Then open the app and sign in as `admin@halcyon.test` / `Halcyon-Hunt-2026!`.

## 2. Admin -> Organization

Set each control exactly:

| Section | Control | Value |
|---|---|---|
| General | Organization name | `Halcyon Maritime` |
| General | Local accounts | **on** |
| Indicators and the network | Who decides what is an IOC | **Analysts' flags count at once** (`review_cell`) |
| Indicators and the network | How the teams' networks relate | **Separate enclaves (typical for exercises)** (`separate_enclaves`) |
| Indicators and the network | Internal DNS domains | `halcyon.test` |
| Investigation coach and models | Coach mode | **Operational** |
| Investigation coach and models | Lock the coach mode | **on** |
| Investigation coach and models | Model policy | **Off (no AI)** |
| Investigation coach and models | PII redaction | **off** |
| Play mode and exports | Replay cluster window (seconds) | blank (default) |
| Play mode and exports | Allow standalone HTML replays for AMBER+STRICT and RED | **off** |
| Display labels | all fields | **blank** (use the defaults) |
| Retention and legal hold | Retention (days) | blank (keep forever) |
| Retention and legal hold | Legal hold | **off** |

Click **Save**. The toast reads "Organization settings saved".

Why these: `review_cell` lets a hunter's IOC flag count at once (and lets the Intel cell clear or
confirm it); `separate_enclaves` keeps each team's systems its own and makes cross-team work visible
only to Intel; `halcyon.test` as an internal DNS domain makes `fs-port-03.halcyon.test` the
machine FS-PORT-03 rather than a public domain (`.test` is otherwise a public TLD), so pasted logs
that name a host by its FQDN land on the right system; operational coach + model policy off means the coach falls back to the question bank
(no model calls), which is what a no-AI exercise wants; default labels keep "Intel cell",
"Management", "Gold team", "Bulletin" on screen.

## 3. Pipeline

Leave the default `[intel, management]`. Open **Admin -> Pipeline** once so the default is created,
confirm the two stages (the Intel cell first, Management last), and **Save pipeline** if prompted.
No external stage.

## 4. Action catalog

Leave the seeded actions. Confirm **Admin -> Action catalog** lists, enabled:

- **Lock out or disable a user account** -> executor group `gold` (used to disable
  `HALCYON\svc-replication`).
- **Block or sinkhole a DNS name** -> `gold` (used to block `cdn.vessel-tracking.example`).
- **Block IP or CIDR at the firewall** -> `gold`.
- **Network-contain a host** -> `gold`.
- **Isolate a subnet or change routing / ACLs** -> `netops`.

No changes needed.

## 5. Import the teams

**Admin -> Workspaces -> Import CSV**, choose `teams.csv`. Expect the toast "2 workspace(s)
created". Confirm two teams:

- **Corporate IT** - slug `corp-it` - code **CORPIT**
- **Port Operations** - slug `port-ops` - code **PORTOP**

## 6. Import the users

**Admin -> Users -> Import CSV**, choose `users.csv`. Expect "Imported: 11 created, 0 updated." with
**no errors**. Spot-check:

- Mina (`mina@halcyon.test`) is an investigator in Corporate IT. **Confirm her "Show advanced
  tools" is off** - she is a new member, created at the model default (off). If your build seeded
  existing users to "on", open her account and turn it off so she lands in the simpler view.
- Raj (`raj@halcyon.test`): turn **Show advanced tools on** (sign in as Raj once and set it from the
  user menu, or set it in Admin if your build exposes it), so the session can compare the two views.
- Nadia (`nadia@halcyon.test`) has **no roles** and executor group **netops** - she should see only
  the Gold **Tasks** area, nothing else. This is the executor-only path; it is expected and correct.
- Marcus is Management at **AMBER**; Pilar is Management at **RED**. This difference is load-bearing
  (the AMBER+STRICT report).

## 7. Each team's environment

Sign in as a member of each team and import that team's asset CSV, then type the rows from the
`env-<team>.md` file. Do this for **both** teams:

- As **Dana** (Corporate IT lead): **Environment -> Import systems CSV**, choose `env-corp-it.csv`,
  review the 8 rows, **Accept 8 rows**. Then follow `env-corp-it.md` for subnets, services, trusts
  and baselines.
- As **Tomas** (Port Operations lead): import `env-port-ops.csv` (7 rows, **Accept 7 rows**), then
  follow `env-port-ops.md`.

Confirm each team's Systems tab shows its machines in the right band (blue for the customer subnets)
before play.

## 8. Intel before-play items

Have the Intel cell create the items in `intel.md` marked "before play" (the default **Unknown
actor** needs nothing; SALTWIND and the bulletin are created during play, see `intel.md`). For
story 01 there are no COP items.

Setup is done. Hand out the role files from `script/` and start on `script/timeline.md`.
