# Intel cell: what to create by hand

The Intel cell (Ivan analyst, Lena lead) builds actors, decides IOCs, and composes the brief and
the bulletin. Reference facts are in `artifacts/intel/T+0000-osint-saltwind-advisory.txt` - that is
the cell's own prior knowledge of SALTWIND, not pasted to any team board.

## Before play

Nothing to pre-create. The default **Unknown actor** exists on demand the first time a report is
attributed, and the teams attribute their first reports to it. SALTWIND is created during play, so
the session exercises **attribution to the default actor, then re-attribution**.

(If you want a faster demo, you may pre-create SALTWIND now - see below - and skip the
re-attribution beat. The full test session should not: the re-attribution is a measured step.)

## During play

### 1. Threat actor SALTWIND (Intel console -> Threat actors -> New actor)

Create it when the reports are in review and the overlaps are clear (timeline step I-040):

- **Name:** `SALTWIND`
- **Kind:** Named actor
- **Aliases:** `TG-4420, Sea Lance`
- **ATT&CK group ID:** `G9001` (fictional)
- **Description:** "Maritime-logistics espionage actor. ISO/LNK spearphish -> small downloader named
  like a Windows binary -> HTTPS beacon to CDN-styled domains with a DNS TXT fallback -> Kerberoast
  a replication/service account -> WMI into adjacent networks -> 7-Zip staging and a single large
  HTTPS PUT to a cargo/anchor-themed host."

Actors the Intel cell creates are curated at once, so teams can be re-attributed to it.

### 2. Re-attribute the reports (Intel console)

The teams submit their reports under **Unknown actor**. During review, re-attribute them to
SALTWIND: on the actor page, select the reports and **Move to SALTWIND**, reason "Shared C2
(`cdn.vessel-tracking.example` / 203.0.113.50), the reused `svc-replication` credential, and the
beacon.dll hash tie Corporate IT and Port Operations to one SALTWIND intrusion." Reports still with the
team or in Intel review change in place; a report Management already holds gets a new version (see
`answers.md`).

### 3. IOC decisions (review_cell)

Because the org is `review_cell`, a hunter's IOC flag counts as **yes** at once. The Intel cell
reviews them on **Intel -> IOCs** and, during the version check, confirms or clears each. Decide:

| Value | Type | Decision | Note |
|---|---|---|---|
| cdn.vessel-tracking.example | domain | **Confirm** | SALTWIND HTTPS C2 |
| 203.0.113.50 | ip | **Confirm** | SALTWIND C2 address |
| 2001:db8:4f::50 | ip (ipv6) | **Confirm** | same C2 over IPv6 |
| sync.port-authority-updates.example | domain | **Confirm** | DNS TXT fallback C2 |
| updates.blue-anchor-cargo.example | domain | **Confirm** | exfiltration host |
| 198.51.100.77 | ip | **Confirm** | exfiltration address |
| maritime-logistics-portal.example | domain | **Confirm** | phishing sender / lure host |
| 192.0.2.77 | ip | **Confirm** | phishing relay |
| a77ed3139149a9357b57fe20f9533789f82571d7b18eb87df52c231703025207 | hash (sha256) | **Confirm** | loader svchost-helper.exe |
| c6c32132885c6e6141cd95e78e349915666554aa7c77b893d2b16faec3ef3900 | hash (sha256) | **Confirm** | beacon.dll |
| 9e420aa60d9101fa1a916d30fe92781d | hash (ja3) | **Confirm** | SALTWIND TLS JA3 |
| 172.22.20.60 (PROXY-01), 172.22.20.10 (DC01) | ip | **Reject (not an IOC)**, only if a team flagged them | routine internal infrastructure (noise) |

### 4. Actor brief (Intel console -> Threat actors -> SALTWIND -> Brief)

Lena (lead) writes and publishes **brief v1**, TLP **AMBER**, after the first reports are accepted:

- Text: what SALTWIND did at Halcyon, in plain language for Management - the phish into Corporate
  IT, the credential theft, the WMI reach into Port Operations and the OT jump host, the exfil. No
  indicator values in the prose (they travel with the report versions).
- Change note: "First brief."
- Publishing notifies Management within clearance; both Marcus (AMBER) and Pilar (RED) can see an
  AMBER brief and acknowledge it.

### 5. Bulletin to both teams (Intel console -> Bulletins)

Lena composes and publishes a bulletin (default label **Bulletin**), TLP **AMBER**, to **both**
Corporate IT and Port Operations:

- **Title:** "SALTWIND targeting maritime logistics - hunt for these indicators"
- **What happened:** sanitized - a targeted ISO phish led to credential theft and WMI movement into
  operational networks. No team names, no hostnames.
- **What to look for:** steady 60-second HTTPS beacons to newly-seen CDN-style domains; DNS TXT to
  "port-authority" style names; RC4 Kerberoasting of service accounts; WmiPrvSE spawning archivers.
- **Techniques:** T1566.001, T1071.001, T1558.003, T1047, T1041.
- **Released indicators:** the confirmed IOCs from the table above (the domains, the two C2
  addresses, the exfil host, the loader and beacon hashes, the JA3). Do **not** release the noise
  rows.
- **Name the source:** **off** (the default - the bulletin never names which team reported it).

Teams can start a board from the bulletin; in this story they do not (they already have their
boards), but confirm the bulletin shows on each team's Bulletins page within clearance.
