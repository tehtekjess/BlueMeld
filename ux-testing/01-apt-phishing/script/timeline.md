# Master timeline - story 01

`T+` is the offset from the session start, not the attack's clock (the attack ran 2026-06-15,
08:12-13:30 UTC; those times live inside the artifacts). Step IDs: **CIT** Corporate IT, **POPS**
Port Operations, **I** Intel, **M** Management, **G** Gold. Hand each artifact over at its step; the
artifact's own `T+hhmm` name is the order within a team. Expected results are the short version; the
full key is in `answers.md`.

Boards this story produces:
- **CORPIT #1** (Mina) phishing -> execution -> C2 (absorbs #2 on consolidation)
- **CORPIT #2** (Raj) a beacon alert that turns out to be the same host as #1 -> consolidated into #1
- **CORPIT #3** (Dana) LSASS theft + Kerberoasting
- **PORTOP #1** (Aisha) WMI to the file server + staging
- **PORTOP #2** (Tomas) WMI to the OT jump host + exfiltration

## Phase 1 - Corporate IT opens the hunt (simpler view)

| Step | T+ | Role | Trigger / inject | Goal in BlueMeld | Artifact | Expected result |
|---|---|---|---|---|---|---|
| CIT-01 | 0000 | Mina (new) | Help-desk forwards the user's suspicious email | Open a new investigation from the observation; land on the empty board and use **Add findings** to paste the email | `corp-it/T+0000-email-phishing-lure.txt` | CORPIT #1 open; an email evidence card; chips for the sender, subject, ISO + its SHA-256, the defanged lure URLs, the relay IP; a **delivery** event suggested |
| CIT-02 | 0005 | Mina | - | Set the first hypothesis | - | Hypothesis card: "Finance workstation possibly hit by a phishing attachment." |
| CIT-03 | 0007 | Mina | Mail-gateway log | Add findings; tag the sender, recipient, ISO hash | `corp-it/T+0005-splunk-mailgw-delivery.txt` | Evidence + chips for the sender, recipient, relay and ISO hash |
| CIT-04 | 0010 | Mina | Falcon detection | Add findings; confirm the loader hash + the LNK/ISO; keep its **execution** event, on WKS-CORP-14 | `corp-it/T+0010-falcon-detection-iso-lnk-loader.txt` | Execution event on WKS-CORP-14; loader `svchost-helper.exe` + its SHA-256 and MD5 tagged |
| CIT-05 | 0012 | Mina | Falcon ingress | Add findings; tie `beacon.dll` and the C2 domain/URL in | `corp-it/T+0012-falcon-ingress-beacon-dll.txt` | beacon.dll hash + `cdn.vessel-tracking.example` + 203.0.113.50 confirmed as IOCs (review_cell: count at once) |
| CIT-06 | 0015 | Mina | Falcon RTR netstat | Add findings; make the **HTTPS beacon** connection event; note the IPv6 beacon too | `corp-it/T+0015-falcon-rtr-netstat-beacon.txt` | Connection event WKS-CORP-14 -> 203.0.113.50:443 and the IPv6 `2001:db8:4f::50`; the proxy (172.22.20.60) and DC01 (172.22.20.10) addresses left untagged as routine |
| CIT-07 | 0020 | Mina | Proxy CEF | Add findings; confirm the C2 domain/IP, the UA and JA3; see the firewall CIDR | `corp-it/T+0020-splunk-proxy-beacon-cef.txt` | Three 60-second beacon connection events; JA3 `9e42...`; the `203.0.113.0/24` block rule noted |
| CIT-08 | 0025 | Mina | Kibana ECS | Add findings; make the **DNS fallback** connection to `sync.port-authority-updates.example` | `corp-it/T+0022-kibana-beacon-connections.txt`, `corp-it/T+0025-kibana-dns-fallback.txt` | Fallback domain + 198.51.100.23 confirmed; a DNS connection event WKS-CORP-14 -> 198.51.100.23 at 09:05 |
| CIT-09 | 0030 | Raj | Sysmon EID1 + Amcache + registry | Add findings; corroborate the loader; make the persistence note | `corp-it/T+0030-sysmon-eid1-loader.txt`, `T+0035-amcache-execution.txt`, `T+0040-registry-runkey-persistence.txt` | Loader hashes corroborated; the Run key captured; a persistence angle for a report |
| CIT-10 | 0035 | Raj | Apache webmail log | Add findings; confirm the user opened the lure link | `corp-it/T+0045-apache-webmail-click.txt` | The ISO download at 08:41 and the click on the lure's confirmation link at 08:42, as two connection events from 172.22.10.14 |

## Phase 2 - the duplicate board, adjacency and consolidation

| Step | T+ | Role | Trigger / inject | Goal | Artifact | Expected result |
|---|---|---|---|---|---|---|
| CIT-11 | 0040 | Raj | A Splunk notable fires separately | Open a **second** board from the beacon alert (before realising it is the same host); notice the **overlap card** on #2 and **Peek** at #1 | `corp-it/T+0050-splunk-notable-beacon-rare-domain.txt` | CORPIT #2 open, sharing WKS-CORP-14 and `cdn.vessel-tracking.example` with #1; a line on #2 says it overlaps #1 |
| CIT-12 | 0045 | Dana (lead) | Raj tells her #2 is #1's host | **Consolidate** #2 into #1, from the overlap card on #2. Only a lead or the Intel cell can merge, so Raj asks her | - | #2 closes as merged into #1; everything moves; a duplicate-draft check runs (there are none) |

## Phase 3 - credential theft board

| Step | T+ | Role | Trigger / inject | Goal | Artifact | Expected result |
|---|---|---|---|---|---|---|
| CIT-13 | 0050 | Dana | Falcon LSASS detection | Open CORPIT #3; Add findings; keep its event, **Credential access** on WKS-CORP-14 | `corp-it/T+0055-falcon-detection-lsass-dump.txt` | #3 open; LSASS minidump via comsvcs captured; loader as parent |
| CIT-14 | 0055 | Dana | Volatility | Add findings; corroborate the injected loader and the live C2 socket | `corp-it/T+0100-volatility-malfind.txt` | malfind/netscan tie `svchost-helper.exe` to the C2; `beacon.dll` hash again |
| CIT-15 | 0100 | Dana | DC01 4769 XML + Splunk stats + Falcon Kerberoast event | Add findings; tag `HALCYON\svc-replication`; make the **Kerberoasting** picture with the events suggested: the ticket request, **Authentication** WKS-CORP-14 -> DC01, and the loader asking for it, **Credential access** on WKS-CORP-14 | `corp-it/T+0105-winsec-4769-kerberoast.txt`, `T+0110-splunk-4769-stats.txt`, `T+0115-falcon-eventsearch-kerberoast.txt` | RC4 (0x17) TGS burst for svc-replication from WKS-CORP-14; the account tagged |
| CIT-16 | 0105 | Dana | Kibana logon | Add findings; show the stolen account in use | `corp-it/T+0120-kibana-logon-svc-replication.txt` | 4648 using svc-replication from WKS-CORP-14 |
| CIT-17 | 0108 | Mina | - | **Change the hypothesis** | - | "Targeted intrusion: phish -> loader -> credential theft and Kerberoasting; lateral movement likely." |
| CIT-18 | 0110 | Dana | - | Link CORPIT #1 and #3 as **same campaign**; on the **mind map**, name the campaign and write a short theory | - | A campaign "SALTWIND - Corporate" over #1 and #3 |

## Phase 4 - reporting (Corporate IT)

| Step | T+ | Role | Goal | Report | Expected result |
|---|---|---|---|---|---|
| CIT-19 | 0115 | Mina | Report the C2 in the **step-by-step** TTP drawer (she is in the simpler view) | CORPIT-T1 T1071.001 | Draft with the technique, systems, the beacon events and evidence; waive any recommended gap with a reason; submit. Actor left as **Unknown actor**. |
| CIT-20 | 0120 | Raj | Report phishing, execution, PowerShell, DNS, persistence in the **full form** | CORPIT-T2 T1566.001, T3 T1204.002, T4 T1059.001, T5 T1071.004, T6 T1547.001 | Five drafts, submitted; all **Unknown actor** |
| CIT-21 | 0125 | Dana | Report the credential theft and Kerberoasting | CORPIT-T7 T1003.001, T8 T1558.003 | Two drafts submitted; **Unknown actor** |
| CIT-22 | 0120 | Mina | **Ask Gold**: can they pull a memory capture / the JA3 before the host is reimaged? | - | A Gold assistance ticket opens on CORPIT #1 |
| CIT-23 | 0122 | Raj | **Request action**: block the C2 domain `cdn.vessel-tracking.example` | AR2 block_dns | Action request raised on CORPIT #1, routed to `gold` |
| CIT-24 | 0124 | Dana | **Request action**: disable `HALCYON\svc-replication` | AR1 lockout_user | Action request raised on CORPIT #3, routed to `gold` |

## Phase 5 - Port Operations finds the other half

| Step | T+ | Role | Trigger / inject | Goal | Artifact | Expected result |
|---|---|---|---|---|---|---|
| POPS-01 | 0040 | Aisha | 4648 + WMI on FS-PORT-03 | Open PORTOP #1; Add findings; make the **WMI lateral movement** event from WKS-CORP-14 | `port-ops/T+0000-splunk-4648-wmi-fileserver.txt` | PORTOP #1 open; a movement event 172.22.10.14 -> FS-PORT-03 as svc-replication (WMI) |
| POPS-02 | 0045 | Aisha | Falcon tree + SMB + 4688 XML + Sysmon 11 | Add findings, each with its event; show the archive being built on the share, and **tag `arch_portops.7z` by hand** (a file inside a path isn't picked out) | `port-ops/T+0005-falcon-tree-wmi-archive.txt`, `T+0010-winsec-4688-archive-staging.txt`, `T+0015-kibana-smb-adminshare.txt`, `T+0020-sysmon-eid11-archive.txt` | 7za staging `arch_portops.7z` (password redacted by the sensor); the 7-Zip binary's hash; the admin$ hop as a movement event |
| POPS-03 | 0055 | Aisha | - | Set the hypothesis: "A Corporate credential is being used over WMI to stage data on the port file server." | - | Hypothesis card on PORTOP #1 |
| POPS-04 | 0100 | Tomas | Falcon WMI to jump host | Open PORTOP #2; Add findings; change the suggested **Connection** to **Lateral movement**: the move into the **OT** segment | `port-ops/T+0025-falcon-wmi-to-jumphost.txt` | PORTOP #2 open; a movement event FS-PORT-03 -> JUMP-OT-01 |
| POPS-05 | 0105 | Tomas | Firewall CEF + Zeek conn/dns + netstat | Add findings; keep the **beacon** and the **exfil** connections; flag the C2 and exfil values as IOCs | `port-ops/T+0030-splunk-firewall-jumphost-beacon.txt`, `T+0035-zeek-conn-exfil.txt`, `T+0040-zeek-dns-exfil.txt`, `T+0055-jumphost-netstat.txt` | Beacon from 172.22.40.5; a 48 MB PUT to `updates.blue-anchor-cargo.example` / 198.51.100.77 |
| POPS-06 | 0110 | Aisha | auth.log + bash history | Add findings; show the SSH into the Linux jump host and the curl exfil | `port-ops/T+0045-jumphost-authlog.txt`, `T+0050-jumphost-bash-history.txt` | SSH as svc-replication from FS-PORT-03; `curl -T arch_portops.7z` to the exfil host |
| POPS-07 | 0112 | Tomas | DHCP lease | Add findings without its events; add the MAC to JUMP-OT-01's identifiers (a MAC is not an event endpoint) | `port-ops/T+0100-dhcp-ot-lease.txt` | MAC `02:1c:aa:4f:9b:0a` tied to JUMP-OT-01's system, not made an event endpoint |
| POPS-08 | 0114 | Tomas | Falcon exfil detection | Add findings; keep its **exfiltration** event | `port-ops/T+0060-falcon-detection-exfil.txt` | Exfil event JUMP-OT-01 -> 198.51.100.77 |
| POPS-09 | 0116 | Tomas | - | Link PORTOP #1 and #2 **same campaign**; name the campaign on the mind map | - | Campaign "SALTWIND - Port Operations" over #1 and #2 |
| POPS-10 | 0118 | Aisha | - | Report WMI and staging | PORTOP-T1 T1047 (#1), PORTOP-T2 T1560.001 (#1) | Two drafts submitted; **Unknown actor** |
| POPS-11 | 0120 | Tomas | - | Report WMI to OT and exfiltration | PORTOP-T3 T1047 (#2), PORTOP-T4 T1041 (#2) | Two drafts submitted; **Unknown actor** |

## Phase 6 - Intel review, attribution, IOCs, version check

| Step | T+ | Role | Goal | Expected result |
|---|---|---|---|---|
| I-01 | 0125 | Ivan | Work the **Queue**: claim the submitted reports | Reports move to Intel review |
| I-02 | 0128 | Ivan | **Cross-team overlaps**: see the values on both teams' boards | `cdn.vessel-tracking.example`, 203.0.113.50, 172.22.10.14 and WKS-CORP-14 (Corporate's patient zero, seen by Port Operations as the WMI source), the beacon.dll hash, and `HALCYON\svc-replication` once flagged - each in two workspaces. Pass a note to the boards without naming the other team. |
| I-03 | 0132 | Ivan | **IOC vetting** (`review_cell`): confirm the SALTWIND indicators; clear the noise | Per the table in `intel.md` |
| I-04 | 0135 | Lena | Create and curate **SALTWIND**; **re-attribute** every report from Unknown actor to SALTWIND | Reports now under SALTWIND; origin-board cards recorded |
| I-05 | 0138 | Ivan | **Comment to the team** on PORTOP-T3 (ask for the principal on the OT movement) with a canned question; then **Return** it | PORTOP-T3 returns to Port Operations with a question |
| I-06 | 0140 | Ivan | **Hold** CORPIT-T8 (Kerberoast) pending DC log confirmation | CORPIT-T8 flagged held; a system card on CORPIT #3 |
| I-07 | 0142 | Tomas | Resubmit PORTOP-T3 with the principal and auth.log evidence | PORTOP-T3 back in review |
| I-08 | 0145 | Lena | Set TLP: **CORPIT-T7 (LSASS) = AMBER+STRICT**; the others AMBER | TLP marks set on the reports |
| I-09 | 0148 | Lena | **Version check** each forwarded report: write the Management text and change note, release the right evidence, clear any version-check item, then **forward** into Management | Versions v1 created; CORPIT-T7 forwarded at AMBER+STRICT |

## Phase 7 - Management decisions (the AMBER+STRICT contrast)

| Step | T+ | Role | Goal | Expected result |
|---|---|---|---|---|
| M-01 | 0152 | Marcus (AMBER) | Open the **Dashboard**; read and **accept** the C2 report CORPIT-T1 (AMBER) | Accepted; team and Intel notified |
| M-02 | 0154 | Marcus | **Request an update** on CORPIT-T1: "tie in the DNS fallback and the IPv6 beacon" | CORPIT-T1 returns to the team after acceptance; v1 stays the record |
| M-03 | 0156 | Marcus | Look for CORPIT-T7 (LSASS) | **It is not on his dashboard** - AMBER+STRICT is above his clearance; opening its URL says "not available" |
| M-04 | 0158 | Pilar (RED) | Open the Dashboard; **CORPIT-T7 is there**; read and **accept** it | Accepted; the AMBER+STRICT report is decided only by the RED manager |
| M-05 | 0200 | Pilar | Open the **live investigation** behind a version and post a **question to Corporate IT**: "Was svc-replication's password rotated and sessions revoked?" | A Management card/question lands on the team's board |
| M-06 | 0202 | Marcus | **Return** PORTOP-T2 (staging) with feedback: "name the destination share and the archive size" | Returns to Port Operations; team resubmits (optional) |
| M-07 | 0204 | Pilar | **Acknowledge** the SALTWIND brief and the bulletin; **export** the C2 report as PDF for a leadership read | Acknowledgements recorded; PDF downloaded, TLP-stamped |

## Phase 8 - the fast lane (Gold) and the brief/bulletin

| Step | T+ | Role | Goal | Expected result |
|---|---|---|---|---|
| G-01 | 0130 | Gabe (Gold) | Answer Mina's **Ask Gold** ticket: how to pull a memory image and the JA3 before reimage; **resolve** it | A Gold reply lands on CORPIT #1; ticket resolved |
| I-10 | 0150 | Ivan | **Endorse** AR2 (block the C2 domain) and AR1 (disable svc-replication) | Both go to Management |
| M-08 | 0151 | Pilar | **Approve** AR1 and AR2 | Routed to `gold`; appear in Gold Tasks |
| G-02 | 0205 | Gabe | **Mark executed** AR1 (disable `HALCYON\svc-replication`) | Containment event on CORPIT #3 with svc-replication as its principal; the map shows no system contained |
| G-03 | 0207 | Gabe | **Mark executed** AR2 (block `cdn.vessel-tracking.example`) | Containment event on CORPIT #1; the map shows the domain's system as touched, not contained |
| I-11 | 0210 | Lena | Publish **SALTWIND brief v1** (AMBER) and the **bulletin** to both teams | Management notified; both teams see the bulletin |

## Phase 9 - wrap

| Step | T+ | Role | Goal | Expected result |
|---|---|---|---|---|
| ALL-01 | 0215 | everyone | Confirm each board, report, IOC decision, action, and decision matches `answers.md` | The facilitator notes any divergence |
