# Fusion cell — what to create by hand

Everything here is done through the Intel console screens by the Fusion lead **Felix Crane** (`felix@northgate.test`) unless noted; the analyst **Ingrid Vale** (`ingrid@northgate.test`) can do the analyst parts. None of it is imported from a feed.

## Fiction bible (use these exact values everywhere)

These values are shared by the artifacts, this file and `answers.md`. The hashes are random hex, not real malware.

| Thing | Value |
|---|---|
| Threat actor (activity cluster) | **DRIFT HOLLOW** |
| Worm (fictional) | **SLATEBLOOM** |
| Fictional CVE (SMB flaw it exploits) | **CVE-2026-48815** (fictional) |
| Compromised news site | `tri-county-herald.example` @ `198.51.100.23` (a victim third party, not an adversary host) |
| Drive-by inject | `https://tri-county-herald.example/wp-content/uploads/stats.js` |
| Dropper download host | `dl.winsvc-telemetry.example` @ `203.0.113.88` |
| C2 (HTTPS) | `cfg.winsvc-telemetry.example` @ `203.0.113.47` |
| C2 over IPv6 | `2001:db8:f00d::47` |
| Dropper user agent | `WinHTTP/1.0 svc-telemetry/2.6` |
| JA3 / JA3S of the C2 TLS | `e54d45f4a3b687d10ec10ade31d1e098` / `5c753d30f6b55044cf7a1dbc63b0619c` |
| Script | `check-update.ps1` — SHA-256 `2b3c190980dce04030aea1e477abb512a53d2595cbcc212c84b9bdfa82abea4e` |
| Dropper/worm binary | `winsvc-telemetry.exe` — SHA-256 `1ec6e61d3bec71d15f69a8891f647342a580ac757e0cabf617ea638af6ad2222` (SHA-1 `fb6ca4be466fe31051d93a175e5e0c7f67684acd`, MD5 `c2f40ad624225a41a498f77af633245a`, imphash `7f6a46ab57362d20a588dc970ac73a53`) |
| Inject `stats.js` | SHA-256 `5a8b1262b33b4435dcebcc1871dd3f6f8c4129612bd78638418f8a6be5275bed` |
| USB shortcut | SHA-256 `5811dfe3dcf472fef8a0fe01c52641a397ffc1b5210c19f1a25954a0f8656fae` |
| Service / run key / task | service `WinSvcTelemetry`; run value `WinSvcTelemetry`; task `\Microsoft\Windows\WinSvc\UpdateCheck` |
| Internal AD | NetBIOS `CAMPUS`, DNS zone `campus.northgate.test` |

**Noise (leave untagged, or mark common):** `NS-CORE-01` / `10.88.1.53` (campus DNS), `DC-CORE-01`/`DC-CORE-02`, `PROXY-CORE-01` / `10.88.1.8`. These are the resolvers and proxy every host talks to; a careful analyst does not tag them, or marks them **common** so they stop linking boards.

## 1. Threat actor (Intel → Actors → New actor)

- **Name:** `DRIFT HOLLOW`
- **Kind:** Activity cluster (tracked, not yet named)
- **Aliases:** `SLATEBLOOM operators`
- **ATT&CK group ID:** leave blank (no public group yet)
- **Description:** "Opportunistic operator seen running the SLATEBLOOM SMB worm from a compromised regional news site. First observed at Northgate on 2 Oct 2026."

Teams attribute their draft reports to DRIFT HOLLOW (it is curated, so they can). Management reads the accepted reports under this actor.

## 2. Build the COP from the CSV (Intel → COP → Build from a CSV or diagram)

As an Intel user (lead or analyst), **Build from a CSV or diagram** and upload **`cop-build.csv`** (the seven shared core systems). A CSV is applied at once; the success callout reads "Added 7 new COP systems, 1 subnet, and 0 links." (one subnet, `10.88.1.0/24`). API path, for the validation: `POST /v1/cop/build` with the file, as an Intel user.

These are the shared machines every department sees: the two domain controllers, the DNS resolver, the central SMB file server **FS-CORE-01**, the DHCP server, the proxy and the mail relay.

## 3. Release #1 — baseline, to all three departments (Fusion lead)

**Intel → COP → Releases → New release:**

- **Title:** `COP v1 — campus core`
- **Note:** "The shared campus core: domain controllers, DNS, DHCP, the central file server, the proxy and mail. Import it so the worm's path through FS-CORE-01 shows on your map."
- **TLP:** AMBER
- **Layers:** Baseline only
- **Release to:** all three departments (Engineering, Finance & Admin, Student Services)

Each department imports it from the COP banner (see the role files). Because the network model is **shared network**, each department's imported copy of FS-CORE-01 is the *same machine*: containment on it will propagate across all three.

## 4. IOC decisions (Intel → IOCs, as the teams flag)

As the teams flag indicators, vet them on the IOCs page:

| Value | Type | Decision | Note |
|---|---|---|---|
| `cfg.winsvc-telemetry.example` | domain | **Confirm** | SLATEBLOOM C2 |
| `203.0.113.47` | ip | **Confirm** | SLATEBLOOM C2 |
| `2001:db8:f00d::47` | ip (ipv6) | **Confirm** | SLATEBLOOM C2 over IPv6 |
| `203.0.113.88` | ip | **Confirm** | Dropper host `dl.winsvc-telemetry.example` |
| `dl.winsvc-telemetry.example` | domain | **Confirm** | Dropper host |
| `1ec6e61d…2222` (worm) | hash sha256 | **Confirm** | SLATEBLOOM binary |
| `2b3c1909…ea4e` (script) | hash sha256 | **Confirm** | `check-update.ps1` |
| `5a8b1262…5bed` (stats.js) | hash sha256 | **Confirm** | Drive-by inject |
| `e54d45f4…e098` | hash ja3 | **Confirm** | C2 TLS client |
| `WinHTTP/1.0 svc-telemetry/2.6` | user_agent | **Confirm** | Dropper user agent |
| `tri-county-herald.example` | domain | **Reject (not an IOC)** | Compromised third party; notify the owner, do not block the whole site |
| `10.88.1.53` | ip | leave unassessed / mark **common** | Campus DNS resolver — noise |

Rejecting the bare news domain is deliberate: it exercises the bulletin composer's warning when a value the Fusion cell marked "not an IOC" is about to be released. The specific inject **URL** and `stats.js` **hash** are the indicators to release, not the whole site.

## 5. Release #2 — baseline + red infrastructure (Fusion lead, during play)

Once the C2 IP and domain are **confirmed**, cut a second release so the adversary infrastructure shows on every department's map:

- **Title:** `COP v2 — SLATEBLOOM infrastructure`
- **TLP:** AMBER
- **Layers:** Baseline **and** Red infrastructure (which adds a COP system for every confirmed IP and domain IOC)
- **Release to:** all three departments

Each department reviews and imports v2; the worm C2 appears in red space on their maps.

## 6. Advisory (Bulletin) to every department (Fusion lead)

Compose a bulletin from the three departments' accepted technique reports (**Intel → Bulletins → New from TTP reports**, scope "Accepted or with Management"), or a blank one:

- **Title:** `SLATEBLOOM worm on campus — contain and hunt`
- **What happened:** "A regional news site was compromised and served a drive-by download. The SLATEBLOOM worm then spread over SMB (CVE-2026-48815, fictional) across all three departments."
- **What to look for:** "Outbound HTTPS to `cfg.winsvc-telemetry.example` / `203.0.113.47`; a `WinSvcTelemetry` service or run key; a scheduled task `\Microsoft\Windows\WinSvc\UpdateCheck`; inbound SMB to servers from workstations; `winsvc-telemetry.exe` on disk."
- **Target class:** "All departments"
- **TLP:** AMBER
- **Techniques:** the ATT&CK ids the teams reported (T1189, T1059.001, T1105, T1210, T1570, T1021.002, T1543.003, T1547.001, T1053.005, T1046).
- **Released indicators:** the confirmed IOCs from step 4 (C2 domain and IP, IPv6 C2, dropper host, the three hashes, JA3, user agent) **plus** the inject URL `https://tri-county-herald.example/wp-content/uploads/stats.js`. Do **not** add the bare `tri-county-herald.example` domain — the composer warns that the Fusion cell decided it is not an IOC.
- **Release to:** all three departments. Leave **Name the source** off.

Management acknowledges the bulletin. A department can start a hunt board from it.

## 7. Cross-team overlaps and questions (Intel → Overlaps, Questions)

- **Overlaps:** the C2 domain, the C2 IP and the worm hash appear on boards in two or three departments, so they show on **Intel → Overlaps**. Use **Post a note to these boards** to tell every affected department to hunt for the service and the SMB spread, without naming the other teams.
- **Questions:** ask Finance & Admin (**Intel → Questions → Ask a team**) whether SRV-FINA-SQL had inbound SMB from a workstation; answer Student Services' question about whether the USB worm copy matches the SMB one (same hash — yes).
