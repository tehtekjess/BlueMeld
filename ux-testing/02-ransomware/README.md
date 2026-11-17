# 02 — Ransomware at Riverbend Regional Health

## Synopsis (three lines)

Overnight, a ransomware affiliate (**FENWICK HOLLOW**) sprays the VPN, signs in on a valid service
account, maps the domain with AdFind and nltest, dumps credentials with Mimikatz, moves by RDP to
the servers, disables Defender through a GPO, exfiltrates ~296 GB with rclone to fictional cloud
storage, deletes shadow copies, and detonates **GridLok** ransomware across the estate. The Enterprise
Hunt team reconstructs the whole chain under time pressure while the Clinical Systems team, prompted
by a Fusion advisory, works the encryption on the clinical VLAN. This story is about **speed and
coordination**: urgent action requests, a legal hold, a failed-then-retried containment, a denial,
and a leadership export — with a junior hunter on each team in the simpler view.

## The organization

Riverbend Regional Health (slug `riverbend`), a regional health system. AD domain `rbh.local`
(NetBIOS `RBH`), internal network `10.72.0.0/16`. Custom labels: **Incident Command** (Management),
**IT Operations** (Gold), **Fusion cell** (Intel), **Advisory** (bulletins), **Hunter**
(investigator). Settings: IOC mode `fusion_confirms`, network model **separate enclaves**, coach
**Training** with model policy **Off** (the offline coach), retention 365 days, board-level legal
hold placed during play. Full setup in `setup/org.md`.

## Cast

| Person | Email | Role | Team | Clearance | Executor groups | View |
|---|---|---|---|---|---|---|
| Dana Okafor | dana.okafor@riverbend-health.test | Lead | Enterprise Hunt | AMBER | — | advanced |
| Marcus Bell | marcus.bell@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — | advanced |
| Priya Raman | priya.raman@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — | advanced |
| Tomas Reyes | tomas.reyes@riverbend-health.test | Hunter | Enterprise Hunt | AMBER | — | advanced |
| **Grace Liu** | grace.liu@riverbend-health.test | Hunter (**new**) | Enterprise Hunt | AMBER | — | **simpler** |
| Carmen Ortiz | carmen.ortiz@riverbend-health.test | Lead | Clinical Systems | AMBER | — | advanced |
| **Ben Adeyemi** | ben.adeyemi@riverbend-health.test | Hunter (**new**) | Clinical Systems | AMBER | — | **simpler** |
| Owen Fischer | owen.fischer@riverbend-health.test | Fusion analyst | Fusion cell | RED | — | advanced |
| Leah Brandt | leah.brandt@riverbend-health.test | Fusion lead | Fusion cell | RED | — | advanced |
| Helen Marsh | helen.marsh@riverbend-health.test | Incident Command | Management | AMBER+STRICT | — | advanced |
| Ray Castillo | ray.castillo@riverbend-health.test | IT Operations | Gold | AMBER | gold; netops | advanced |
| Nina Park | nina.park@riverbend-health.test | NetOps executor | (executor only) | AMBER | netops | advanced |

Passwords are in `setup/users.csv`. Grace and Ben leave **Show advanced tools** off (new members
default to the simpler view); everyone else turns it on.

## What it exercises (feature checklist by screen)

- **Admin:** create-org; Organization settings (custom labels by hand, IOC mode, network model,
  Training coach, model policy off, retention); Workspaces CSV import; Users CSV import; Action
  catalog (confirm the `netops` subnet-isolation row).
- **Environment (both teams):** Import systems CSV → review → accept; subnets (blue space), services,
  trusts, baselines; noise left untagged / marked common.
- **Board (Hunt, simpler and advanced views):** Add findings (paste-first), the what's-next strip,
  the empty states, cards, tagging and IOC flags (fusion_confirms candidates), Make events, the
  step-by-step TTP report for 9 techniques, the full-form report, hypothesis, Request action,
  Ask Gold, **Place on legal hold**, tombstone **refused** under the hold, **Close** with requests
  in flight (KD-56) and **reopen**, draft replay.
- **Board (Clinical):** Start investigation **from an advisory**; the junior hunter in the simpler
  view; T1486/T1490 reports.
- **Fusion console:** Queue and review; IOC vetting (confirm/reject); endorse / return / decline
  action requests; the version check (release management text and event descriptions; vet the
  candidate hash); forward to Incident Command; **Overlaps** (cross-team, pass a note); compose and
  publish the **Advisory**; link the two boards same_campaign; the glossary terms.
- **Incident Command (Management):** Dashboard and Reports; accept / return / request-update;
  comment and **suggest** a change; **PDF and DOCX exports** for leadership; approve / **deny**
  action requests; acknowledge the advisory; live read of a board.
- **IT Operations (Gold):** Assistance queue (Ask-Gold reply); Tasks — execute, one **failed** and
  retried; the board read-only view. **NetOps executor** (Nina, no Gold role): Tasks only, works the
  CIDR subnet-isolation task.
- **TTP templates exercised:** T1133, T1110.003, T1078, T1003.001, T1021.001 (with templates);
  T1562.001, T1490 (base template); T1567.002, T1486 (with templates).

See `../coverage.md` for the full features × roles × stories matrix.

## Artifacts

32 text artifacts to paste (`artifacts/hunt/` 24, `artifacts/clinical/` 7, `artifacts/gold/` 1),
deliberately different from story 01: Splunk stats tables and JSON with epoch `_time`, CEF from the
VPN and firewall, Windows event XML (4624/4625/5312/7045, Sysmon), Falcon detections with process
trees and RTR output, Kibana ECS for RDP (4624, logon type 10), an rclone command line and config,
vssadmin output, the ransom note, a file-share listing with the `.gridlok` extension, Zeek conn.log,
an Apache portal log, a DHCP/MAC log, IPv6, JA3, a CVE, a MAC, a CIDR in a firewall rule, defanged
URLs, and `DOMAIN\user` plus UPN accounts.

## Timings

- **Setup:** ~35 minutes (create-org and Admin ~15; two environments ~20).
- **Full run:** ~2.5–3 hours with all twelve people.
- **Demo:** a 30-minute cut and a 60-minute cut in `script/demo.md`.

## How to run

1. Do `setup/org.md` end to end (admin), then load both environments (`setup/env-*.md`).
2. Have the Fusion cell create the actor (`setup/intel.md`).
3. Play from `script/timeline.md`; each person follows their file in `script/`.
4. Check the end state against `answers.md`.
