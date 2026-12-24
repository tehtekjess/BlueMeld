# Answer key — watering-hole worm

Facilitator's reference. Labels: **Department** = workspace, **Fusion cell** = Intel cell. All hashes/addresses are the fiction bible in `setup/intel.md`.

## Boards each department should end with

| Department | Boards | Links / consolidations |
|---|---|---|
| Engineering | #1 "WKS-ENG-07 drive-by / SLATEBLOOM" (drive-by, script, dropper, beacon); #2 "SMB spread in the Engineering lab" (FS-ENG-01, LAB-ENG-01) | #2 opened from the New investigation dialog, which flags #1 under "This looks like existing work" (shared WKS-ENG-07, worm hash, C2); Dana chooses **Create anyway**, so the first movement event on WKS-ENG-07 posts an **overlap card** ("This board overlaps #1"); she **Peeks** at #1 and **Links** it as related, later **same campaign**. The two boards are **adjacent** and form the mind-map group named **"SLATEBLOOM on campus"** |
| Finance & Admin | #1 "SLATEBLOOM over SMB from the core file server" | — |
| Student Services | #1 "SLATEBLOOM: USB + SMB on the labs and portal" | **SRV-STU-APP-01 merged into srv-stu-app-01.campus.northgate.test** (a system merge, from the merge suggestion — not a board merge). Admin → Organization → **Internal DNS domains** is left empty on purpose so this duplicate and its Merge systems flow stay in the story (story 01 covers the setting); `check_merge.py` confirms the suggestion fires with it empty |

Across departments the boards meet only in the Fusion cell's view (cross-team overlaps); teams never see each other. A mind-map campaign needs two boards of one team, so only **Engineering** names the campaign **"SLATEBLOOM on campus"** (on #1 + #2); Finance & Admin and Student Services each keep one board.

## TTP reports (all attributed to DRIFT HOLLOW)

| Key | Technique | Source → Target / Affected | Key evidence |
|---|---|---|---|
| ENG-T1 | T1189 Drive-by Compromise | tri-county-herald.example → WKS-ENG-07 | proxy log, Apache logs, stats.js hash |
| ENG-T2 | T1059.001 PowerShell | WKS-ENG-07 | Falcon detection, Sysmon, check-update.ps1 hash |
| ENG-T3 | T1105 Ingress Tool Transfer | dl.winsvc-telemetry.example → WKS-ENG-07 | Kibana dropper doc, RTR, worm hash |
| ENG-T4 (on #2) | T1021.002 SMB/Admin Shares | WKS-ENG-07 → FS-ENG-01, LAB-ENG-01 | SMB 5140/4624 log (IPv4 + IPv6) |
| FINA-T1 | T1021.002 SMB/Admin Shares | WKS-FINA-03 → SRV-FINA-SQL, NAS-FINA-01 | inbound-SMB log, Falcon |
| FINA-T2 | T1570 Lateral Tool Transfer | WKS-FINA-03 → SRV-FINA-SQL | Falcon (admin-share copy, remote service), ECS |
| FINA-T3 | T1543.003 Windows Service | SRV-FINA-SQL | 7045 service install, Volatility |
| FINA-T4 | T1046 Network Service Discovery | WKS-FINA-03; affected **subnets** 10.88.20.0/24, 10.88.21.0/24 | firewall 445 sweep (subnet pick in the report) |
| STU-T1 | T1204.002 User Execution (removable media) | LAB-STU-03 | Amcache (E:\), Falcon USB, .lnk hash |
| STU-T2 | T1021.002 SMB/Admin Shares | LAB-STU-03 → SRV-STU-APP-01 (merged) | portal SMB log |
| STU-T3 | T1547.001 Registry Run Keys | LAB-STU-03, KIOSK-STU-01 | .reg export, autoruns |
| STU-T4 | T1053.005 Scheduled Task | KIOSK-STU-01 | autoruns task \Microsoft\Windows\WinSvc\UpdateCheck |

A thirteenth report is optional: a department may file **T1210 Exploitation of Remote Services** for the CVE-2026-48815 (fictional) SMB exploit, or **T1091/removable media** only if ATT&CK is imported (T1091 is not in the bundled catalog — use T1204.002 as above).

## IOC decisions (Fusion cell)

Confirm (→ `yes`): `cfg.winsvc-telemetry.example`, `203.0.113.47`, `2001:db8:f00d::47`, `dl.winsvc-telemetry.example`, `203.0.113.88`, worm SHA-256 `1ec6e61d…2222`, script SHA-256 `2b3c1909…ea4e`, stats.js SHA-256 `5a8b1262…5bed`, JA3 `e54d45f4…e098`, user agent `WinHTTP/1.0 svc-telemetry/2.6`.
Reject (→ `no`, "compromised third party"): `tri-county-herald.example`.
Common / leave: `10.88.1.53` (campus DNS), the two DCs, the proxy.
Team flags become **candidates** first (fusion_confirms); they count as IOCs only after the Fusion cell confirms them.

## Action requests and outcomes

| Request | Target | Group | Path | Outcome |
|---|---|---|---|---|
| Network-contain a host (urgent) | WKS-ENG-07 | gold | raised → endorsed → approved → executed | containment event on ENG board; host contained |
| Network-contain a host | FS-CORE-01 (shared) | gold | …executed | **contained propagates to all three departments** (audit `cop.containment_propagated`) |
| Block IP/CIDR at the firewall | 203.0.113.47 (or 203.0.113.0/24) | gold | …executed | C2 blocked; CEF shows follow-on blocked attempts |
| Block/sinkhole a DNS name | cfg.winsvc-telemetry.example | gold | …executed | C2 domain sinkholed |
| Isolate a subnet | **10.88.31.0/24** (CIDR observable, names no system) | **netops** | …executed (Nadia) | student-lab subnet isolated |

Optional: one request **denied** by Management (to exercise the denial), one Gold task **failed** (netops).

## Management

- Morgan (AMBER): accepts the AMBER versions, approves containment, acknowledges the advisory. Cannot see the TLP:RED report.
- Ola (RED): opens the TLP:RED version, runs the one-network actor replay, bulk-accepts DRIFT HOLLOW.
- Accepted versions are what Management keeps; the COP map draws DRIFT HOLLOW's accepted techniques across the shared estate.

## Bulletins / briefs / COP

- **Bulletin:** "SLATEBLOOM worm on campus" to all three departments, with the confirmed indicators + the inject URL (not the bare news domain). Management acknowledges.
- **Actor brief:** optional — Felix may publish a DRIFT HOLLOW brief vN.
- **COP releases:** #1 baseline (campus core, 7 systems, subnet 10.88.1.0/24), imported by all three; #2 baseline + red infrastructure (adds the C2), imported by all three.

## Per-artifact extractor/suggester yields (validated against `POST /findings/preview`)

Run on **6 Oct 2026** against the current extractor. ✔ = present; "events" counts the suggested events.

| Artifact | Values that must land | Events |
|---|---|---|
| eng/T+0005 proxy drive-by | 10.88.10.17 (→ WKS-ENG-07), tri-county-herald.example, dl.winsvc-telemetry.example, cfg.winsvc-telemetry.example, check-update.ps1, winsvc-telemetry.exe, both user agents (Chrome and `WinHTTP/1.0 svc-telemetry/2.6`) | 7 events (the visits): 10.88.10.17 → each site |
| eng/T+0010 Falcon | WKS-ENG-07✔(system), CAMPUS\theo.marsh, both hashes (sha256), md5, imphash, ja3, 203.0.113.47, cfg.winsvc-telemetry.example, the URL | 1 (detect time) |
| eng/T+0015 prefetch | winsvc-telemetry.exe, sc.exe, schtasks.exe, powershell.exe, worm sha256 | 4 |
| eng/T+0020 autoruns | 3 registry keys, winsvc-telemetry.exe, worm sha256 | 0 |
| eng/T+0025 zeek conn | 10.88.10.17, 203.0.113.47, fd88:10::17, 2001:db8:f00d::47, 10.88.11.10, 10.88.11.21 | 0 — Zeek TSV: `ts` is a bare column, no time key on the line (by design) |
| eng/T+0030 zeek dns | tri-county-herald.example, dl/cfg domains, 198.51.100.23, 203.0.113.88/.47, IPv6 C2, 10.88.1.53 | 0 — Zeek TSV: `ts` is a bare column, no time key on the line (by design) |
| eng/T+0035 kibana dropper | 203.0.113.88, the URL, dl domain, worm sha256, ja3, ja3s, CAMPUS\theo.marsh, user agent `WinHTTP/1.0 svc-telemetry/2.6` | 1 connection 10.88.10.17 → 203.0.113.88 |
| eng/T+0040 RTR | 203.0.113.47, IPv6 pair, winsvc-telemetry.exe, check-update.ps1, u.cfg | 4 (dir dates, day precision) |
| eng/T+0045 SMB spread | FS-ENG-01✔, LAB-ENG-01✔, CAMPUS\theo.marsh, 10.88.10.17, IPv6 | 6 (auth/movement): 10.88.10.17 → the logging host |
| eng/T+0050 Sysmon XML | wks-eng-07.campus.northgate.test, worm sha256, imphash, powershell.exe, CAMPUS\theo.marsh | 1 execution on wks-eng-07 (23 Dec 2026: the record is read whole; 2 before) |
| eng/T+0055 tasklist | winsvc-telemetry.exe, CAMPUS\theo.marsh | 0 |
| fin/T+0105 inbound SMB | WKS-FINA-03✔, SRV-FINA-SQL✔, NAS-FINA-01✔, FS-CORE-01, CAMPUS\h.vasquez | 6 (auth/movement): `Source_Address` → the logging host |
| fin/T+0110 7045 | winsvc-telemetry.exe, services.exe | 2 |
| fin/T+0115 Falcon | WKS-FINA-03✔, SRV-FINA-SQL✔, worm sha256, ja3, 203.0.113.47, C2 domain | 1 (CVE-2026-48815 extracted as `cve`) |
| fin/T+0120 zeek | the 445 peers, 203.0.113.47, FS-CORE-01, WKS-FINA-03✔, SRV-FINA-SQL✔ | 0 — Zeek TSV: `ts` is a bare column, no time key on the line (by design) |
| fin/T+0125 ECS | SRV-FINA-SQL✔, 10.88.21.11, worm sha256, 203.0.113.47 | 1 execution: SRV-FINA-SQL → the C2 |
| fin/T+0130 sched-task XML | winsvc-telemetry.exe, CAMPUS\system | 2 |
| fin/T+0135 445 sweep | eight 10.88.20/21.x systems, WKS-FINA-03✔, **CIDRs 10.88.20.0/24, .21.0/24, .20.0/23 (as ranges)** | 8 |
| fin/T+0140 Volatility | 10.88.21.11, 203.0.113.47, winsvc-telemetry.exe, sqlservr.exe, C2 domain | 2 |
| fin/T+0145 Discover | NAS-FINA-01✔, 10.88.20.13, winsvc-telemetry.exe | 3 |
| stu/T+0205 Amcache | winsvc-telemetry.exe, worm sha1 | 3 |
| stu/T+0210 .reg | run key + service keys, winsvc-telemetry.exe | 0 |
| stu/T+0215 DHCP | 10.88.40.11✔, KIOSK-STU-01✔, LAB-STU-04✔, DESKTOP-7F2K9Q, the lease IPs, **3 MACs** (the Cisco-dotted one normalized to 00:1a:2b:3c:4d:5e) | 0 — US numeric dates (`10/05/2026`) are left out as ambiguous (by design) |
| stu/T+0220 portal SMB | SRV-STU-APP-01 (**new system → merge suggestion**), srv-stu-app-01 FQDN✔, LAB-STU-03✔ | 4 (auth/movement/persistence): LAB-STU-03/04 → SRV-STU-APP-01 |
| stu/T+0225 zeek IPv6 | fd88:31::24, IPv6 C2, 203.0.113.47, LAB-STU-03/04 | 0 — Zeek TSV: `ts` is a bare column, no time key on the line (by design) |
| stu/T+0230 Falcon USB | LAB-STU-03✔, worm sha256, lnk sha256, CAMPUS\lab.student | 1 |
| stu/T+0235 kibana kiosk | KIOSK-STU-01✔, 203.0.113.47, C2 domain, URL, ja3, user agent | 1 |
| stu/T+0240 autoruns | registry key, winsvc-telemetry.exe, worm sha256 | 0 |
| news/T+0300 owner email | webmaster@/felix@ emails, subject, 198.51.100.23, the two **refanged** URLs, 203.0.113.88 | 1 delivery (from 198.51.100.23) |
| news/T+0305 apache staff | tri-county-herald.example (the vhost), 198.51.100.7, 203.0.113.9, the two /local URLs, stats.js, the Chrome and curl user agents | 4 connection (NCSA time): source the client, target the site |
| news/T+0310 apache upload | tri-county-herald.example, 203.0.113.88, the wp-admin URL, stats.js, user agent `WinHTTP/1.0 svc-telemetry/2.6` | 4 (NCSA time): source 203.0.113.88, target the site |
| fusion/T+0315 CEF | 10.88.21.11, 203.0.113.47, **203.0.113.0/24 (range)**, 10.88.40.11, LAB-STU-04, IPv6 pair | 3 connection (src/dst correct) |
| fusion/T+0320 beacon roll-up | the seven beaconing hosts, C2 domain/IP, IPv6 C2 | 7 |

### Product findings and status

Final re-run on 8 Oct 2026, with U2 fully done (setup clean; all 33 artifacts preview; the merge suggestion fires). The two Apache artifacts use `vhost_combined` (the virtual host leads each line, as in Debian's `other_vhosts_access.log`), so their events get the site as the target:

1. **Fixed by U2:** well-known principals (`NT AUTHORITY\SYSTEM` in the tasklist) are skipped; MAC addresses in the DHCP log (colon and Cisco-dotted) now extract; `CVE-2026-48815` extracts as `cve`; Apache/NCSA timestamps now suggest events; the user-agent version no longer reads as an IP (`Chrome/128.0.0.0`); the JSON-escaped `CAMPUS\\theo.marsh` in ECS reads as the domain account; UNC paths and `USB\VID_…` no longer read as `DOMAIN\user`; the XML namespace URL and the `UTF-16` prolog no longer extract; user agents now come from the Apache quoted field and ECS `user_agent.original`; Apache events take the client as the source and the vhost as the target; an ECS event takes `host.name` as where it happened.
2. **By design, no event suggestions:** the Zeek conn/dns TSVs (the epoch `ts` is a bare column; its key is only in the `#fields` header) and the DHCP log (US numeric dates are ambiguous). Hunters make those events by hand, or from the Falcon, proxy and CEF lines that carry the same moments.
3. **Fixed by U2 after the last run (story 03's artifacts are its regression tests):** Splunk 4624/5140 events run from `Source_Address` to the logging host, in tables and raw form; `| table` grids are read by column header, so eng/T+0005 gives both user agents; built-in accounts (`SYSTEM`, `LocalSystem`) are skipped, so fin/T+0125 and fin/T+0110 carry no account noise.
4. **Nothing still missed.** Every key value the scripts and TTP reports need extracts, and every timestamped source except the two by-design ones above offers events with the right ends. Backslashes were checked after S1's heredoc report: every UNC path (`\\*\C$`, `\\NAS-FINA-01\C$`), `.reg` value, JSON string and `USB\VID_…` path in story 03 is as written, so no finding here came from a collapsed backslash.
