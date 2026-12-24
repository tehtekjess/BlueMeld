# Answer key - story 01

The facilitator's key: what a correct run ends with, and what each artifact should yield in the
extractor. Validated in a scratch BlueMeld on 2026-10-08 (see "Validation" at the end), using
`POST /v1/investigations/{id}/findings/preview` for the artifacts and `create-org` +
`import/workspaces` + `import/users` + the environment upload/accept flow for the setup. The
artifact results below are from the latest run (`preview_out6.txt`): U2's extractor and timestamp
fixes in, `halcyon.test` set as an internal DNS domain, and the attacker command lines trimmed to
detection-level summaries.

## Setup import (clean)

- `create-org --slug halcyon` succeeds; admin `admin@halcyon.test`.
- `PUT /v1/admin/organization` with `ioc_mode=review_cell`, `network_model=separate_enclaves`,
  `coach_mode=operational`, `model_policy=off`, `internal_domains=["halcyon.test"]` -> 200; the
  setting reads back as `["halcyon.test"]`.
- `import/workspaces` with `teams.csv` -> **2 created** (CORPIT, PORTOP).
- `import/users` with `users.csv` -> **11 created, 0 updated, no errors**.
- Environment: `env-corp-it.csv` -> **8 systems, 2 subnets**; `env-port-ops.csv` -> **7 systems,
  2 subnets**. All systems blue after the subnets are typed.

## Boards at the end

| Board | Team | Title (sense) | Status | Links |
|---|---|---|---|---|
| CORPIT #1 | Corporate IT | Phishing lure -> loader -> HTTPS C2 (+ the consolidated beacon board) | open | same_campaign with #3 |
| CORPIT #2 | Corporate IT | Beacon alert on WKS-CORP-14 | **merged into #1** | duplicate_of #1 |
| CORPIT #3 | Corporate IT | LSASS theft and Kerberoasting | open | same_campaign with #1 |
| PORTOP #1 | Port Operations | WMI to the file server + staging | open | same_campaign with #2 |
| PORTOP #2 | Port Operations | WMI to the OT jump host + exfil | open | same_campaign with #1 |

- Corporate IT mind-map campaign "SALTWIND - Corporate" spans #1 and #3.
- Port Operations mind-map campaign "SALTWIND - Port Operations" spans #1 and #2.
- Each team sees only its own campaign; the two never appear on one mind map (per-workspace).

## TTP reports

All start under **Unknown actor** and are **re-attributed to SALTWIND**. 12 reports: TTP numbers
count per workspace in creation order (so Corporate IT is T1..T8, Port Operations T1..T4).

| Key | Technique | Board | Source -> target system(s) | TLP | End state |
|---|---|---|---|---|---|
| CORPIT-T2 | T1566.001 Spearphishing Attachment | #1 | 192.0.2.77 (grey) -> MAIL-GW-01 / WKS-CORP-14 | AMBER | accepted (or with Mgmt) |
| CORPIT-T3 | T1204.002 User Execution | #1 | WKS-CORP-14 | AMBER | accepted |
| CORPIT-T4 | T1059.001 PowerShell | #1 | WKS-CORP-14 | AMBER | accepted |
| CORPIT-T1 | T1071.001 Web C2 | #1 | WKS-CORP-14 -> 203.0.113.50 (grey) | AMBER | accepted, then **update requested** (v1 stays the record) |
| CORPIT-T5 | T1071.004 DNS C2 | #1 | WKS-CORP-14 -> 198.51.100.23 (grey) | AMBER | accepted |
| CORPIT-T6 | T1547.001 Registry Run Key | #1 | WKS-CORP-14 | AMBER | accepted |
| CORPIT-T7 | T1003.001 LSASS Memory | #3 | WKS-CORP-14 | **AMBER+STRICT** | accepted by **Pilar (RED)**; invisible to Marcus (AMBER) |
| CORPIT-T8 | T1558.003 Kerberoasting | #3 | WKS-CORP-14 -> DC01 | AMBER | **held** by Intel, then forwarded/accepted |
| PORTOP-T1 | T1047 WMI | #1 | WKS-CORP-14 -> FS-PORT-03 | AMBER | accepted |
| PORTOP-T2 | T1560.001 Archive via Utility | #1 | FS-PORT-03 | AMBER | **returned** by Mgmt (Marcus), resubmitted |
| PORTOP-T3 | T1047 WMI | #2 | FS-PORT-03 -> JUMP-OT-01 | AMBER | **returned** by Intel (principal/SSH), resubmitted, accepted |
| PORTOP-T4 | T1041 Exfil over C2 | #2 | JUMP-OT-01 -> 198.51.100.77 (grey) | AMBER | accepted |

(The exact accept/return mix depends on how far the session runs; the load-bearing beats are:
CORPIT-T1 accept-then-update; CORPIT-T7 AMBER+STRICT seen only by RED; one Intel **return** and one
Intel **hold**; one Management **return**.)

## IOC decisions (review_cell)

A hunter's flag counts as **yes** at once; the Intel cell confirms or clears. Final state:

| Value | Type | Final | Reason |
|---|---|---|---|
| cdn.vessel-tracking.example | domain | **yes** | HTTPS C2 |
| 203.0.113.50 | ip | **yes** | C2 address |
| 2001:db8:4f::50 | ip | **yes** | C2 over IPv6 |
| sync.port-authority-updates.example | domain | **yes** | DNS TXT fallback |
| updates.blue-anchor-cargo.example | domain | **yes** | exfil host |
| 198.51.100.77 | ip | **yes** | exfil address |
| 198.51.100.23 | ip | **yes** | DNS fallback resolver (C2) |
| maritime-logistics-portal.example | domain | **yes** | phishing sender / lure host |
| 192.0.2.77 | ip | **yes** | phishing relay |
| a77ed313...025207 | hash sha256 | **yes** | loader svchost-helper.exe |
| c6c32132...3ef3900 | hash sha256 | **yes** | beacon.dll |
| 9e420aa6...92781d | hash ja3 | **yes** | TLS JA3 |
| 172.22.20.60 (PROXY-01), 172.22.20.10 (DC01) | ip | **not tagged** (or **no**, if a team flagged them) | routine internal infrastructure (noise) |

## Action requests

| # | Action | Target | Raised on | Path | Outcome |
|---|---|---|---|---|---|
| AR1 | Lock out / disable a user account | `HALCYON\svc-replication` | CORPIT #3 | raised (Dana) -> endorsed (Ivan) -> approved (Pilar) -> **executed** (Gabe) | containment event on CORPIT #3, with the account as its principal; no system shows as contained |
| AR2 | Block / sinkhole a DNS name | `cdn.vessel-tracking.example` | CORPIT #1 | raised (Raj) -> endorsed (Ivan) -> approved (Pilar) -> **executed** (Gabe) | containment event on CORPIT #1; the domain's system shows as touched, not contained |

Nothing routes to `netops`, so Nadia's Tasks stay empty (intended).

## Management decisions

- Marcus (AMBER): accepts CORPIT-T1, then **requests an update** on it; **cannot see** CORPIT-T7;
  **returns** PORTOP-T2.
- Pilar (RED): **accepts CORPIT-T7** (AMBER+STRICT); approves AR1 and AR2; posts a **question** to
  Corporate IT from the live view; acknowledges the brief; exports a PDF.
- Both acknowledge the bulletin and the SALTWIND brief.

## Brief and bulletin

- **SALTWIND brief v1**, TLP AMBER, published by Lena; both Marcus and Pilar can see and acknowledge
  it (AMBER is within both clearances).
- **Bulletin** "SALTWIND targeting maritime logistics", TLP AMBER, to **both** teams, source not
  named, carrying the confirmed IOCs and techniques T1566.001, T1071.001, T1558.003, T1047, T1041.


## Cross-team overlaps the Intel cell should see (`/intel/overlaps`)

The rule: an `ip`, `host` or `domain` value, or a `yes`/`candidate` IOC, not common, on non-merged
boards in two workspaces. Teams never see each other; this is how the Intel cell finds "two teams,
one actor".

| Value | Type | Corporate IT | Port Operations | Why it overlaps |
|---|---|---|---|---|
| cdn.vessel-tracking.example | domain | #1 (beacon) | #2 (jump-host beacon) | domain, always |
| 203.0.113.50 | ip | #1 | #2 | ip, always |
| 172.22.10.14 | ip | #1, #3 (WKS-CORP-14's address) | #1 (the WMI/SMB source) | ip, always - Port Operations is looking at Corporate's patient zero |
| WKS-CORP-14 | host | #1, #3 | #1 (named as the WMI source) | host, always |
| c6c32132...3ef3900 (beacon.dll) | hash | #1 (ingress), #3 (memory) | #2 (the jump-host relay) | once flagged as an IOC on both sides (review_cell: a flag counts at once) |
| HALCYON\svc-replication | user | #3 | #1, #2 | only if a team flags the account as an IOC |
| 2001:db8:4f::50 | ip | #1 | #2 | once tagged on both boards |

## What each artifact yields in the extractor (validated, latest run)

Key values per artifact, from `findings/preview`. `[known]` = resolves to an imported system.
`Note:` lines are what the facilitator should expect a careful hunter to fix or leave out.

### Corporate IT

- **T+0000 email** -> evidence type `email`, caption from the subject. Sender, recipient
  `j.harbor@halcyon.test`, relay `192.0.2.77`, the subject (`email_subject`), the Message-ID
  (`message_id`), ISO file + sha256 `e3c8a0...`, both lure URLs (defanged in the mail, refanged on the
  way in), `mx3.maritime-logistics-portal.example`, and `mail-gw-01.halcyon.test` as a host [known].
  A **delivery** event from 192.0.2.77. Note: `Manifest.lnk` is offered as a `process` (finding 2).
- **T+0005 mailgw** -> sender, recipient, ISO + sha256, `192.0.2.77`; 2 events of kind `other` (the
  **delivery** event comes from the email itself, T+0000).
- **T+0010 falcon detection** -> `WKS-CORP-14` [known], `HALCYON\j.harbor`, loader + sha256 `a77ed3...`
  and md5 `db0b32...`, LNK sha256 `a1ba4d...`, ISO sha256 `e3c8a0...`, the C2 URL, the process tree.
  `wks-corp-14.halcyon.test` as a host [known]. 1 event.
- **T+0012 falcon ingress** -> C2 domain, `203.0.113.50`, the beacon.dll URL + sha256 `c6c321...`, the
  loader. 1 event on WKS-CORP-14.
- **T+0015 falcon rtr netstat** -> `172.22.10.14` [known], `203.0.113.50`, IPv6 `2001:db8:4f::50`
  (bracketed, clean), `172.22.20.60`/`172.22.20.10` [known; noise: proxy and DC], C2 domain.
- **T+0020 proxy CEF** -> `172.22.10.14` [known], C2 domain + `203.0.113.50`, two C2 URLs, JA3 (typed
  `ja3`), the block rule as an `ip`/`cidr` range `203.0.113.0/24`. **3 connection events**
  172.22.10.14 -> `cdn.vessel-tracking.example`, and the user agent from `requestClientApplication`.
- **T+0022 kibana beacon** -> C2 domain/ip, JA3 and JA3S, the user agent
  `Mozilla/5.0 (...) VesselSync/4.2`, loader and its PowerShell parent, `WKS-CORP-14` [known].
  1 connection event 172.22.10.14 -> 203.0.113.50, principal `svchost-helper.exe`.
- **T+0025 kibana dns** -> `WKS-CORP-14` [known], `j.harbor`, `198.51.100.23`,
  `sync.port-authority-updates.example`, loader. **2 connection events**, one per document:
  172.22.10.14 -> 198.51.100.23 at 09:05 and WKS-CORP-14 -> 198.51.100.23 at 09:06.
- **T+0030 sysmon eid1** -> `wks-corp-14.halcyon.test` as a **host** [known] (from `<Computer>`), the
  loader + sha256/md5, the C2 URL, `HALCYON\j.harbor`, PowerShell parent. 2 events.
- **T+0035 amcache** -> loader, sha1 `06f3d7...`, cmd.exe. 2 events from the ISO `first_run` column
  (the `first_run_epoch` column is correctly not read: epoch counts only under a time key).
- **T+0040 registry run key** -> the Run key (`registry`), loader, C2 URL, OneDrive (noise). No events
  (a registry export has no times).
- **T+0045 apache webmail** -> `172.22.10.14` [known], the webmail URL, and both user agents (the
  browser's, and the loader's `VesselSync/4.2` on the confirmation click). **2 connection events**
  from 172.22.10.14; the target is left blank because an access log doesn't name its own server (the
  hunter may set the webmail server, or leave it). The campaign ID `HLC-4420` is not extracted.
- **T+0050 splunk notable** -> `172.22.10.14` [known], C2 domain + `203.0.113.50`, the user agent
  (`http_user_agent`); 1 event 172.22.10.14 -> `cdn.vessel-tracking.example`. This is why #2 overlaps
  #1.
- **T+0055 falcon lsass** (detection-level) -> `WKS-CORP-14` and `wks-corp-14.halcyon.test` [known],
  `HALCYON\j.harbor`, rundll32 /
  comsvcs.dll / lsass.exe, the loader as parent, the dump file sha256 `ad0c2d...`. 1 event.
- **T+0100 volatility** -> loader, `172.22.10.14` [known], `203.0.113.50`, beacon.dll sha256. No events
  (netscan has no line times). Note: the unbracketed `2001:db8:4f::50:443` is read as one IPv6
  address with the port merged in (finding 3).
- **T+0105 winsec 4769 XML** -> `dc01.halcyon.test` as a **host** [known], `svc-replication@halcyon.test`
  as a `user`/`upn`, `172.22.10.14` [known]. 1 event.
- **T+0110 splunk 4769 stats** -> read by column header: `j.harbor@halcyon.test` as a `user`/`upn`
  (`Account_Name`), `172.22.10.14` [known] (`Client_Address`). No events (a stats table has no
  times). Note: the `Service_Name` column (`svc-replication`, the roasted account) is not extracted
  (finding 1); the account is tagged from T+0105/T+0115.
- **T+0115 falcon kerberoast** (detection-level) -> `WKS-CORP-14` [known], `HALCYON\j.harbor`, the
  loader + sha256, and the targeted account `HALCYON\svc-replication` (`domain_account`). 1 event.
- **T+0120 kibana logon** -> `DC01` [known], `svc-replication`, `j.harbor`, `172.22.10.14` [known];
  **1 movement event** 172.22.10.14 -> DC01, principal `svc-replication`.

### Port Operations

- **T+0000 splunk 4648/wmi** -> `FS-PORT-03` and `fs-port-03.halcyon.test` [known],
  `svc-replication`, `172.22.10.14`, WmiPrvSE / svchost / cmd. **3 events**: movement
  172.22.10.14 -> FS-PORT-03, execution and discovery on FS-PORT-03.
- **T+0005 falcon tree** (detection-level, password redacted) -> `FS-PORT-03` and its FQDN [known],
  `HALCYON\svc-replication`, WmiPrvSE / cmd / 7za, 7za sha256 `4aa2e1...`, `172.22.10.14`,
  `WKS-CORP-14`. 1 event.
- **T+0010 winsec 4688 XML** (password redacted) -> `fs-port-03.halcyon.test` as a **host** [known],
  `FS-PORT-03` [known], `svc-replication`, 7za, cmd. 1 event.
- **T+0015 kibana smb** -> `172.22.10.14`, `172.22.30.20` [known], `FS-PORT-03` [known],
  `svc-replication`; **1 movement event** 172.22.10.14 -> 172.22.30.20.
- **T+0020 sysmon eid11 XML** -> `fs-port-03.halcyon.test` **host** [known], 7za,
  `HALCYON\svc-replication`. 1 event. `arch_portops.7z` is inside a path, which isn't read as a file name: the
  hunter tags it (PORTOP-T2 needs it).
- **T+0025 falcon wmi->jump** -> `JUMP-OT-01` and `jump-ot-01.halcyon.test` [known],
  `HALCYON\svc-replication`, `172.22.30.20` [known], `FS-PORT-03` [known], the relay's C2 URL,
  beacon.dll sha256 `c6c321...`, `172.22.40.5` [known]. 1 event, FS-PORT-03 -> JUMP-OT-01, kind
  `connection` (the record states no tactic, and names a web address): the hunter changes the kind to
  **movement** in the event form.
- **T+0030 firewall CEF** -> `172.22.40.5` [known], `203.0.113.50`, C2 domain, JA3 + JA3S,
  `198.51.100.77`, the exfil domain + URL, the egress rule as `ip`/`cidr` `172.22.40.0/24`.
  **2 connection events** (the beacon, and the 48 MB exfil).
- **T+0035 zeek conn** -> `172.22.40.5` [known], `203.0.113.50`, `198.51.100.77`, `172.22.30.10`
  [known]. **No events**: the epoch is a bare positional TSV column, not under a time key - correct
  (the timeline comes from T+0030 and T+0060; this is corroboration).
- **T+0040 zeek dns** -> exfil + C2 domains, `198.51.100.77`, IPv6 `2001:db8:4f::50`, `172.22.40.5`.
  No events (same reason).
- **T+0045 jumphost auth.log** -> `JUMP-OT-01` [known], `svc-replication`, `172.22.30.20` [known],
  root, relay.py. **3 events** including an **auth** event 172.22.30.20 -> JUMP-OT-01.
- **T+0050 bash history** (trimmed to two lines) -> `172.22.30.20` [known], `arch_portops.7z`, the
  exfil URL, user agent `VesselSync/4.2`. No events (no times; supporting evidence).
- **T+0055 netstat** -> IPv6 `2001:db8:4f::50:443` (port merged, finding 3), `172.22.40.5`,
  `203.0.113.50`, `198.51.100.77`, `172.22.30.20`. No events.
- **T+0060 falcon exfil** -> `JUMP-OT-01` and its FQDN [known], `172.22.40.5`, `HALCYON\svc-replication`, exfil
  URL + `198.51.100.77` + domain, `FS-PORT-03` [known]. 1 event.
- **T+0100 dhcp** -> `172.22.40.5`/`JUMP-OT-01` [known], `172.22.40.20`/`HMI-BERTH-7` [known], and the
  MACs `02:1c:aa:4f:9b:0a` and `02:1c:aa:4f:9b:21` (`mac`). 2 events. A MAC names the system; it is
  never an event endpoint (BlueMeld refuses one).

### Intel reference

- **T+0000 osint advisory** -> all SALTWIND infrastructure, the loader and beacon sha256s, the JA3,
  and `CVE-2026-31815` (`cve`). Not pasted to a team board. Note: the alias `TG-4420` is offered as a
  host (harmless here).

## Product findings (report to the owner, with the artifact and the value)

U2's extractor and timestamp fixes are in, and every earlier miss they targeted is now verified
fixed on these artifacts: the `SHA-256:` label is no longer a host; CIDRs are ranges; ECS/JSON
dotted keys, CEF fields (JA3/JA3S labels, `dhost`) and Windows event XML `<Data Name>` fields are
read; Apache timestamps make events; the schema URL in event XML is no longer extracted; a
Message-ID is a `message_id`; MACs and CVE ids are extracted. With `halcyon.test` set as an
**internal DNS domain** (`setup/org.md`), every `*.halcyon.test` name is a host that resolves to its
short-name system, so no suggested event pairs a machine with its own FQDN any more, and the
campaign ID `HLC-4420` in a URL path is no longer read as a host. Splunk Windows fields
(`Source_Network_Address`, `Target_Server`) set an event's ends, so the 4648 movement on port T+0000
is `172.22.10.14 -> FS-PORT-03`; an Apache client is the event's source; user agents are read from
Apache, Splunk (`http_user_agent`), CEF (`requestClientApplication`) and ECS (`user_agent.original`);
ECS events carry a principal; JSON documents pasted back to back give one event each; pasted tables
are read by column header. What remains, all minor:

1. **A 4769 stats table's `Service_Name` column is not read** - corp T+0110. The roasted account
   `svc-replication` (and `svc-backup`, `MSSQLSvc/db1`) in that column is not extracted, though
   `Account_Name` and `Client_Address` are. No report loses it: the account tags from T+0105 (`upn`)
   and T+0115 (`HALCYON\svc-replication`).
2. **A `.lnk` file name is offered as a `process`** (`manifest.lnk`, corp T+0000, T+0010).
3. **An unbracketed `IPv6:port` merges the port into the address** (`2001:db8:4f::50:443`, corp
   T+0100, port T+0055). Realistic ambiguity; the bracketed form (corp T+0015) is clean.

Fixed over the last three runs: the FQDN-vs-short-name self-pairs (`FS-PORT-03 ->
fs-port-03.halcyon.test`, `JUMP-OT-01 -> jump-ot-01.halcyon.test`); the `HLC-4420` host and event
target; the reversed 4648 movement; the Apache client given as the target; the back-to-back Kibana
DNS documents with no event ends (corp T+0025); the CEF user agent. One artifact was
corrected for realism, not to dodge a miss: the Splunk notable (corp T+0050) used a made-up
`dest_user_agent` field and now uses Splunk's CIM name `http_user_agent`.

Withdrawn from the earlier list: the UNC path read as `DOMAIN\user` (`PORT-03\logistics`) came from
my own artifacts, whose `\\` had been collapsed to `\` when they were written; with a real
`\\FS-PORT-03\Logistics$` path there is no misread. The `.reg` key's trailing `]` is also gone.

Expected behaviour, not a miss: epoch seconds are read only under a time key, so the positional Zeek
TSV (port T+0035, T+0040) and the Amcache `first_run_epoch` column make no events; the story's
timeline does not depend on them.

A record over several lines is one event since 23 Dec 2026: a Falcon detection's fields and a Windows
event as XML are read whole, so their events name the host, or the client and the domain controller
(corp T+0010, T+0012, T+0030, T+0055, T+0105, T+0115; port T+0005, T+0010, T+0020, T+0025, T+0060). A
detection's event is of the kind its tactic says.

**Net:** every report's key observables extract, and every timeline event the reports need is
suggested with the right ends. Events still suggested without ends are ones no report depends on
(the mail-gateway table, the Amcache rows), and the hunter can complete them in the event form.

## Attacker detail kept to detection level

The attacker-side artifacts show what an EDR detection or log line shows - process, parent, a short
representative command line, technique, severity - and no more:

- LSASS (corp T+0055): `rundll32.exe comsvcs.dll, MiniDump [arguments truncated]`, the target
  process, and the dump file's hash; no PID, path or flags.
- Kerberoasting (corp T+0115, renamed from `...-rubeus.txt`): `svchost-helper.exe kerberoast
  [arguments truncated]` and the targeted account; no output file and no ticket-hash sample.
- Staging (port T+0005, T+0010): the 7-Zip line with the archive password `[redacted]`.
- Jump-host shell history (port T+0050): only the pull and the upload, not the whole sequence.
- The loader (corp T+0010, T+0012, T+0030) and the WMI movement (port T+0000, T+0025) were already a
  process tree, a parent and one short command line each, and were kept.

## Validation method (kept in scratch, not in the repo)

Two scripts, `validate.py` (setup import) and `validate2.py` (every artifact through
`findings/preview`), run from `backend/` with `PYTHONPATH=.`
and the `backend/.venv` Python against a throwaway SQLite file. Per-artifact output:
`preview_out.txt` (before U2), `preview_out2.txt` to `preview_out5.txt` (partway), and
`preview_out6.txt` (final, with the internal DNS domain set; used above). The validation import sets
`settings.internal_domains: ["halcyon.test"]` through `PUT /v1/admin/organization`.
