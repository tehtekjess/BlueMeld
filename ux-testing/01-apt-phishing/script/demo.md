# Demo cuts - story 01

For showing BlueMeld, not measuring it. The facilitator drives. Pre-stage the earlier attack so the
demo opens on boards that already have findings, then play the interesting beats live. Sign-in
password `Halcyon-Hunt-2026!`.

## Pre-stage before either demo

Run `setup/org.md` fully. Then, as the teams, play the hunt up to the point each cut starts:

- For the **30-minute** cut, pre-stage everything through Phase 5 (both teams' boards built, reports
  drafted but **not** submitted). Leave actors as Unknown. Start the demo at submission.
- For the **60-minute** cut, pre-stage only Phase 1 (CORPIT #1 with the phish and the first beacon
  findings). Play the rest live.

Keep two Management windows open side by side (Marcus AMBER, Pilar RED) for the clearance beat.

## 30-minute cut - "from a hunter's finding to a leadership decision"

Show one vertical slice end to end. Roles shown: a hunter, the Intel lead, both Management users,
Gold.

| Min | Show | Steps |
|---|---|---|
| 0-5 | A hunter's board in the **simpler view**: the empty state, **Add findings** with the phishing email, chips and a suggested event, the "what's next" strip. Submit the C2 report from the **step-by-step** drawer. | CIT-01, CIT-19 |
| 5-9 | The duplicate board and **consolidation**: open the beacon alert as #2, show the overlap card and Peek, fold it into #1. | CIT-11, CIT-12 |
| 9-14 | Intel: claim, the **cross-team overlaps** view (the same C2 and account on both teams), vet IOCs, create **SALTWIND** and **re-attribute** from Unknown actor. | I-01, I-02, I-03, I-04 |
| 14-18 | The **version check**: Intel lead writes the Management text, releases evidence, sets **AMBER+STRICT** on the credential report, forwards. | I-08, I-09 |
| 18-24 | Management, two windows: Marcus (AMBER) **accepts** the C2 report and **requests an update**; then show the credential report is **missing from his dashboard** but **present for Pilar (RED)**, who accepts it. | M-01, M-02, M-03, M-04 |
| 24-28 | The **fast lane**: a block-domain and disable-account request, endorsed, approved, then Gold **marks it executed** and the board shows both containment events. | I-10, M-08, G-02, G-03 |
| 28-30 | The **brief and bulletin** published; wrap on the mind-map campaign spanning both teams' boards. | I-11, CIT-18, POPS-09 |

## 60-minute cut - "the whole intrusion, both teams"

Play the attack chain in order so the audience sees the picture build. Add the pieces the 30-minute
cut skips: the full hunt on both teams, the DNS fallback, the host triage, the OT segment and the
exfiltration, the Ask-Gold thread, a returned report round-trip, and the replay.

| Min | Show | Steps |
|---|---|---|
| 0-12 | Corporate IT builds CORPIT #1 live: the phish, the execution event, the HTTPS beacon and the DNS fallback, the persistence; set and change the hypothesis. Show the glossary and the strip for the new member. | CIT-01..CIT-10, CIT-17 |
| 12-18 | Consolidate the duplicate; open the credential-theft board; Kerberoasting; link into one campaign on the mind map. **Ask Gold** for a memory image; Gold answers. | CIT-11..CIT-18, CIT-22, G-01 |
| 18-30 | Port Operations, blind to Corporate IT, builds its two boards: WMI onto the file server, staging, WMI into the OT jump host, the beacon and the **48 MB exfil**, the Linux `auth.log`/bash history, the DHCP MAC. Name the Port Operations campaign. | POPS-01..POPS-09 |
| 30-38 | All reports submitted under Unknown actor. Intel claims, sees the overlaps, vets IOCs, creates SALTWIND, re-attributes, **returns** one report and **holds** another; the team resubmits. | CIT-19..CIT-21, POPS-10, POPS-11, I-01..I-07 |
| 38-46 | Version check and forward, including the **AMBER+STRICT** credential report. | I-08, I-09 |
| 46-54 | Management, two clearances: accept, return, request-update, the AMBER+STRICT contrast, a **question to a team** from the live view, a **PDF export**; approve the two containment requests. | M-01..M-08 |
| 54-58 | Gold executes both containments; show the **containment events** on the boards. | G-02, G-03 |
| 58-60 | Publish the **brief and bulletin**; finish on a **replay** of one version as Management sees it. | I-11, M-07 |

Tip: the **replay** (on a board or a version) is the most visual moment - end on it.
