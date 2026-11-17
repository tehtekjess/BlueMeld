# Finance & Admin — role script

## Sam Breck — junior hunter (simpler view)

Sam is `investigator@finadmin`, simpler view on. Finance & Admin is reached by the worm from the shared file server **FS-CORE-01** (in the COP). Sam may be prompted by a note the Fusion cell posted (cross-team overlap) or by their own alert.

1. **Import the shared picture first.** Your COP banner says a release is waiting. Review and import **COP v1** so the shared core — including FS-CORE-01 — is on your map. *Done when:* FS-CORE-01 shows on your network map and resolves on the board.
2. **Open a board for the inbound SMB.** Something reached a finance workstation from the core file server and then jumped to the servers. Get the log onto a board and make the movement events. *Artifact:* `fin/T+0105-splunk-smb-fina-inbound`. *Done when:* FS-CORE-01 → WKS-FINA-03 → SRV-FINA-SQL / NAS-FINA-01 are events.
3. **Add the beacon and the scan.** Add the Zeek flows, the firewall sweep and the backup-store records. Tag the C2 and the worm file. *Artifacts:* `fin/T+0120-zeek-conn-finance`, `fin/T+0135-splunk-smb-scan`, `fin/T+0145-kibana-discover-nas`. *Done when:* the C2 is a candidate IOC and the 445 sweep across the finance subnets is on the board.
4. **Answer the Fusion cell.** If the Fusion cell asks whether SRV-FINA-SQL had inbound SMB from a workstation, answer on the question with the evidence. *Done when:* the question is marked answered with the event attached.

## Priya Raman — lead (advanced tools)

Priya is `lead@finadmin`.

1. **Evidence the service and the exploit.** Add the 7045 service-install and the Falcon detection; tag **CVE-2026-48815** (fictional) on the SMB exploit (BlueMeld offers it as a CVE). *Artifacts:* `fin/T+0110-winevent-7045-service-install`, `fin/T+0115-falcon-detection-wks-fina-03`.
2. **Persistence and memory.** Add the scheduled-task XML and the Volatility output; confirm the same task name and the injected region holding the C2 string. *Artifacts:* `fin/T+0130-scheduled-task-xml-srv-fina-erp`, `fin/T+0140-volatility-srv-fina-sql`.
3. **Report, with a subnet target.** File against DRIFT HOLLOW:
   - **FINA-T1** SMB / Windows Admin Shares (T1021.002) — the jump to SRV-FINA-SQL and NAS-FINA-01;
   - **FINA-T2** Lateral Tool Transfer (T1570) — the worm copying itself over the admin shares;
   - **FINA-T3** Create or Modify System Process: Windows Service (T1543.003) — `WinSvcTelemetry`;
   - **FINA-T4** Network Service Discovery (T1046) — the 445 sweep; in the "Where" step, **pick the subnet** `10.88.20.0/24` (and `10.88.21.0/24`) rather than each host, so the report names the subnets it scanned.
   *Done when:* the four reports are submitted; FINA-T4 names the subnets' systems from the subnet pick.
4. **Request help if needed.** If you want the memory image pulled from another host, **Ask Gold** on the board. *Done when:* the question lands in the Gold thread.
