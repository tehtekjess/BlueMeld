# Student Services — role script

## Marco Diaz — junior hunter (simpler view)

Marco is `investigator@studentsvc`, simpler view on.

1. **Import COP v1.** As with the other departments, review and import the COP release so FS-CORE-01 and the shared core are on your map.
2. **Open a board for the USB.** A lab PC ran something off a student USB drive. Get the Amcache and the run-key export onto a board; the file's SHA-1 matches the campus worm. *Artifacts:* `stu/T+0205-amcache-lab-stu-03`, `stu/T+0210-registry-reg-lab-stu-03`. *Done when:* `winsvc-telemetry.exe` run from `E:\` is evidence and the run key is captured.
3. **Spread to the portal.** Add the portal SMB log and make the events. The log names the server by its short name **SRV-STU-APP-01**; your environment knows it by its full name. When BlueMeld offers a **merge suggestion** ("SRV-STU-APP-01 is the short name of srv-stu-app-01.campus.northgate.test"), accept it so they are one machine. *Artifact:* `stu/T+0220-splunk-smb-portal`. *Done when:* the two systems are merged and the portal's board/events line up.
4. **The C2 over IPv6 and the kiosk.** Add the Zeek IPv6 flows and the kiosk proxy record; tag the C2 (IPv4 and IPv6) and the JA3. *Artifacts:* `stu/T+0225-zeek-conn-labs-ipv6`, `stu/T+0235-kibana-proxy-kiosk`.

## Lena Ford — lead (advanced tools)

Lena is `lead@studentsvc`.

1. **Who is on the library wifi.** Add the DHCP log. Keep the three MAC addresses (one is written in Cisco's dotted form; BlueMeld normalizes it) and flag the rogue host **DESKTOP-7F2K9Q**, which is not a campus asset. The lease dates are US-style numbers, so make any lease events by hand. *Artifact:* `stu/T+0215-dhcp-log-library-wifi`. *Done when:* the three MACs are tagged and the rogue host is on the board.
2. **The removable-media execution and persistence.** Add the Falcon USB detection and the kiosk autoruns; confirm the same service and task as the other departments. *Artifacts:* `stu/T+0230-falcon-detection-lab-stu-03`, `stu/T+0240-autoruns-kiosk-stu-01`.
3. **Report against DRIFT HOLLOW:**
   - **STU-T1** User Execution: Malicious File / removable media (T1204.002) — the USB `.lnk` and worm;
   - **STU-T2** SMB / Windows Admin Shares (T1021.002) — the jump to the portal server;
   - **STU-T3** Registry Run Keys (T1547.001) — the `WinSvcTelemetry` run value;
   - **STU-T4** Scheduled Task (T1053.005) — `\Microsoft\Windows\WinSvc\UpdateCheck` on the kiosk.
   *Done when:* the four reports are submitted; the portal report names the merged system.
4. **Isolate the lab.** The whole student-lab subnet is infected. Raise an action request to **isolate a subnet** with the CIDR target **`10.88.31.0/24`** — it routes to the **netops** group, not Gold. *Done when:* the request shows "pending", routed to netops.
5. **Ask across teams.** If you need to know whether the USB worm copy is the same as the SMB one, raise a question to the Fusion cell. *Done when:* the Fusion cell answers (same hash — yes).
