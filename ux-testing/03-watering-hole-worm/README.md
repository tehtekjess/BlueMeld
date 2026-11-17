# 03 — Watering-hole worm (Northgate Polytechnic)

## Synopsis

A regional news site, `tri-county-herald.example`, is compromised and serves a drive-by download to staff who read it. One engineer's workstation (WKS-ENG-07) pulls a PowerShell script, then the **SLATEBLOOM** worm (fictional), which spreads over SMB — using a fictional SMB flaw, **CVE-2026-48815** — across the subnets of all three departments, through the shared central file server **FS-CORE-01**. It also travels on a student USB drive and shows up in DHCP leases on the library wifi. The operator is tracked as the activity cluster **DRIFT HOLLOW**.

Three departments hunt their own slice; the **Fusion cell** sees the whole campus, builds and releases the common operating picture, confirms the indicators, and pushes one advisory to everyone. Containment on the shared file server propagates to every department. This story is the **breadth** story: many systems, subnet picks, merge suggestions, the network map and replay, cross-team overlaps, a COP release-and-import loop, and an org-wide bulletin.

It is deliberately unlike stories 01 and 02: **web- and network-centred** sources (proxy, Zeek, Apache, Kibana, DHCP, firewall CEF) rather than phishing email or ransomware host tooling; a **shared network** with an Intel-built COP; **three** departments; and the first story to lean on IPv6, MAC addresses, epoch and Apache timestamps, and a short-name-vs-FQDN merge.

## The organization

Northgate Polytechnic (slug `northgate`), a fictional polytechnic. Settings: network model **shared network** (COP built by the Fusion cell from a CSV and released; each department imports), IOC mode **fusion_confirms**, coach **guided and locked**, model policy **off**. Labels: workspace → **Department** / **Departments**, Intel cell → **Fusion cell**. Internal addressing is `10.88.0.0/16`, with unique-local IPv6 `fd88:10::/64` and `fd88:31::/64` on the dual-stack floors; external fiction is RFC 5737 (`198.51.100/24`, `203.0.113/24`) and IPv6 `2001:db8::/32`; domains end in `.example` / `.test`.

## Cast (one account per role)

Password for everyone below: `Northgate-Hunt-2026!` (the admin's is `Northgate-Admin-2026!`).

| Person | Email | Role | Department | Clearance | Executor groups | View |
|---|---|---|---|---|---|---|
| Theo Marsh | theo@northgate.test | Investigator | Engineering | AMBER | — | **simpler** |
| Dana Okafor | dana@northgate.test | Lead | Engineering | AMBER | — | advanced |
| Sam Breck | sam@northgate.test | Investigator | Finance & Admin | AMBER | — | **simpler** |
| Priya Raman | priya@northgate.test | Lead | Finance & Admin | AMBER | — | advanced |
| Marco Diaz | marco@northgate.test | Investigator | Student Services | AMBER | — | **simpler** |
| Lena Ford | lena@northgate.test | Lead | Student Services | AMBER | — | advanced |
| Ingrid Vale | ingrid@northgate.test | Fusion analyst (`intel`) | — | AMBER | — | advanced |
| Felix Crane | felix@northgate.test | Fusion lead (`intel_lead`) | — | RED | — | advanced |
| Morgan Hale | morgan@northgate.test | Management | — | AMBER | — | — |
| Ola Bright | ola@northgate.test | Management | — | RED | — | — |
| Gabe Innes | gabe@northgate.test | Gold team | — | AMBER | gold | — |
| Nadia Prem | nadia@northgate.test | Gold team | — | AMBER | netops; gold | — |
| Administrator | admin@northgate.test | Admin | — | RED | — | — |

A junior hunter in the **simpler view** in every department (Theo, Sam, Marco), and an advanced-tools lead in each (Dana, Priya, Lena).

## What it exercises (feature checklist by screen)

- **Admin:** create-org; Organization settings (shared network, fusion_confirms, guided+locked coach, model policy off); display labels; the default pipeline; Users and Workspaces **CSV import**; the action catalog with `gold` and `netops` groups; audit and agent logs.
- **Environment (each department):** **Import systems CSV** and review/accept (65 systems across three files); subnets incl. **IPv6 subnets**; services, trusts, baselines; the **COP release banner** and **Review and import**.
- **Board (investigator):** the composer and **Add findings**; the **"what's next" strip** and **simpler view** for the juniors; tagging; **IOC flags** (candidates under fusion_confirms); **events** from log lines; the **step-by-step TTP report** and the full form; **subnet picks** in a report's system field; **Ask Gold**; **Request action**; **Replay**.
- **Systems / map:** the **network map** across red/grey/blue with subnet tiles; VMs on hosts (`runs_on`); a **merge suggestion** (short name vs FQDN) and accepting it; the **system panel**.
- **Mind map:** campaigns ("SLATEBLOOM on campus"), questions, and the ATT&CK matrix filtered to the campaign.
- **Fusion console:** **IOCs** (confirm/reject/common); **Overlaps** and posting a cross-team note; **COP** build-from-CSV, link candidates, two **releases**; **Queue**, **review**, the **version check**; **Questions** to/from teams; the **advisory (bulletin)** composer with the "not an IOC" warning; **Actors** (DRIFT HOLLOW).
- **Management:** the dashboard by actor and team; **accept / return / bulk-accept**; **TLP clearance** hiding a RED report from the AMBER manager; **Replay in context**; the one-network **actor replay** across the COP; acknowledging the advisory; **approve / deny** action requests; exports.
- **Gold:** **Tasks** for the `gold` and `netops` groups; executing containment and the **CIDR subnet isolation**; **shared-network containment propagation**; answering an **Ask Gold** thread; a failed task.
- **Cross-cutting:** shared network; COP release-and-import; cross-team overlaps and the Fusion cross-team view; IPv6; MAC addresses; epoch and Apache timestamps; defanged URLs.

## Timing

- **Setup:** about 30–40 minutes (create-org, the Admin settings, two CSV imports, three asset imports plus the environment tabs, the COP build and release #1). `setup/org.md` is the checklist.
- **Full run:** about 2 hours end to end (the `script/timeline.md` steps, all roles).
- **Demo:** a 30-minute and a 60-minute cut in `script/demo.md`.

## Folder map

- `setup/` — `org.md`, `teams.csv`, `users.csv`, `env-<team>.csv` + `env-<team>.md` (×3), `cop-build.csv`, `intel.md`.
- `artifacts/` — 33 paste-ready files across `engineering/`, `finance-admin/`, `student-services/`, `news-site/`, `fusion/`.
- `script/` — `timeline.md`, one file per area (`engineering`, `finance-admin`, `student-services`, `fusion`, `management`, `gold`, `admin`), and `demo.md`. Each area file gives the junior hunter and the lead their goals separately.
- `answers.md` — the facilitator key: boards, reports, IOCs, action outcomes, Management decisions, releases, and the validated per-artifact extractor yields with the product findings.
