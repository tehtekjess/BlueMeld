# Role: Clinical Systems team — Carmen Ortiz (lead), Ben Adeyemi (new hunter)

You are a small team that owns the clinical VLAN. You do not see the Hunt team's board or the rest
of the estate. **Ben is a new member in the simpler view**; Carmen is in the advanced view.

## Start from the advisory
- The Fusion cell releases an **Advisory**: "GridLok ransomware active on the clinical VLAN." Open
  the Advisories page and **Start an investigation from it** — this opens CLIN-1 with the advisory's
  text and indicators as the first card.

## Work the encryption on your systems
- Ben (simpler view): using the what's-next strip and **Add findings**, get the **PACS share
  listing** (`T+0120`), the **ransom note** on the EHR server (`T+0117`), and the **DICOM-stop**
  Splunk table (`T+0140`) onto the board. Flag the note file and the encryptor hash as candidates.
- Carmen: add the **Falcon encryptor** on app-ehr01 (`T+0125`) and the **PsExec 7045** (`T+0145`);
  add the **shadow-deletion** Sysmon XML on ehr-db01 (`T+0130`) and the **RDP arrival** ECS
  (`T+0135`). Notice the RDP came from `jump01` (10.72.20.30), a Server-VLAN host you do not own —
  flag it and tell the Fusion cell (ask a question, or let the Fusion overlap note reach you).

## Report
- **CLIN-T1 — T1486 Data Encrypted for Impact**: affected app-ehr01, pacs01, pacs-store01; ransom
  note RESTORE-GRIDLOK.txt; extension `.gridlok` (type it into the extension field); binary hash
  `aec4afef…`. Cite the DICOM-stop as supporting.
- **CLIN-T2 — T1490 Inhibit System Recovery**: affected ehr-db01; vssadmin delete shadows.
- Attribute both to **FENWICK HOLLOW**.

## Containment request (expect a denial)
- Carmen: **Request action** to network-contain `app-ehr01`. The Fusion cell endorses it, but
  **Incident Command denies** it — the EHR must stay available for patient care; a downtime window is
  to be coordinated. You keep investigating and can raise a new request later.

## You will know you are done when
- CLIN-1 was started from the advisory, holds CLIN-T1 and CLIN-T2 attributed to FENWICK HOLLOW, and
  your app-ehr01 containment request is on record as **denied** with Incident Command's reason.
