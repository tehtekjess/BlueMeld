# Fusion cell — role script

The Fusion cell (`intel_cell` label = "Fusion cell") sees all three departments. Two people.

## Ingrid Vale — analyst (`intel`)

1. **Vet the indicators as they arrive.** On the IOCs page, work the candidates the departments flag: **confirm** the C2 domain `cfg.winsvc-telemetry.example`, the C2 IP `203.0.113.47`, the IPv6 C2 `2001:db8:f00d::47`, the dropper host `dl.winsvc-telemetry.example` / `203.0.113.88`, the three hashes, the JA3 `e54d45f4…`, and the user agent. **Reject** the bare news domain `tri-county-herald.example` (a compromised third party — note "notify the owner, do not block the whole site"). Leave the campus DNS resolver `10.88.1.53` unassessed or mark it **common**. *Done when:* the confirmed set matches `intel.md §4` and the news domain is "not an IOC".
2. **Read the chain from the news site.** Add the owner's message and the Apache logs to a Fusion note or the relevant board; the defanged URLs refang on paste. Confirm the inject was planted from `203.0.113.88` and that campus staff fetched `stats.js`. *Artifacts:* `news-site/T+0300-owner-message-eml`, `news-site/T+0305-apache-access-staff`, `news-site/T+0310-apache-access-upload`. (Each Apache line becomes a connection event from the client to the site; the email gives a delivery event.)
3. **Pass the overlap to every affected team.** On **Overlaps**, the C2 domain/IP and the worm hash span two or three departments. Use **Post a note to these boards** to tell each team to hunt the service and the SMB spread — without naming the other teams. *Done when:* each affected board has the note; no team sees another's name.
4. **Vet the reports.** Claim each department's submitted reports; confirm the cited IOCs; comment to the team where a report needs the beacon evidence attached.

## Felix Crane — Fusion lead (`intel_lead`, TLP RED)

1. **Curate the actor.** Create the activity cluster **DRIFT HOLLOW** (`intel.md §1`) so the teams can attribute to it.
2. **Build and release the COP.** Build the COP from `cop-build.csv` (**Build from a CSV**; API `POST /v1/cop/build`). Release **v1** (baseline) to all three departments early. Once the C2 is confirmed, release **v2** (baseline + red infrastructure) so the C2 shows in red space on every map. *Done when:* both releases are delivered and each department has imported them.
3. **Run the version check and forward.** For each department's reports, run the version check (management text, TLP, event descriptions, release the beacon/host evidence to Management), then forward into Management to create v1. Mark the Kerberesque sensitive report — if any department files one you want restricted — **TLP:RED** so only the RED manager sees it; mark the rest AMBER. *Done when:* each forwarded report has a pending version for Management.
4. **Publish the advisory.** Compose the bulletin to all three departments (`intel.md §6`) from the accepted/with-Management reports. Add the confirmed indicators plus the inject URL; when you try to add the bare news domain, the composer warns it was decided "not an IOC" — leave it out. *Done when:* the bulletin is published org-wide and Management can acknowledge it.
5. **Answer the student question.** Answer Student Services' question: the USB copy and the SMB copy are the same binary (same SHA-256), so it is one worm.
6. **Cross-team view and campaign.** Read each department's mind map (read-only for Fusion). Engineering's chart carries the campaign **"SLATEBLOOM on campus"**; the other two departments' single boards join it only in your cross-team view (Overlaps).
