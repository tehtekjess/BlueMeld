# Role: Fusion analyst — Owen Fischer

You vet indicators and triage the action requests fast, and you review reports. Clearance RED.

## IOC vetting (mode is fusion_confirms)
As the hunters flag values, they become **candidates** on your IOCs queue. **Confirm** the external
infrastructure and malware, **reject** the internal noise:
- Confirm: `192.0.2.77`, `198.51.100.50`, `203.0.113.45`, `203.0.113.60`, `vaultstream-sync.example`,
  the rclone hash `702cdfaae…`, the JA3 `e7d705a3…`, the note file `RESTORE-GRIDLOK.txt`, the beacon
  URL, and the note contact email.
- Leave the **encryptor hash `aec4afef…` a candidate** — the Fusion lead will vet it in the version
  check of HUNT-T9, so the team can watch that gap resolve.
- Reject or mark common: `dns-res01`, `wsus01`, `hr-ws03`, `rbh.local`, the internal 10.72.x
  addresses, and the IPv6 `2001:db8:3a::15` (that is Dana from home).

## Action requests (the fast lane)
- **Endorse** the Hunt team's urgent requests AR1–AR5 and the retry AR4b with a short vetting note.
- **Endorse** the Clinical team's app-ehr01 containment request (AR6) too — endorsement is vetting,
  not approval; Incident Command decides.
- Return a request only if its evidence is thin (not expected here).

## Review
- Claim and read the Hunt and Clinical reports; add Fusion assessments and the attribution rationale
  for FENWICK HOLLOW. Hand off forwarding and the version check to the Fusion lead.

## Cross-team
- You will see `app-ehr01`, `pacs01` and the encryptor hash appear on both teams' boards. Use
  **Overlaps** to pass a note to both boards without naming either team.

## Done when
- The external IOCs are confirmed, the internal noise is rejected/common, and every action request
  is endorsed and on its way to Incident Command.
