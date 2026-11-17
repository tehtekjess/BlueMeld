# Engineering — role script

Two people. Goals, not click paths: we are measuring whether they can find their way.

## Theo Marsh — junior hunter (simpler view)

Theo is `investigator@eng`. He is the junior the whole exercise is about; keep **Show advanced tools** off for him (the simpler view, the "what's next" strip, and the step-by-step TTP report). Theo found something on his own workstation, WKS-ENG-07.

1. **Open a board from what you saw.** You pulled the proxy history for your own machine and it went somewhere it never goes. Get those lines onto a new board as evidence, with the sites it visited as a timeline. *Artifact:* `eng/T+0005-splunk-proxy-driveby`. *Done when:* the board exists, the drive-by chain (news site → `stats.js` → dropper host → C2) is evidence, and the visits are events.
2. **Let the EDR confirm it.** CrowdStrike flagged WKS-ENG-07. Add that detection; make sure the script and the worm file (by hash), the C2 address and the TLS fingerprint are on the board, and raise the C2 domain and IP as indicators. *Artifact:* `eng/T+0010-falcon-detection-wks-eng-07`. *Done when:* the hashes are tagged, and the C2 domain/IP show as **IOC candidates** (the Fusion cell confirms them).
3. **Show the beacon.** Add the network records and turn the calls to the C2 into events, including the IPv6 one. *Artifacts:* `eng/T+0025-zeek-conn-engineering`, `eng/T+0030-zeek-dns-engineering`, `eng/T+0035-kibana-proxy-dropper`, `eng/T+0040-falcon-rtr-wks-eng-07`, `eng/T+0055-host-tasklist-wks-eng-07`. *Done when:* the C2 IPv4 and IPv6 are on the board and the dropper host and user agent are tagged (the Kibana dropper document gives the user agent; the Splunk table doesn't). (The Zeek lines carry Unix-epoch times in a bare `ts` column, so they offer no events: make the beacon event from the Falcon or proxy line, or by hand.)
4. **Follow the strip.** The "what's next" strip should move you from Collect → Tag → Timeline → Report. Use it. *Done when:* you reach "Report a technique" without being told where to click.

## Dana Okafor — lead (advanced tools)

Dana is `lead@eng`, advanced tools on. Dana does the host forensics, the reporting and the first containment.

1. **Pin the persistence.** Add the prefetch, the autoruns and the Sysmon event; record the `WinSvcTelemetry` service, the run key and the `\Microsoft\Windows\WinSvc\UpdateCheck` task. *Artifacts:* `eng/T+0015-host-prefetch`, `eng/T+0020-host-autoruns`, `eng/T+0050-sysmon-xml`. *Done when:* the service, run key and task are on the board as evidence.
2. **Show the internal spread on its own board.** Open a second board for the lab spread; when the New investigation dialog says this looks like existing work (#1), choose **Create anyway**. Add the SMB log; make the movement events from WKS-ENG-07 to FS-ENG-01 and the lab PC (one is over IPv6). Check each event runs from WKS-ENG-07 (10.88.10.17) to the machine that logged it. When the overlap card says this board overlaps #1, **Peek** at #1 and **Link** it as related. *Artifact:* `eng/T+0045-splunk-smb-eng-spread`.
3. **Report the chain, step by step.** File four TTP reports against DRIFT HOLLOW, using the step-by-step report where it helps:
   - **ENG-T1** Drive-by Compromise (T1189) — the news site and `stats.js`;
   - **ENG-T2** PowerShell (T1059.001) — `check-update.ps1`;
   - **ENG-T3** Ingress Tool Transfer (T1105) — the dropper pull;
   - **ENG-T4** SMB / Windows Admin Shares (T1021.002) — the spread to FS-ENG-01 and the lab (filed on #2).
   *Done when:* each has its technique, systems, time range, the cited events and evidence, confidence, and is submitted to the Fusion cell with no blocking gap.
4. **Contain the live threat.** Raise two action requests from the open board: **network-contain WKS-ENG-07** (urgent) and **block the C2 at the firewall** (the IP, or the range `203.0.113.0/24`). *Done when:* both are raised and show "pending" on the board; the Fusion cell and Management take them from there.
5. **Name the campaign.** On the Engineering mind map, #1 and #2 form one group (shared WKS-ENG-07, worm hash, C2). Name it **"SLATEBLOOM on campus"**, suspected actor DRIFT HOLLOW, confidence Likely; relink the boards **same campaign**; open the ATT&CK view filtered to it. *Done when:* the campaign shows its boards and techniques.
6. **Watch it play back.** Use **Replay** on the board to see the drive-by, beacon and spread in order. *Done when:* the replay shows first contact (the news site) before the beacons.
