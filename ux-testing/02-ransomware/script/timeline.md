# Master timeline — 02 Ransomware

T+ is minutes from session start (the SOC is paged at 08:00 UTC, 2026-11-09). The incident itself
ran overnight; the artifacts carry those UTC times. "Goal" is what to achieve in BlueMeld, written as
an outcome, not a click path. Roles: HL=Hunt lead (Dana), HU=Hunters (Marcus/Priya/Tomas/Grace),
CL=Clinical lead (Carmen), CU=Clinical hunter (Ben), FA=Fusion analyst (Owen), FL=Fusion lead
(Leah), IC=Incident Command (Helen), IT=IT Operations (Ray), NX=NetOps (Nina).

| Step | T+ | Role | Inject / trigger | Goal in BlueMeld | Expected result |
|---|---|---|---|---|---|
| A-010 | 0000 | HL | Ransom note on every clinical share | Open HUNT-1 "GridLok ransomware intrusion"; set the hypothesis; **place it on legal hold** | Open board, legal-hold badge, hypothesis card |
| A-020 | 0005 | HU(Marcus) | `T+0005-host-ransom-note` | **Add findings** (Host): get the note onto the board as evidence; flag the contact email and onion | Excerpt→evidence; email/url candidates |
| A-030 | 0010 | HU(Marcus) | `T+0010-host-share-listing` | Add findings: record the encrypted shares and the note file | Evidence; file RESTORE-GRIDLOK.txt tagged |
| A-040 | 0015 | HU(Priya) | `T+0015-geoip` + `T+0020-spray-stats` + `T+0025-spray-success` | Add findings; flag 192.0.2.77; make the spray + sign-in events | ip 192.0.2.77 candidate; events |
| A-050 | 0030 | HU(Priya) | `T+0030-cef-vpn` + `T+0040-vpn-syslog` + `T+0122-apache-portal` | Add findings; make the VPN auth + session events; note the CVE and no-MFA | auth/connection events; CVE-2026-31199 |
| A-060 | 0035 | HU(Tomas) | `T+0035-winxml-4625` + `T+0045-kibana-rdp` + `T+0112-dhcp-pool` | Add findings; make the RDP sign-in events (source, target and account come pre-filled) | 4624/4625 events; RDP chain |
| A-070 | 0050 | HU(Grace, **simpler view**) | `T+0050-falcon-mimikatz` + `T+0055-discovery` + `T+0058-amcache` + `T+0103-prefetch` | Using the what's-next strip and Add findings, get the credential-theft and discovery evidence on the board | mk.exe hash candidate; adfind/nltest events |
| A-080 | 0100 | HU(Tomas) | `T+0100-winxml-gpo-defender` + `T+0102-psexec-7045` | Add findings; record the GPO that disabled Defender and the PsExec push | GPO + 7045 evidence |
| A-090 | 0105 | HU(Priya) | `T+0105-splunk-json` + `T+0108-rtr-netstat` + `T+0110-rclone-config` + `T+0115-zeek` + `T+0120-cef-firewall` | Add findings; make the exfil events; flag 198.51.100.50, 203.0.113.45, vaultstream-sync.example | exfil events; IOC candidates; CIDR seen |
| A-100 | 0120 | HU(Tomas) | `T+0125-vssadmin` + `T+0130-falcon-encryptor` | Add findings; make the shadow-deletion and encryption events; flag the encryptor hash | T1490/T1486 evidence |
| A-110 | 0055 | HL | HUNT-1 has beacon/persistence questions | **Ask IT Operations** from the board: persistence on jump01? | Assistance ticket opened; Gold can read HUNT-1 |
| A-120 | 0100 | IT(Ray) | Assistance ticket | Reply in the thread with `T+0135-gold-rtr-autoruns`; resolve | Gold card on HUNT-1; team flags 203.0.113.60 |
| A-130 | 0110 | HL+HU | The chain is on the board | **Report techniques** HUNT-T1..T9 (step-by-step drawer for Grace, full form for the leads); attribute to FENWICK HOLLOW | 9 draft reports, systems and evidence filled |
| A-140 | 0120 | HU(Marcus) | Containment needed fast | **Request action** (urgent): lock out RBH\svc-reporting (AR1) and RBH\dadmin (AR2); block 198.51.100.50 (AR3) and 203.0.113.45 (AR4) | 4 requests raised |
| A-150 | 0125 | HU(Priya) | The spraying/foothold came through the Staff VLAN | **Request action** (urgent): isolate subnet **10.72.30.0/24** (AR5, routes to netops) | Request raised with a CIDR target, no system |
| A-160 | 0130 | FA(Owen) | Requests in the Fusion queue | **Endorse** AR1–AR5 (vetting); confirm the IOC candidates (192.0.2.77, 198.51.100.50, 203.0.113.45, 203.0.113.60, vaultstream-sync.example, rclone hash, note file); leave the encryptor hash a candidate | Endorsed requests; IOCs confirmed |
| A-170 | 0135 | IC(Helen) | Endorsed requests | **Approve** AR1, AR2, AR3, AR4; **approve** AR5 (routes to netops) | Approved; tasks appear for Ray and Nina |
| A-180 | 0140 | IT(Ray) | Approved tasks | Mark AR1, AR2, AR3 **executed**; mark **AR4 failed** ("pfSense HA pair out of sync; rule not committed") | 3 containment events; AR4 FAILED |
| A-190 | 0145 | HU(Marcus) | AR4 failed | **Request action** again for 203.0.113.45 (AR4b, urgent) → endorsed → approved → Ray executes | Retry succeeds; containment event |
| A-200 | 0150 | NX(Nina, **no Gold role**) | AR5 approved | In Tasks, mark the subnet isolation **executed** | Containment event on HUNT-1; Nina never sees Assistance |
| A-210 | 0130 | FL(Leah) | Hunt reports submitted | **Review** and **forward** HUNT-T1..T9 to Incident Command; in the version check release the management text and event descriptions; **vet the encryptor hash** candidate | Versions created; candidate cleared |
| A-220 | 0200 | IC(Helen) | Versions awaiting | **Accept** HUNT-T1..T5, T7, T8; **return** HUNT-T6 ("list the affected servers"); **suggest** tying 203.0.113.60 to HUNT-T7; comment | Accept/return/suggest recorded |
| A-230 | 0205 | HL | HUNT-T6 returned | Answer the questions; resubmit; the team **applies** the suggestion on HUNT-T7 | T6 re-submitted; suggestion applied |
| A-240 | 0210 | HU(Tomas) | A redundant screenshot | Try to **tombstone** it → refused under the legal hold | 409 "Legal hold is in effect…" |
| A-250 | 0145 | FL(Leah) | Clinical VLAN in scope | Compose and **publish** the Advisory to the Clinical team; **link** HUNT-1 and CLIN-1 same_campaign; use **Overlaps** to pass a note to both | Advisory delivered; boards linked |
| A-260 | 0150 | CL(Carmen)+CU(Ben, **simpler view**) | The advisory arrives | **Start CLIN-1 from the advisory**; add the clinical findings (`T+0117..0145` clin); report CLIN-T1 (T1486) and CLIN-T2 (T1490) | CLIN-1 open from advisory; 2 reports |
| A-270 | 0200 | CL(Carmen) | EHR must not go down blindly | **Request action**: network-contain app-ehr01 (AR6) | Request raised |
| A-280 | 0205 | FA(Owen) | AR6 | **Endorse** AR6 | Endorsed |
| A-290 | 0210 | IC(Helen) | AR6 endorsed | **Deny** AR6 ("EHR must stay available for patient care; coordinate a downtime window") | Denied; Clinical sees the reason |
| A-300 | 0230 | HL | Containment believed complete | **Close** HUNT-1 while AR5 is approved-but-not-executed (if Nina has not acted yet) — KD-56 | Board closed; requests carry on |
| A-310 | 0235 | NX/IT | Approved tasks still open | Execute the remaining task on the **closed** board | Containment event lands on the closed board |
| A-320 | 0300 | IC(Helen) | Scope grew to the clinical VLAN | **Request an update** on HUNT-T9 | HUNT-1 **auto-reopens**; team updates |
| A-330 | 0310 | IC(Helen) | Leadership pack due | **Export** accepted HUNT-T9 and HUNT-T7 as **PDF** and **DOCX**; **acknowledge** the Advisory | Files downloaded; ack recorded |
| A-340 | 0320 | CL+IC | Clinical reports done | FL forwards CLIN-T1/T2; Helen accepts | CLIN versions accepted |
| A-350 | 0330 | HL/FL | Wrap-up | Optional: Leah publishes a FENWICK HOLLOW brief v1 (60-min demo only) | Brief v1 published |

Keep events in UTC and consistent with the artifacts. The step numbers are a suggested order; the
A-1xx Fusion/Command/IT steps run **in parallel** with the hunters' A-0xx steps under time pressure.
