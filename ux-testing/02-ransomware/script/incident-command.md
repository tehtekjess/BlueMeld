# Role: Incident Command (Management) — Helen Marsh

You approve containment, decide on reports, and produce the leadership pack. Your clearance is
AMBER+STRICT, so you see versions at or below that. Your area is labelled **Incident Command**.

## Approve containment fast
- On **Action requests**, you see the Fusion-endorsed requests. **Approve**:
  - lock out `RBH\svc-reporting` (AR1) and `RBH\dadmin` (AR2);
  - block `198.51.100.50` (AR3) and `203.0.113.45` (AR4, and the retry AR4b);
  - isolate `10.72.30.0/24` (AR5) — it routes to NetOps.
- **Deny** the Clinical team's request to network-contain `app-ehr01` (AR6): the EHR must stay
  available for patient care; write that as the reason and say a downtime window will be coordinated.

## Decide on the reports
- On the Dashboard / Reports, work the versions the Fusion lead forwards:
  - **Accept** HUNT-T1..T5, T7, T8 (and later CLIN-T1, CLIN-T2).
  - **Return** HUNT-T6 (Disable Defender) once, asking which servers were in `OU=Servers` when the
    GPO was linked.
  - From HUNT-T7's **Comments**, **suggest** tying `203.0.113.60` (the second actor host) to the
    report.
  - **Comment** on HUNT-T9, and later **request an update** on it once the clinical VLAN is in scope
    — this reopens the Hunt board.
- Open a **live view** of HUNT-1 to see the working board behind a report when you need context.

## The leadership pack
- From the accepted **HUNT-T9** and **HUNT-T7** version pages, **Export** a **PDF report** and a
  **Word document** for the executive briefing. (STIX/MISP/JSON are not offered to you — they are the
  Fusion cell's.)
- **Acknowledge** the Fusion **Advisory** on the Advisories page.

## Done when
- Containment is approved (and app-ehr01 denied with a reason), the reports are decided (one returned,
  one update requested, a suggestion sent), and the PDF + DOCX leadership exports are downloaded.
