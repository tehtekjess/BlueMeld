# Coverage matrix

Features, screens and roles x the three stories. A cell says how a story exercises that row.

- **01** is filled in (S1).
- **02** is filled in (S2).
- **03** is filled in (S3).

All three columns are filled in.

Legend: a short note means the story reaches that feature; `n/a` means the story deliberately does
not use it (another story does, for spread).

## Settings and organization shape

| Feature / setting | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Network model | `separate_enclaves` (2 enclaves) | `separate_enclaves` (2 teams, no COP) | `shared_network` (3 departments; containment and identifiers reach every linked team system) |
| IOC mode | `review_cell` | `fusion_confirms` | `fusion_confirms` |
| Coach mode | operational | training | guided, locked |
| Model policy | off (coach -> question bank) | off (offline coach, question bank) | off (coach -> question bank) |
| Labels | default (Intel cell, Management, Gold team, Bulletin) | custom, typed by hand (Incident Command, IT Operations, Fusion cell, Advisory, Hunter) | workspace -> Department / Departments, intel_cell -> Fusion cell; the rest default |
| Pipeline | default `[intel, management]` | default `[intel, management]` | default `[intel, management]` |
| Retention / legal hold | n/a | retention 365 days; board legal hold on HUNT-1 | n/a |
| Teams | 2 (Corporate IT, Port Operations) | 2 (Enterprise Hunt, large; Clinical Systems, small) | 3 (Engineering, Finance & Admin, Student Services) |
| `create-org` + CSV imports (teams, users) | yes | yes (12 users, 0 errors) | yes (12 users, 0 errors) |
| Asset CSV import per team + review/accept | yes (both teams) | yes (both teams: 15 + 10 systems) | yes (all three: 22 + 20 + 23 systems) |
| Subnets, services, trusts, baselines typed in | yes (both teams) | yes (both teams) | yes (all three, incl. ULA IPv6 subnets) |
| Custom observable type | n/a | n/a | n/a |
| Internal DNS domains | `halcyon.test`: the FQDNs in the Falcon and Splunk lines (wks-corp-14, fs-port-03, jump-ot-01) land on the short-name systems from the asset CSVs | n/a (machines are under the AD domain `rbh.local`, and `.local` is already internal) | left empty on purpose: the portal server, listed by its FQDN and logged by its short name, stays a duplicate, raises a merge suggestion and is merged in the Merge systems dialog |
| COP build / release / import | n/a | n/a | yes (Intel builds from `cop-build.csv`, 7 core systems; release #1 baseline, #2 + red infrastructure; all three import) |
| What contains a system: an isolated host or range, not a lockout or a block | yes (lockout and block contain nothing) | yes (lockouts and blocks contain nothing; the isolated range does) | yes (host and range isolated; C2 blocks contain nothing) |
| A contained system active again | n/a | n/a | not scripted yet |
| Containment propagates through a COP-linked system (shared network) | n/a (separate enclaves) | n/a (separate enclaves) | yes (FS-CORE-01 contained in all three departments) |

## Investigator board (hunter)

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Simpler view (new member, advanced tools off) | yes (Mina, Corporate IT) | yes (Grace, Hunt; Ben, Clinical) | yes (Theo, Sam, Marco: one per department) |
| "What's next" strip | yes (both views) | yes (both views) | yes (the three juniors) |
| Add findings dialog (paste-first) | yes (every artifact) | yes (every artifact) | yes (every artifact) |
| Composer paste (experienced hunter) | yes (Raj) | yes (leads) | yes (leads) |
| Tag observables / tag menu | yes | yes | yes |
| "This identifies a system" / short name vs FQDN | yes (wks-corp-14.halcyon.test lands on WKS-CORP-14 through the internal DNS domain) | yes (DC01 vs dc01.rbh.local, JUMP01 vs jump01.rbh.local) | yes (SRV-STU-APP-01 vs srv-stu-app-01.campus.northgate.test -> merge suggestion, accepted) |
| Merge suggestion -> Merge systems dialog | n/a (the internal DNS domain prevents the duplicate) | n/a | yes (Possible duplicates; the portal server) |
| IOC flag from the board (review_cell -> counts at once) | yes | yes, as `fusion_confirms` (a flag makes a candidate) | yes, as `fusion_confirms` (a flag makes a candidate) |
| Mark common (noise: own domain, DNS resolver) | yes (the proxy and DC addresses; the lead marks them) | yes (rbh.local, dns-res01, wsus01) | yes (NS-CORE-01 / 10.88.1.53, the DCs, the proxy) |
| Events from a card / Make events | yes | yes | yes (Zeek TSV lines offer none: make those by hand) |
| Hypothesis, hypothesis change | yes (Mina changes it mid-hunt) | set by the lead; change n/a | n/a |
| Report as TTP (step-by-step and full form) | yes (11 reports) | yes (11 reports; Grace uses Steps) | yes (12 reports; the juniors use Steps) |
| Subnet pick in a report's system field | n/a | n/a (its range target is an action request, below) | yes (FINA-T4 names the two Finance subnets) |
| New investigation deconfliction ("This looks like existing work") | n/a | n/a | yes (ENG #2: Create anyway past the #1 match) |
| Completeness meter / gaps / waiver | yes | meter and gaps yes; waiver n/a | meter and gaps yes; waiver n/a |
| Submit a report | yes | yes | yes |
| Adjacency / Adjacent dialog | yes (CORPIT #1 and #2) | n/a (one board per team) | yes (ENG #1 and #2) |
| Overlap (deconfliction) cards | yes (#2 overlaps #1) | n/a | yes (ENG #2 overlaps #1) |
| Peek drawer | yes | n/a | yes (ENG #2 -> #1) |
| Link investigation (related / same campaign) | yes (same_campaign within each team) | n/a for teams (the Fusion cell links across teams) | yes (ENG #2 linked from Peek as related, then same campaign) |
| Consolidate (merge duplicate boards) | yes (#2 into #1, Corporate IT) | n/a | n/a (a system merge instead) |
| Mind map / campaign naming + theory | yes (one campaign per team) | n/a | yes (Engineering: "SLATEBLOOM on campus", outline theory) |
| Network map / replay | yes (draft replay on each board) | draft replay (HUNT-1) | yes (subnet tiles, VMs on hosts; board and workspace replay) |
| COP release banner + import dialog | n/a (separate enclaves) | n/a (separate enclaves) | yes (all three, twice) |
| Ask Gold | yes (Corporate IT -> Gold) | yes (Hunt -> IT Operations: persistence on jump01) | yes (Finance & Admin -> Gold: a memory image) |
| Request action (containment) | yes (disable account, block domain) | yes, urgent (2 account lockouts, 3 IP blocks, subnet isolation, host containment) | yes (host contain urgent, FS-CORE-01 contain, block IP/CIDR, block DNS, subnet isolation) |
| Action request with a range (CIDR) target, routed to `netops` | n/a | yes (isolate 10.72.30.0/24; names no system) | yes (isolate 10.88.31.0/24; names no system) |
| Board legal hold (place; badge; blocks tombstone) | n/a | yes (HUNT-1, placed by the lead) | n/a |
| Close a board with requests in flight (KD-56), then reopen | n/a | yes (subnet task executed on the closed board; reopened by an update request) | n/a |
| Evidence promote / download / tombstone | promote + download yes; tombstone n/a | promote yes; tombstone refused under the legal hold | promote yes; tombstone n/a |
| Bulletins list / start board from a bulletin | read yes (bulletin to both teams) | start CLIN-1 from the advisory (Clinical only) | read yes (advisory to all three); start a board optional |
| Empty states that teach | yes (new member starts on an empty board) | yes (Clinical board, new member) | yes (the juniors start on empty boards) |
| Glossary terms on hover/focus | yes (new member) | yes (new members) | yes (the juniors) |

## Team plan (0.2.0, being built in steps)

The stories don't script the plan yet: it is being built in steps (the working theory and what we know first, then
hypotheses and questions), and each story gets its plan once a team can work it end to end.

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Plan: working theory (write, suggest, approve), what we know (facts, assumptions, ruled out) | not scripted yet | not scripted yet | not scripted yet |
| Plan: hypotheses by tactic (add, suggest, approve, verdict), which support a requirement | not scripted yet | not scripted yet | not scripted yet |
| Plan: questions under a hypothesis or a requirement (add, suggest, approve), their order by priority, owners, answers, not actually answered | not scripted yet | not scripted yet | not scripted yet |
| Plan: what to work on next (still open, one's own, one requirement), a tactic not expected, an assumption turned into a question | not scripted yet | not scripted yet | not scripted yet |
| Plan: a question's investigation plan (technical questions, sources and queries, results, answers), read by Management | not scripted yet | not scripted yet | not scripted yet |
| Plan: the investigations that work a question (start one, link one, close one), the technical question one works, the cards a result cites | not scripted yet | not scripted yet | not scripted yet |
| Plan: downloaded as CSV (its questions; its queries and actions), by the team, the Intel cell and Management | not scripted yet | not scripted yet | not scripted yet |

## Intel console

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Queue / claim a report | yes | yes | yes |
| TTP review: attribute, assess, TLP | yes | yes (all to FENWICK HOLLOW, AMBER) | yes (all to DRIFT HOLLOW; AMBER, one RED) |
| Attribution to default actor, then re-attribution | yes (Unknown actor -> SALTWIND) | n/a (attributed from the start) | n/a |
| IOC vetting (review_cell: confirm / reject / clear) | yes | yes, as `fusion_confirms` (confirm candidates; reject internal noise) | yes, as `fusion_confirms` (confirm 10; reject the compromised news domain) |
| Comment to the team | yes | n/a | yes (ask for the beacon evidence) |
| Return / hold / forward | yes (one return, one hold) | forward only (Incident Command does the return) | forward only |
| Version check (lead) | yes | yes (vets the encryptor-hash candidate there) | yes |
| Set TLP AMBER+STRICT on a report | yes (LSASS report) | n/a | n/a (one report marked TLP:RED) |
| Forward into Management (creates a version) | yes | yes (11 reports) | yes (12 reports) |
| Cross-team overlaps (`/intel/overlaps`) | yes (C2 domain, C2 IP, patient-zero WKS-CORP-14 / 172.22.10.14 as the WMI source, beacon.dll hash, svc account once flagged) | yes (encryptor hash, app-ehr01, ransom note), note passed to both boards | yes (C2 domain, C2 IP, worm hash across all three; note posted to the boards) |
| Threat actors: create, curate, merge | create + curate SALTWIND | create FENWICK HOLLOW (cluster) | create DRIFT HOLLOW (cluster) |
| Actor brief: write and publish | yes (SALTWIND brief v1) | optional (60-minute demo) | optional |
| Bulletin: compose and publish to teams | yes (to both teams) | yes (advisory to Clinical only) | yes (to all three, with indicators; the "not an IOC" warning on the news domain) |
| Action requests: endorse / return / decline | endorse (AR1 disable the service account, AR2 block the C2 domain) | endorse (7, incl. the retry and the one later denied) | endorse (all) |
| Link boards across teams (same campaign) | within each team (CORPIT #1 + #3, PORTOP #1 + #2); the cross-team tie is Intel's overlaps | yes (HUNT-1 + CLIN-1) | n/a |
| Questions to/from teams | yes | n/a | yes (Fusion asks Finance & Admin; Student Services asks Fusion) |
| Board reader / team mind map (read-only) | yes | n/a | yes (reads Engineering's campaign) |
| Libraries (templates, canned questions) | canned questions used | n/a | n/a |
| COP tab | n/a | n/a | yes (build from CSV, link candidates, two releases incl. red infrastructure) |

## Management portal

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Dashboard (by actor / by team), TLP chips | yes | yes | yes (by actor: DRIFT HOLLOW) |
| Report version: accept | yes | yes (most Hunt and Clinical reports) | yes (incl. bulk-accept by actor) |
| Report version: return with feedback | yes | yes (HUNT-T6) | yes (optional, for missing beacon evidence) |
| Request an update on an accepted version | yes | yes (HUNT-T9; reopens the closed board) | n/a |
| Two clearances see one AMBER+STRICT report differently | yes (Marcus AMBER can't see it; Pilar RED can) | n/a (one Incident Command user, AMBER+STRICT) | yes, at TLP:RED (Morgan AMBER can't see it; Ola RED can) |
| Acknowledge a version / brief / bulletin | yes | advisory yes; brief optional | advisory yes; brief optional |
| Actor brief read + acknowledge | yes | optional (60-minute demo) | optional |
| Bulletins read + acknowledge | yes | yes (the advisory) | yes (the advisory) |
| Live investigation (read-only), comment, suggest | comment + a question to a team | comment + suggest (tie 203.0.113.60 to HUNT-T7; the team applies it) | n/a |
| Action requests: approve / deny | approve (both) | approve 6, deny 1 (app-ehr01 containment, patient care) | approve (optionally deny one) |
| Export (PDF / DOCX) | yes (leadership read) | yes (PDF + DOCX of HUNT-T9 and HUNT-T7) | yes (version PDF and storyboard) |
| COP map | n/a | n/a | yes (DRIFT HOLLOW's lines across the shared estate; both releases listed) |
| Actor replay across the COP (shared network, one player) | n/a (separate enclaves) | n/a (separate enclaves) | yes (Ola) |

## Gold portal

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Assistance queue + reply in thread | yes (Ask Gold answered) | yes (reply and resolve) | yes (reply and resolve) |
| Tasks: mark executed (containment event) | yes (disable account, block domain) | yes (lockouts, IP blocks, subnet isolation) | yes (host contain, FS-CORE-01 contain, C2 IP and DNS blocks, subnet isolation) |
| Tasks: mark failed | n/a | yes (C2 block fails; retried as a new request) | optional (netops) |
| Executor group without Gold role (netops) | account present (Nadia); no task in this story | yes (Nina executes the CIDR subnet task) | n/a (Nadia holds Gold and netops; she executes the CIDR subnet task) |
| Board read-only behind a task/question | yes | yes | yes |

## Admin

| Feature / screen | 01 APT phishing | 02 Ransomware | 03 Watering-hole worm |
|---|---|---|---|
| Organization settings | yes (full setup) | yes (custom labels, retention) | yes (shared network, fusion_confirms, guided + locked, labels) |
| Users + CSV import (blank-roles / executor-only row) | yes (Nadia: netops, no roles) | yes (Nina: netops, no roles) | CSV import yes; blank-roles row n/a |
| Workspaces + CSV import | yes | yes | yes |
| Pipeline | default kept | default kept | default `[intel, management]` |
| Action catalog | seeded actions used (lockout_user, block_dns) | seeded actions used (lockout_user, block_ip_firewall, isolate_host_edr, isolate_subnet_router -> netops) | seeded actions used (isolate_host_edr, block_ip_firewall, block_dns, isolate_subnet_router -> netops) |
| Audit log / agent log / export | export used for leadership | n/a | audit and agent log shown |

## Tricky extractor / timestamp cases exercised (story 01)

defanged URLs/IPs (`hxxps[://]`, `[.]`); IPv6 (`2001:db8:4f::50`, bracketed and bare+port);
short name vs FQDN (`WKS-CORP-14` vs `wks-corp-14.halcyon.test`); `DOMAIN\user`
(`HALCYON\svc-replication`) and UPN/email (`j.harbor@halcyon.test`); hash with an algorithm label
(`SHA-256:`, `SHA256=`, `MD5:`); CIDR in a firewall rule (`203.0.113.0/24`, `172.22.40.0/24`);
JSON/ECS nested keys (Kibana docs); Windows event XML `<Data Name="TargetUserName">`; CEF lines
(proxy and firewall); Apache/NCSA timestamps; epoch seconds in a bare Zeek `ts` column and an
Amcache `first_run_epoch` column (no event, by design: epoch is read only under a time key); user
agents (`VesselSync/4.2`); registry keys (Run key); JA3/JA3S; a fictional CVE (`CVE-2026-31815`);
MAC addresses (DHCP lease); a UNC share path (`\\FS-PORT-03\Logistics$`, read correctly). Known
product gaps it shows: an internal FQDN under the org's `.test` domain read as a public domain in
free text, so two suggested movement events pair a host with its own FQDN; a campaign ID in a URL
path (`HLC-4420`) read as a host and suggested as an event endpoint. Noise left untagged or marked
common: `halcyon.test`, `RESOLVER-01` (172.22.20.53), `DC01`, `HLC-4420`.

## Tricky extractor / timestamp cases exercised (story 02)

CEF from the VPN gateway and the firewall (`suser`, `shost`, `dhost`); Windows event XML
`<Data Name="TargetUserName">` (4624, 4625, 5312, 7045, Sysmon 1); Kibana ECS nested keys
(`user.name`, `source.ip`, `winlog.event_data.LogonType`); epoch seconds under a time key (Splunk
JSON `_time`) and in a bare Zeek `ts` column (no event, by design); Apache/NCSA timestamps (VPN
portal); syslog without a year; IPv6 (`2001:db8:3a::15`, bracketed with a port); short name vs FQDN
(`DC01` vs `dc01.rbh.local`); `DOMAIN\user` (`RBH\svc-reporting`) and UPN
(`svc-reporting@rbh.local`); CIDR in a firewall rule (`10.72.20.0/24`); defanged URLs
(`hxxps[://]`, `[.]`); JA3; a fictional CVE (`CVE-2026-31199`); MAC addresses (DHCP, `ipconfig`);
user agents; registry keys. Known product gaps it shows: a UNC path (`\fs-files01\clinical`) read
as `DOMAIN\user`; a registry key with a space cut at the space; multi-line ECS events suggested
without endpoints. Noise left untagged or marked common: `rbh.local`, `dns-res01`, `wsus01`, the
ransom-note ID and VPN session ID read as host names, the schema URL in event XML.

## Tricky extractor / timestamp cases exercised (story 03)

Zeek `conn.log` and `dns.log` TSV with epoch `ts` (a bare column: no event, by design); Apache
combined logs from the compromised news site (NCSA timestamps); defanged URLs and IPs in the site
owner's email (`hxxps[://]`, `[.]`); IPv6 on both sides (ULA `fd88:10::17`, `fd88:31::24`; C2
`2001:db8:f00d::47`, bracketed with a port in `netstat`); short name vs FQDN (`SRV-STU-APP-01` vs
`srv-stu-app-01.campus.northgate.test`, a merge suggestion); MAC addresses in a DHCP log, one in
Cisco dotted form (`001a.2b3c.4d5e`); US numeric DHCP dates (left out as ambiguous); Kibana ECS
JSON with nested keys and a JSON-escaped `CAMPUS\\theo.marsh`; a Kibana Discover table; Sysmon
event XML `<Data Name=...>` with `SHA256=`/`IMPHASH=`; scheduled-task XML; CEF from the firewall
with a CIDR in the rule (`203.0.113.0/24`) and IPv6 endpoints; hashes with algorithm labels
(`SHA-256:`, `MD5:`, `ImpHash:`); JA3/JA3S; user agents (`WinHTTP/1.0 svc-telemetry/2.6`); registry
keys (`.reg` export, autoruns); prefetch and Amcache CSV; Volatility `netscan`/`pslist`/`malfind`;
`tasklist /v`; a fictional CVE (`CVE-2026-48815`); CIDRs in a scan summary (`10.88.20.0/23`).
Noise left untagged or marked common: `NS-CORE-01` (10.88.1.53), `DC-CORE-01`/`02`,
`PROXY-CORE-01`, the campus NAT address `198.51.100.7`.
