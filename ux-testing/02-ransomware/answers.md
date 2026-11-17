# Facilitator answer key — 02 Ransomware (Riverbend Regional Health)

The expected end state, so a facilitator can tell whether a session reached it. Times are the
fictional incident times (UTC, 2026-11-09); T+ is the session offset. All setup imports and every
artifact were validated in process against `POST /v1/investigations/{id}/findings/preview` (see the
end of this file for the per-artifact extraction and the product findings).

## Boards each team ends with

| Board | Team | Title | End state |
|---|---|---|---|
| HUNT-1 (#1) | Enterprise Hunt | GridLok ransomware intrusion | open → **closed** (KD-56 test) → **reopened** → open; **legal hold** placed |
| CLIN-1 (#1) | Clinical Systems | Hunt: GridLok ransomware active on the clinical VLAN | open, started **from the advisory** |

**Links / consolidation.** One board per team, so no within-team consolidation. The Fusion cell
links HUNT-1 and CLIN-1 **same_campaign** (a cross-workspace link, which only Intel can make) and
uses **Overlaps** to pass a note to both boards (shared: the encryptor hash, `app-ehr01`,
`RESTORE-GRIDLOK.txt`) without naming either team. Teams never see the other team's board.

## TTP reports (technique → systems, key evidence)

All attributed to **FENWICK HOLLOW**. Hunt files HUNT-T1..HUNT-T9; Clinical files CLIN-T1..CLIN-T2.

| Key | Technique | Systems (role) | Template type | Key evidence / fields |
|---|---|---|---|---|
| HUNT-T1 | T1133 External Remote Services | rbh-vpn01 (target) | template | service=VPN; account RBH\svc-reporting; source_ip 192.0.2.77 (IOC). CEF gateway, portal log |
| HUNT-T2 | T1110.003 Password Spraying | rbh-vpn01 (affected) | template | source_ip 192.0.2.77 (IOC); accounts_targeted 96; attempts 418; account that succeeded svc-reporting. Splunk spray stats + success |
| HUNT-T3 | T1078 Valid Accounts | rbh-vpn01/dc01 | template | account RBH\svc-reporting; signed in from 192.0.2.77; logon_type 3 (network, VPN). 4624 XML, DHCP pool |
| HUNT-T4 | T1003.001 LSASS Memory | jump01 (target) | template | tool mk.exe (Mimikatz, hash 0d41…); dump_file lsass.dmp; account RBH\dadmin. Falcon detection, prefetch |
| HUNT-T5 | T1021.001 Remote Desktop Protocol | adm-ws07→jump01→app-ehr01 (from/to) | template | account RBH\dadmin; logon type 10. Kibana ECS 4624 |
| HUNT-T6 | T1562.001 Disable or Modify Tools | fs-backup01, Server VLAN (affected) | base | GPO "RBH-Disable-AV"; DisableAntiSpyware=1. GPO event + registry export |
| HUNT-T7 | T1567.002 Exfiltration to Cloud Storage | fs-backup01 (source) | template | service=Other; destination_domain vaultstream-sync.example (IOC); tool rclone.exe; bytes ~296 GB; dest 198.51.100.50 (IOC). rclone detection, Zeek, firewall CEF, Splunk JSON |
| HUNT-T8 | T1490 Inhibit System Recovery | fs-backup01 (affected) | base | vssadmin delete shadows /all; wbadmin delete catalog. vssadmin output |
| HUNT-T9 | T1486 Data Encrypted for Impact | fs-files01 (affected) | template | ransom_note RESTORE-GRIDLOK.txt; extension `.gridlok` (typed field); binary_hash aec4… (IOC). Falcon encryptor, share listing, note, PsExec 7045 |
| CLIN-T1 | T1486 Data Encrypted for Impact | app-ehr01, pacs01, pacs-store01 (affected) | template | ransom_note; extension `.gridlok`; binary_hash aec4… (IOC). Falcon encryptor, share listing, note, PsExec 7045, DICOM-stop |
| CLIN-T2 | T1490 Inhibit System Recovery | ehr-db01 (affected) | base | vssadmin delete shadows after SQL shutdown. Sysmon vssadmin XML |

Discovery (AdFind `-f (objectcategory=person)`/`-subnets`, nltest `/domain_trusts`, `/dclist`) is
captured as **events + evidence** on HUNT-1 (from the Falcon Event Search and Amcache artifacts) and
cited as supporting under HUNT-T3/T4; it does not get its own report (keeps the set at ~9 techniques).

## IOC decisions (mode `fusion_confirms`)

Hunters **flag** values (they become **candidates**); the Fusion cell **confirms** or **rejects**.

Confirm (`yes`): `192.0.2.77`, `198.51.100.50`, `203.0.113.45`, `203.0.113.60`,
`vaultstream-sync.example`, encryptor hash `aec4afef…` (sha256), rclone hash `702cdfaae…` (sha256),
`RESTORE-GRIDLOK.txt` (file), JA3 `e7d705a3…`, the beacon URL `https://203.0.113.60:8443/rb/beacon`,
the note contact `fenwick.recovery@vaultmail.example`.

Leave the **encryptor hash a candidate** until the version check of HUNT-T9, so the Fusion lead sees
and clears the "IOC candidate … not vetted yet" version-check item (vet it there).

Reject / mark common (noise, not IOCs): `10.72.20.5` (dns-res01), `10.72.20.6` (wsus01),
`10.72.30.41`/`hr-ws03`, `rbh.local`, the `2001:db8:3a::15` IPv6 (Dana from home), and the internal
`10.72.0.0/16` addresses that only name own systems.

## Action requests and outcomes

| # | Action (catalog) | Target | Urgency | Path | Outcome |
|---|---|---|---|---|---|
| AR1 | Lock out or disable a user account | RBH\svc-reporting | urgent | raised→endorsed(Owen)→approved(Helen)→executed(Ray) | **executed** |
| AR2 | Lock out or disable a user account | RBH\dadmin | urgent | raised→endorsed→approved→executed(Ray) | **executed** (disable accounts, plural) |
| AR3 | Block IP or CIDR at the firewall | 198.51.100.50 (exfil dest) | urgent | raised→endorsed→approved→executed(Ray) | **executed** |
| AR4 | Block IP or CIDR at the firewall | 203.0.113.45 (C2) | urgent | raised→endorsed→approved→**failed(Ray)** | **FAILED** ("pfSense HA pair out of sync; rule not committed") |
| AR4b | Block IP or CIDR at the firewall | 203.0.113.45 (C2) | urgent | **new request** raised→endorsed→approved→executed(Ray) | **executed** (the retry: a failed request is terminal, so a new one is raised) |
| AR5 | Isolate a subnet / change routing | **10.72.30.0/24** (Staff VLAN, CIDR) | urgent | raised→endorsed→approved(Helen)→executed(**Nina**, netops) | **executed**; target is a range naming **no system** |
| AR6 | Network-contain a host | app-ehr01 (from Clinical) | urgent | raised(Clinical)→endorsed(Owen)→**denied(Helen)** | **DENIED** ("EHR must stay available for patient care; coordinate a downtime window") |

- AR5 routes to **netops**; Nina (executor group `netops`, no Gold role) works it from the Tasks
  queue and records the outcome. The approved task posts a **containment** event on HUNT-1.
- **KD-56:** Dana closes HUNT-1 at ~T+0230 while AR5 is approved but not yet executed. Nina still
  executes it, and the containment event + status cards land on the **closed** board.
- **Reopen:** at ~T+0300 Incident Command **requests an update** on HUNT-T9 (scope grew to the
  clinical VLAN), which **auto-reopens** HUNT-1.

## Legal hold and tombstoning

Dana places HUNT-1 on **legal hold** early (Board → More → **Place on legal hold…**; added this
release). A hunter who then tries to **tombstone** a redundant screenshot is refused: 409
**"Legal hold is in effect; evidence cannot be tombstoned."** Lift is not done in the base run.

## Incident Command (Management) decisions

Helen (clearance AMBER+STRICT) works the versions forwarded by the Fusion lead:
- **Accepts** HUNT-T1, T2, T3, T4, T5, T7, T8 (and CLIN-T1, CLIN-T2).
- **Returns** HUNT-T6 (Disable Defender) once: "Which servers were in OU=Servers when the GPO was
  linked? List the affected hosts." The team answers and resubmits.
- **Suggests** tying `203.0.113.60` (the second actor host) to HUNT-T7 from the version's Comments
  panel; the team applies it.
- **Comments** on HUNT-T9 and **requests an update** on it (reopens HUNT-1).
- **Exports** the accepted HUNT-T9 and HUNT-T7 versions as **PDF** and **Word (DOCX)** for the
  leadership pack (Export ▾ on the version page). STIX/MISP/JSON are not offered to her.
- **Acknowledges** the Fusion advisory on the Advisories page.

## Bulletins / brief

- One **Advisory** (TLP:AMBER) to the Clinical team: "GridLok ransomware active on the clinical
  VLAN — isolate and preserve" (see `setup/intel.md`). Clinical **starts CLIN-1 from it**.
- Optional extra: Leah publishes a **FENWICK HOLLOW brief v1** from the accepted versions (shown in
  the 60-minute demo, not required in the base run).

## Ask-Gold

Hunt asks IT Operations (from HUNT-1, **Ask {gold}**, platform CrowdStrike): "Is there persistence
on jump01, and where does it beacon?" Ray replies in the thread with the autoruns output
(`artifacts/gold/T+0135-gold-rtr-autoruns.txt`): two scheduled tasks (rclone sync, and a beacon to
`203.0.113.60:8443`). The team evidences it and flags `203.0.113.60` (confirmed by Fusion).

---

## Validation result

**Setup import:** clean. `POST /v1/admin/import/workspaces` → 2 teams. `POST /v1/admin/import/users`
→ **12 created, 0 errors**. `PUT /v1/admin/organization` accepted `ioc_mode=fusion_confirms`,
`network_model=separate_enclaves`, `retention_days=365`. Env CSVs uploaded, built and accepted:
**Hunt = 15 systems**, **Clinical = 10 systems**, both in blue space with the subnets named.

**Extractor / suggester:** validated against the **post-U2** extractor (ECS dotted keys, CEF
`suser`/`shost`, Windows XML `<Data Name>`, hash-algorithm exclusion, CIDR as a range, epoch under a
time key, Apache timestamps — all present in `boards/extractor.py` and `boards/timestamps.py`). Per
artifact, the values and events the script expects:

| Artifact | Key values extracted | Events |
|---|---|---|
| T+0005 ransom note | email fenwick.recovery@vaultmail.example; url …onion/riverbend | 0 (no timestamp) |
| T+0010 share listing | host FS-FILES01; file RESTORE-GRIDLOK.txt + the encrypted file names (the UNC path is read as a path, not an account) | 9 (the dir-listing dates) |
| T+0015 geoip | ip 192.0.2.77; ip 2001:db8:3a::15 (IPv6) | 0 |
| T+0020 spray stats | ip 192.0.2.77, 198.51.100.23, 10.72.30.41 | 3 (first/last dates) |
| T+0025 spray success | user RBH\svc-reporting; UPN svc-reporting@rbh.local; ip 192.0.2.77, 10.72.40.52; host RBH-VPN01 | 0 (US-numeric date not read, by design) |
| T+0030 CEF VPN gateway | ip 192.0.2.77; user RBH\a.khan, RBH\svc-reporting; host RBH-VPN01; **cve CVE-2026-31199**; user agent `OpenVPN-connect/3.4.6` (CEF `requestClientApplication`) | 4 (auth/connection, src+target+principal from CEF) |
| T+0035 WinXML 4625/4624 | user a.whitfield, svc-reporting (from `<Data Name>`); host dc01.rbh.local, RBH-VPN01; ip 10.72.40.52 | 2 (SystemTime) |
| T+0040 VPN syslog | ip 192.0.2.77, 2001:db8:3a::15; user RBH\svc-reporting, RBH\dana.okafor | 6 (syslog, this year) |
| T+0045 Kibana ECS RDP (NDJSON) | host adm-ws07/jump01.rbh.local/app-ehr01.rbh.local; user svc-reporting, dadmin; ip 10.72.* | **3 auth events with source, target and principal** |
| T+0050 Falcon Mimikatz (detection) | host JUMP01; user RBH\dadmin; hash 0d41…(sha256) + md5; process mk.exe/cmd.exe/lsass.exe | 1 |
| T+0055 Falcon discovery (detections) | host ADM-WS07; user RBH\svc-reporting; process adfind.exe/nltest.exe/net.exe; hash 5460…(adfind) | 3 |
| T+0058 Amcache | process adfind/mk/rclone/m/nltest; hash (sha1 column) | 5 (FirstRun dates) |
| T+0100 WinXML GPO Defender | host fs-backup01.rbh.local; **registry HKLM\…\Windows Defender and \…\Real-Time Protection (full, spaces kept)** | 1 |
| T+0102 WinXML PsExec 7045 | host fs-files01.rbh.local; process psexesvc.exe | 1 |
| T+0103 prefetch | process mk/psexec/rclone/gpupdate/mmc | 5 |
| T+0105 Splunk JSON exfil | host FS-BACKUP01; ip 198.51.100.50; domain vaultstream-sync.example; hash (ja3); user RBH\svc-reporting | **2 (epoch `_time` parsed, with destination + principal)** |
| T+0108 Falcon RTR netstat | ip 10.72.20.21, 198.51.100.50, 203.0.113.45, 10.72.20.30; process rclone/svchost; **mac 00:1b:44:11:3a:b7**; hash (ja3) | 0 |
| T+0110 rclone exfil (detection) | host FS-BACKUP01; user RBH\svc-reporting; process rclone.exe; hash 702c…(sha256) + sha1; domain vaultstream-sync.example; ip 198.51.100.50 | 1 |
| T+0112 DHCP pool | host RBH-VPN01; ip 10.72.40.52, 192.0.2.77; user RBH\svc-reporting; **mac 02:fe:9a:41:cc:18** | 3 (syslog) |
| T+0115 Zeek conn | ip 10.72.20.21, 198.51.100.50, 203.0.113.45 | 0 (epoch in a bare column, no time key — correct) |
| T+0120 CEF firewall | ip 10.72.20.21, 198.51.100.50, 203.0.113.45, 192.0.2.77; **ip 10.72.20.0/24 (CIDR)** | 3 (connection, src+target) |
| T+0122 Apache portal | ip 192.0.2.77, 203.0.113.60; user agents `python-requests/2.31` (and its Mozilla form), `OpenVPN-connect/3.4.6`, `curl/8.6.0` | **5 (Apache/NCSA timestamps; the client IP is each event's source)** |
| T+0125 vssadmin (detection) | host FS-BACKUP01; ip 10.72.20.21; process vssadmin.exe/cmd.exe; user RBH\dadmin | 1 |
| T+0130 Falcon encryptor (detection) | host FS-FILES01; ip 10.72.20.20; hash aec4…(sha256); process m.exe/psexesvc.exe; file RESTORE-GRIDLOK.txt | 1 |
| T+0135 Gold persistence (detection) | process rclone.exe; hash 702c…(sha256); url https://203.0.113.60:8443/rb/beacon | 0 |
| T+0117 clin ransom note | email, onion url | 0 |
| T+0120 clin share listing | host PACS-STORE01; file RESTORE-GRIDLOK.txt | 4 |
| T+0125 clin Falcon encryptor | host APP-EHR01; ip 10.72.10.20; hash aec4…; process m.exe/psexesvc.exe; file RESTORE-GRIDLOK.txt | 1 |
| T+0130 clin WinXML vssadmin | host ehr-db01.rbh.local; process vssadmin.exe/cmd.exe; user RBH\dadmin | 1 |
| T+0135 clin Kibana RDP | host app-ehr01.rbh.local/JUMP01; ip 10.72.10.20, 10.72.20.30; user dadmin | 1 |
| T+0140 clin DICOM stop | (no observables; service names only) | 3 |
| T+0145 clin WinXML PsExec | host app-ehr01.rbh.local; process psexesvc.exe | 1 |

**Notes for the facilitator**
- The `.gridlok` encrypted extension is not an extractable observable (an unknown file extension);
  it is **typed into** the T1486 report's "Encrypted file extension" text field. The file names
  extract without the `.gridlok` suffix, which is fine.
- FQDN vs short name: `dc01.rbh.local`/`DC01`, `jump01.rbh.local`/`JUMP01`,
  `app-ehr01.rbh.local`/`APP-EHR01` extract as distinct values that **resolve to the same system**
  (the finder matches an FQDN to its short name), which exercises the merge-suggestion path.

### Product findings

**None open.** The three limitations found in the first pass are all fixed by U2's extractor work
and re-confirmed here:
- a UNC share path (`\\fs-files01\clinical`) is now read as a path, not `DOMAIN\user`;
- a registry key with a space (`…\Windows Defender\Real-Time Protection`) is now extracted whole,
  with no bogus `DOMAIN\user` tail;
- pretty-printed/NDJSON log events now give one event per object with source, target and principal
  (the Kibana RDP NDJSON yields three `auth` events with endpoints). The Zeek `conn.log` epoch is in
  a bare `ts` column with no `key:value`, so it yields observables but no event — correct per the
  "epoch only under a time key" rule.

Benign ambiguities a careful hunter should leave untagged (good signal for the junior-hunter study):
the ransom-note ID `RBH-4417-GL` and VPN session `OVPN-6619` read as host names; the AD domain
`rbh.local` read as a host; the Windows-XML namespace URL read as a URL; `dns-res01`/`wsus01`/`hr-ws03`
as infrastructure noise. (Built-in accounts such as `LocalSystem` in the 7045 events are skipped.)
