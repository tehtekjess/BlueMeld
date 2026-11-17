# Role: Fusion lead — Leah Brandt

You curate the actor, run the version check, forward reports to Incident Command, and release the
advisory. Clearance RED. You have every analyst right too.

## Before play
- Create the curated actor **FENWICK HOLLOW** (activity cluster; see `setup/intel.md`).

## Forward the Hunt reports
- As the Hunt team submits HUNT-T1..T9, review each and **forward** it to Incident Command. For each
  forward, run the **version check**:
  - write the **text for Incident Command** (plain language, no indicator values);
  - give each cited event a **description for Incident Command**;
  - release the evidence Incident Command should see (the ransom note, the Falcon detections);
  - **vet the encryptor hash candidate** here, so its "IOC candidate … not vetted yet" item clears.
- The version check writes the management text and event descriptions onto the team's board; expect
  a system card there saying so.

## Advisory to the Clinical team
- Once the clinical VLAN is clearly in scope, compose the **Advisory** "GridLok ransomware active on
  the clinical VLAN — isolate and preserve" (TLP:AMBER), release it to **Clinical Systems**, with the
  indicators in `setup/intel.md`. The Clinical team starts its board from it.

## Cross-team
- **Link** HUNT-1 and CLIN-1 as **same campaign** (only the Fusion cell can link across teams).
- Forward CLIN-T1 and CLIN-T2 to Incident Command the same way.

## Optional (60-minute demo)
- Publish a **FENWICK HOLLOW brief v1** from the accepted versions, so Incident Command gets and
  acknowledges it.

## Done when
- All Hunt and Clinical reports have versions with Incident Command, the encryptor hash is vetted,
  the advisory is delivered to Clinical, and the two boards are linked same_campaign.
