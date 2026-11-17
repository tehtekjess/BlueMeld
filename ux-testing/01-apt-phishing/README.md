# Story 01 - APT via phishing (SALTWIND at Halcyon Maritime)

## Synopsis

Halcyon Maritime is a fictional maritime logistics and port operator. A targeted actor, **SALTWIND**
(aka TG-4420, "Sea Lance"), spearphishes a finance analyst in Corporate IT with an ISO attachment.
The ISO carries a LNK that runs a small loader; the loader beacons out over HTTPS to a CDN-styled
C2 and falls back to DNS TXT when the channel is quiet. The actor dumps LSASS, Kerberoasts the
`svc-replication` service account, and uses that credential to move by WMI out of Corporate IT and
into **Port Operations**: onto a logistics file server and an OT jump host that bridges to the crane
control segment. Data is staged into a 7-Zip archive on the file server, pulled to the Linux jump
host, and exfiltrated in one large HTTPS PUT to a cargo-themed host.

**The two teams each find half.** Corporate IT finds the phish, the execution, the C2, and the
credential theft. Port Operations finds the lateral movement, the staging, and the exfiltration.
Neither team sees the other's boards; only the Intel cell sees that the same C2 domain and address,
the beacon's hash, and Corporate IT's patient-zero workstation (the source of the WMI calls) appear
on both sides - a cross-team campaign.

## Settings

`separate_enclaves` - `review_cell` - coach **operational** - model policy **off** - **default**
labels (Intel cell, Management, Gold team, Bulletin). Full steps in `setup/org.md`.

## Cast

Sign-in password for everyone: `Halcyon-Hunt-2026!`. Email domain `halcyon.test`.

| Person | Email | Role | Team | Clearance | Executor group | Note |
|---|---|---|---|---|---|---|
| Dana Okafor | dana@halcyon.test | Lead | Corporate IT | AMBER | - | runs board #3 (creds) |
| Raj Patel | raj@halcyon.test | Investigator | Corporate IT | AMBER | - | experienced; advanced tools **on** |
| Mina Sorensen | mina@halcyon.test | Investigator | Corporate IT | AMBER | - | **new member; simpler view** |
| Tomas Reyes | tomas@halcyon.test | Lead | Port Operations | AMBER | - | runs board #2 (OT, exfil) |
| Aisha Bello | aisha@halcyon.test | Investigator | Port Operations | AMBER | - | runs board #1 (file server) |
| Ivan Kowalski | ivan@halcyon.test | Intel analyst | - | AMBER | - | vets, comments, IOC decisions |
| Lena Fischer | lena@halcyon.test | Intel lead | - | RED | - | version check, forward, brief, bulletin |
| Marcus Vale | marcus@halcyon.test | Management | - | **AMBER** | - | cannot see the AMBER+STRICT report |
| Pilar Cruz | pilar@halcyon.test | Management | - | **RED** | - | sees and decides the AMBER+STRICT report |
| Gabe Mwangi | gabe@halcyon.test | Gold | - | RED | gold | disables the account, blocks the domain |
| Nadia Petrov | nadia@halcyon.test | (executor only) | - | AMBER | netops | executor group, no Gold role - Tasks only |
| Sam (admin) | admin@halcyon.test | Admin | - | RED | - | facilitator; sets up, does not play |

New-member note: Mina's account is created by the CSV import with `show_advanced_tools` at its
model default (**off**), so she lands in the simpler view. Confirm this in setup; set Raj's **on**.

## What it exercises (feature checklist by screen)

- **Board (hunter):** Add findings (paste-first), the "what's next" strip, the empty states and
  glossary for the new member, tag menu and "this identifies a system", IOC flag (review_cell),
  mark common (noise), events, hypothesis change, **Report as TTP** in the step-by-step drawer and
  the full form, completeness/gaps, submit, adjacency + overlap cards + **Peek**, link
  (same_campaign), **Consolidate** a duplicate, the mind map campaign + theory, draft replay,
  **Ask Gold**, **Request action**.
- **Intel console:** Queue + claim, attribute to the **default actor** then **re-attribute** to
  SALTWIND, assess, set TLP including **AMBER+STRICT**, IOC vetting, comment, return, hold, the
  **version check**, forward into Management, **cross-team overlaps**, create + curate the actor,
  write and **publish the actor brief**, compose and **publish a bulletin** to both teams, questions.
- **Management:** dashboard + TLP chips, **accept**, **return**, **request an update**, one
  **AMBER+STRICT report seen two ways** (AMBER vs RED), acknowledge, live investigation comment, a
  **question to a team**, PDF/DOCX export.
- **Gold:** assistance reply, **mark executed** (disable account; block domain) with the containment
  event, board read-only behind a task; an executor-only account present (netops).
- **Admin:** full organization setup, user CSV import including an **executor-only row**, workspace
  CSV import, action catalog, export.

## Size

**34 artifacts** - Corporate IT 19, Port Operations 14, Intel reference 1 - across Splunk,
CrowdStrike Falcon, Kibana/Elastic and host analysis (Sysmon/Security event XML, Amcache, registry,
Volatility, Zeek TSV, Apache, DHCP, auth.log, bash history, `.eml`). The tricky cases from
`coverage.md` are mixed in.

## Timings

- **Setup:** about 45 minutes (org, imports, both teams' environments, Intel's before-play items).
- **Full run:** about 3 hours with 11 people, or 2 hours at the 6-person minimum.
- **Demo:** a 30-minute cut and a 60-minute cut in `script/demo.md`.
