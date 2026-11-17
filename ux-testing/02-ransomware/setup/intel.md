# Intel setup — what the Fusion cell creates by hand

Nothing is loaded from a feed. Owen (analyst) and Leah (Fusion lead) type these during play. This
story does **not** use the COP.

## Threat actor (Intel → Actors → New actor)

Create one curated actor:

| Field | Value |
|---|---|
| Name | FENWICK HOLLOW |
| Kind | Activity cluster (`cluster`) |
| Aliases | GridLok affiliate, DEV-RB0 |
| ATT&CK group id | (leave blank — a tracked cluster, not an attributed group) |
| Description | A ransomware affiliate cluster that deploys the fictional **GridLok** ransomware. Known for valid-account access through exposed VPN, living-off-the-land discovery (AdFind, nltest), LSASS dumping, RDP spread, defence tampering via Group Policy, rclone exfiltration to cloud storage, and shadow-copy deletion before encryption. |

All TTP reports in this story are attributed to **FENWICK HOLLOW**. The ransomware family is
**GridLok**; encrypted files take the extension **`.gridlok`** and the note is
`RESTORE-GRIDLOK.txt`.

## Known indicators to decide (Intel → IOCs)

IOC mode is `fusion_confirms`, so a hunter's flag makes a **candidate**; the Fusion cell confirms or
rejects. During play, confirm these once the hunters have flagged them (values as the artifacts
carry them):

Confirm (`yes`):
- `ip` 192.0.2.77 — the VPN sign-in source after the spray
- `ip` 198.51.100.50 — rclone cloud-storage upload destination
- `ip` 203.0.113.45 — GridLok affiliate C2 / staging
- `domain` vaultstream-sync.example — rclone remote endpoint (fictional cloud storage)
- `hash` (sha256) aec4afef1f22c48c0053fdb5c916f7822b2171a4ba21306567e939b8ef33099c — GridLok encryptor
- `hash` (sha256) 702cdfaae43d088358870673074403fc430aeecf9aa93c26254daba1150b5d71 — rclone.exe as staged
- `file` RESTORE-GRIDLOK.txt — ransom note

Reject (`no`) / leave untagged (noise):
- `ip` 10.72.20.5 (dns-res01) and `10.72.20.6` (wsus01) — internal infrastructure, not IOCs
- `user_agent` of the internal Veeam agent — expected

Leave as candidate for the version-check demo: the Fusion lead vets the encryptor hash during the
version check of HUNT-T9 (so a hunter can see an unvetted-candidate gap resolve).

## Advisory to the Clinical team (Intel → Advisories → New advisory)

The Fusion cell releases one **Advisory** to the **Clinical Systems** team once the Hunt team has
confirmed the clinical VLAN is in scope. Compose by hand (or **New from TTP reports** once HUNT-T9
exists):

| Field | Value |
|---|---|
| Title | GridLok ransomware active on the clinical VLAN — isolate and preserve |
| What happened | The Fusion cell is tracking FENWICK HOLLOW deploying GridLok ransomware across Riverbend. Clinical application and imaging servers are in scope. Encryption leaves files with the `.gridlok` extension and a `RESTORE-GRIDLOK.txt` note; shadow copies were deleted first. |
| What to look for | Files renamed to `*.gridlok`; `RESTORE-GRIDLOK.txt` on shares; `vssadmin delete shadows` on servers; RDP sign-ins to clinical hosts from the Staff VLAN; the encryptor hash and the rclone destination below. |
| Target class | Clinical application, database and imaging systems |
| TLP | AMBER |
| Release to | Clinical Systems |
| Released indicators | sha256 aec4afef1f22c48c0053fdb5c916f7822b2171a4ba21306567e939b8ef33099c (GridLok encryptor); ip 203.0.113.45 (C2); file RESTORE-GRIDLOK.txt; the `.gridlok` extension (as a note) |

The Clinical team **starts a board from this advisory** (Bulletins page → Start investigation).

## Questions and cross-team work

- The Fusion cell uses **Overlaps** (`/intel/overlaps`) to see that `app-ehr01`, `pacs01` and
  the encryptor hash appear on both teams' boards, and passes a note to both boards without naming
  the other team.
- Leah (Fusion lead) runs the **version check** on each report forwarded to Incident Command and
  releases the management text and event descriptions.
