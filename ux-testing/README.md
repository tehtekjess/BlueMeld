# ux-testing

Human-run hunt stories for BlueMeld. Each story is a scripted, fictional intrusion that a
facilitator runs with real people, either **to demo** BlueMeld end to end or **to test** where it is
confusing or slow — especially for a junior hunter in the simpler view.

The stories are **user-driven**: there is no SIEM, MISP, STIX, or intake integration. An admin
imports teams and users from CSV, each team imports its asset CSV, the Intel cell builds actors and
bulletins by hand, and hunters paste what they "found" in Splunk, CrowdStrike Falcon, Kibana, or
host analysis into the board's **Add findings** dialog (or the composer). Everything else is typed
through the screens.

## The three stories

| # | Folder | Attack | Teams | Settings it exercises |
|---|---|---|---|---|
| 01 | [`01-apt-phishing/`](01-apt-phishing/) | An APT (SALTWIND) through a phishing email: ISO/LNK → loader → HTTPS C2 with a DNS fallback → LSASS theft and Kerberoasting → WMI lateral movement into Port Operations → staging and exfiltration | Maritime firm, 2 teams (Corporate IT, Port Operations) | `separate_enclaves`, `review_cell`, coach operational, model policy off, default labels |
| 02 | [`02-ransomware/`](02-ransomware/) | Ransomware (written by S2) | Regional health system | Custom labels, coach training, legal hold, retention |
| 03 | [`03-watering-hole-worm/`](03-watering-hole-worm/) | A worm from a watering-hole site (written by S3) | Polytechnic, 3 teams | `shared_network`, COP, `fusion_confirms`, coach guided |

The three differ deliberately in organization, roles, sources, settings, and attack, so that
running all three reaches as many of BlueMeld's features as possible. The feature coverage per
story is in [`coverage.md`](coverage.md).

## Going through a story alone

`npm run click-through` (in `frontend/`) goes through a story with one person: every click of a step is written out for them, with what to paste, or the step is done in front of them, and they say whether the result is right (DEV.md, "The click-through"). It finds what doesn't work or doesn't look right. It can't show whether a newcomer finds their way, which is what a session with people is for. It covers phase 1 of story 01 so far.

## How to run a story

A story folder holds everything the facilitator needs:

```
NN-name/
  README.md     the synopsis, the cast (an account per role), and what it exercises
  setup/        org.md (create-org + every Admin setting), teams.csv, users.csv,
                env-<team>.csv + env-<team>.md, intel.md
  artifacts/    the text each hunter pastes, by team or role, as T+hhmm-<source>-<slug>.txt
  script/       timeline.md (the master timeline), one file per role (goals, not click paths),
                demo.md (a 30- and a 60-minute cut)
  answers.md    the facilitator's answer key: the boards, events, reports, IOC decisions,
                actions, and decisions each run should end with
```

### As a test session

The point of a test session is to **measure**, not to get through the script. Use
[`method.md`](method.md) and the templates in [`templates/`](templates/).

1. **Set up the organization once, before anyone arrives.** Follow `setup/org.md` step by step:
   create the org, apply every Admin setting, import the teams and users CSVs, then sign in as a
   member of each team and import that team's `env-<team>.csv` (Environment → Import systems CSV →
   review → accept) and type the subnets, services, trusts and baselines from `env-<team>.md`.
   Have the Intel cell create the actors and bulletins from `intel.md` where the script says
   "before play". Setup takes about 45 minutes.
2. **Seat one person per role** (see the story's cast table) at their own screen. Give each the
   role file in `script/` — it lists their goals, not click paths, so the session measures whether
   they can find their way.
3. **One observer per participant** takes notes with the think-aloud prompts in `method.md` and
   fills in a row of `templates/session-log.csv` per step: success, time on task, the Single Ease
   Question, errors, and any hints.
4. **At the end of the session**, each participant fills in the SUS questionnaire
   (`templates/sus.md`).
5. **Roll the notes into findings** (`templates/findings.md`), each with a Nielsen severity.

### As a demo

Follow `script/demo.md`, which picks the live steps, the pre-staged steps, and the role to show,
for a 30-minute or a 60-minute slot. The facilitator drives; the audience watches. Pre-stage the
earlier parts of the attack chain so the demo opens on a board that already has findings.

## Roles a session needs

A full run of story 01 needs **11 people** (one per account). A smaller session can double up:
one person can hold Intel analyst + Intel lead, and one can hold both Management clearances by
signing in as each in turn — but the TLP-clearance contrast (see below) needs two Management
accounts open at once. The minimum that still exercises the cross-team flow is **6**: two hunters
(one per team), an Intel lead, a Management user, a Gold user, and the facilitator as admin.

The roles, in BlueMeld's default labels (story 01 uses them):

- **Investigator / Lead** — the hunters on a team's board. At least one hunter should be a new
  member, so the **simpler view** ("Show advanced tools" off) is exercised.
- **Intel cell** (analyst and lead) — vets reports, decides IOCs, attributes, runs the version
  check, forwards to Management, publishes briefs and bulletins.
- **Management** — reads finished versions and decides. Story 01 needs **two**, at different TLP
  clearances, to show one report two ways.
- **Gold team** — carries out approved containment (disable an account, block a domain).
- **Admin** — the facilitator; sets the org up and does not play.

## Resetting between runs

BlueMeld keeps all state in its database and object store. To start a story over:

- **Full reset (recommended between stories):** `docker compose down -v` tears down the stack and
  its volumes, deleting all data. Then `docker compose up -d --build` and run the story's
  `setup/org.md` from the top. This also clears any demo seed.
- **Lighter reset (re-run the same story):** create the organization again under a **fresh slug**
  (for story 01, `halcyon-2`, `halcyon-3`, …) and re-run `setup/org.md` against it. The old run's
  data stays untouched under the old slug; nothing from it leaks into the new run, because every
  organization is isolated. Use this when you want to keep a previous run's boards to compare.

Do not reuse a slug across runs without a `down -v`: `create-org` refuses a slug that already
exists.

## The fiction rules

Everything in these stories is invented. Keep it that way when you extend them:

- **External IPv4** only from the documentation ranges `192.0.2.0/24`, `198.51.100.0/24`, and
  `203.0.113.0/24`; **IPv6** only from `2001:db8::/32`.
- **Internal addresses** are RFC 1918, a different range per story, and never `10.4.0.0/16` (the
  built-in demo uses that). Story 01 uses `172.22.0.0/16`.
- **Domains and emails** end in `.example` or `.test`.
- **Hashes** are random hex — never a real malware hash — and there is no working exploit or
  malware code anywhere.
- **Organizations, people, threat actors, and malware are fictional** and named in the story.
- **Nothing from the built-in demo seed** (INVOICE SPIDER, `corp.example`,
  `cdn-update-service.net`, j.moreno, WKS-FIN-07, 10.4.0.0/16, and the rest).
- **Timestamps** are consistent across tools and in UTC, on a fixed fictional date (story 01 uses
  2026-06-15), never 21–23 September. `T+hhmm` in an artifact's file name is the offset from the
  session start at which that artifact is handed to the hunter; the timestamps *inside* the
  artifact are the attack's own UTC times.
