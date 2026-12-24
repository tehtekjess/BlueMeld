# Changes

Each release of BlueMeld, newest first. A release is the git tag `v<version>`: check it out to deploy it ([README](README.md#set-up-your-organization)). BlueMeld brings its database up to date when it starts, so an upgrade is a backup ([README](README.md#backups)), the new release's tag checked out, `docker compose pull` and `docker compose up -d`.

## Unreleased

- **"Contained" on the map means contained.** Any executed action used to mark its system contained, and nothing ever took the mark away.
  - **Only an action that cuts a system off contains it:** Network-contain a host and Isolate a subnet do. Blocking an address or a name, and locking out an account, are recorded as before and contain nothing. An admin says which of the organization's own actions do: **Contains target** in the action catalog.
  - **Isolating a range contains the systems known in it,** on the map, the common operating picture and in replays. Before, it contained none.
  - **A contained system that is active again is compromised again,** with both times in its tooltip. On a shared network that holds for every team, whichever team saw it, and their open maps follow.
  - **On a shared network the maps agree:** each reads containment from the teams' events, so a team that links the machine later sees it contained too.
  - **The system panel** lists the isolation of the subnet a system was in.
  - **A pasted log line of a blocked connection** becomes a connection, not a containment of both its ends.
  - **Before recording an execution,** Gold reads what the map will show. An isolation that names one of the board's observables contains the system that goes by it. A request for an account lockout offers the board's accounts first, not its systems.
- **Adding findings reads better.**
  - **A pasted email makes one event,** its delivery, at the time the mail server received it. A `Received` header that runs over several lines used to add a second event, **Other**, with a piece of the header as its text.
  - **Known system** in the review means one of your own. It also marked the attacker's address, once another board had named it.
  - **Usually an IOC** no longer marks your organization's own email addresses, domains and links (the names under **Internal domains**).
- **A pasted record of several lines makes one event that names its machines.** A Windows event as XML, and a detection's fields (`Host:` on one line, `Timestamp:` on another), were read line by line: the suggested event had the time and nothing else, and a Sysmon record made two. A detection's event is now of the kind its tactic says.
- **A kind of event for stolen credentials.** **Credential access** is for credentials taken: LSASS's memory read, a Kerberoasting, a DCSync. BlueMeld reads it in a pasted detection too. On the map a theft on one system compromises it; one that asked another system for the credentials compromises neither. A report of a credential-access technique that cites no events plays as one.
- **A report's Behavior no longer starts with raw log text.** Made from events whose descriptions only repeat a log, a report starts with an empty Behavior and asks for it in your words. Descriptions that people wrote, and an email's delivery, still start it.
- **A time copied from a log can be pasted into an event's When (UTC).** The field ignored pasted text.
- **An event's card lists each value once.** It showed the event's values in grey, and those found in its text again in blue.
- **The board's details can be folded away, or moved to another screen.** The icon after the side pane's tabs (or **0**) folds them into a strip down the right edge, where each tab's name and count stay; the board remembers it. **Open the details in their own window** (the strip, or the board's ⋯ menu) puts them in a browser window for a second screen, working with the board as one: **Put back on the board** in either, or closing the window, returns them.
- **The quick actions stand at the board's left edge,** where they no longer sit against the side pane.
- **Idle connections are kept for 130 seconds,** longer than nginx or Caddy keep one for another request. After 5 seconds, as before, a request now and then went out on a connection BlueMeld had just closed, and failed.
- **Pages keep up with a busy team.** When live updates came in faster than the server answered a page's reload (a few a second, with many people at work), each one cut off the reload under way. The page kept what it showed until things went quiet, so your own change, saved, could look as if it hadn't been.
- **A value's pill on the mind map fits its text however far the map is zoomed.** The text was laid out at the size the zoom showed it, so it measured a little longer or shorter at another zoom than when its pill was drawn: up to 3 px on Linux.
- **The line that says a board overlaps another keeps its names inside their buttons,** and has its buttons on a row of their own. A long system name ran out of its button.
- **Consolidating two boards takes away what each said about overlapping the other.** The line "This board overlaps #1" used to move onto #1 itself.
- **Signing out always ends at a plain sign-in page.** Now and then it kept the page you were on, and opened it for whoever signed in next on that browser.
- **The firm's kit** is now version 2, which holds each action's **Contains target**. A version 1 kit is still read.
- **For API clients:** actions in the catalog have `contains_target` (left out of a save, it keeps what it was), events have `contained_system_ids`, and the map's systems `contained_at` and `active_again_at`.

**Upgrading:** migration 0033 works out what each executed action contained from what it did, so systems that were only named in a lockout or a block stop showing as contained. A subnet isolated before the upgrade still marks none of its systems: ask for the isolation again if they should show as contained. Check **Contains target** on your own actions: it is on for those whose name says that they isolate, contain or quarantine a system or a subnet.

## 0.4.0 — 2026-12-14

Deploying BlueMeld: an image published with each release, the first organization set up in the browser, and demo mode as a switch of its own.

- **Set up BlueMeld in the browser.** On a new server that isn't in demo mode, the sign-in page offers the setup instead of the form: your organization (for real incidents, or an exercise), and you, its first administrator. It makes the same organization as `bluemeld create-org`, and signs you in. The setup is open for 15 minutes after the server starts, to whoever opens it first; after that it stays closed until a restart (`docker compose restart app`) opens it again. Once there is an organization the setup is gone. **Upgrading:** migration 0032 adds the table that keeps when the setup opened; a server that already has an organization never shows the setup.
- **A published Docker image.** Each release's image is built on GitHub when the release is tagged, checked for known vulnerabilities, and published as `ghcr.io/tehtekjess/bluemeld:<version>`. `docker-compose.yml` names it, so `docker compose pull` and `docker compose up -d` deploy a release without building it; `up -d --build` still builds from the source.
- **Demo mode.** `BLUEMELD_DEMO_MODE` replaces `BLUEMELD_SEED_DEMO`: in demo mode the demo organization is created at start, and the sign-in page lists its accounts, on any address. Out of demo mode the list is gone, where before it showed on `localhost` even with no demo. **Upgrading:** rename `BLUEMELD_SEED_DEMO` to `BLUEMELD_DEMO_MODE` in your `.env`; the old name is no longer read.
- **Third-party notices.** The license of every npm package in the browser app is at `/third-party-licenses.txt`, and the d3 packages' licenses are at the top of every exported replay.
- **The requirement suggestions' path.** `GET /v1/requirement-suggestions` lists the suggestions waiting, in place of `GET /v1/requirements/suggestions`, which was also the path of a requirement whose id is `suggestions`. **Upgrading:** an API client that reads the suggestions uses the new path.
- **Storage keys.** Local storage refuses a key with a backslash or a colon on every system. Before, Linux took `..\outside.bin` and `C:/Windows/win.ini` as names inside the store. BlueMeld makes its keys itself, and none has either.
- **Releases in the guides.** The README and the operator's guide check out a release's tag rather than `dev`, and say how to upgrade. SECURITY.md says which release gets security fixes.

**Upgrading from 0.3.0:** rename `BLUEMELD_SEED_DEMO` to `BLUEMELD_DEMO_MODE` in `.env`, check out `v0.4.0`, and run `docker compose pull` and `docker compose up -d`: one migration (0032) when BlueMeld starts. An API client that reads the requirement suggestions uses `GET /v1/requirement-suggestions`.

## 0.3.0 — 2026-12-12

The rest of each team's plan: its hypotheses, the questions that test them, how each question is worked, and the coach.

- **Hypotheses by ATT&CK tactic.** A team's hypotheses, each under a tactic and tied to the requirements it supports, with a verdict: testing, supported or refuted. A strip of the tactics shows how many TTP reports fall under each. Management and the Intel cell can mark a tactic as not expected in this incident, with the reason.
- **Questions.** The questions that test a hypothesis or answer a requirement, by tactic or by priority (high, medium and low, then in the team's order), with an owner and an answer. Team members suggest hypotheses and questions; Management and the Intel cell add them and approve suggestions. The filters stay in the address, and answered questions fold away.
- **Investigation plans.** Each question has its own plan of technical questions: why each is asked, where to look, the queries or actions, what the team is looking for, and the result.
- **Investigations on the plan.** An investigation says which questions it serves, from the moment it starts. The plan names the investigations working each question, and lists the investigations linked to none. Technical questions are worked in investigations, and their results cite the cards there.
- **The coach on a plan.** On request, the coach reviews a team's plan. Its checks need no model: tactics with TTP reports but no hypothesis, assumptions no question tests, hypotheses with no question, and requirements nothing on the plan answers. Each finding opens the right dialog, already filled in. Where the model policy allows, the coach adds its own observations and another way to read the facts, and you can ask it about the plan.
- **Download.** A plan downloads as two CSV files: its questions, and its queries and actions.
- **Pinned packages.** Every Python package is pinned (`backend/constraints.txt`). The image, CI and new development setups install those versions.
- **Fixed:** when the coach tried an answer on a board a second time, its request to the model could hold personal data that redaction had removed.

**Upgrading from 0.2.0:** seven migrations (0025 to 0031) add the plan's tables when BlueMeld starts.

## 0.2.0 — 2026-12-10

The top of each team's plan, which becomes the team's first page.

- **The plan.** A team's **working theory** (what it thinks is happening, with its earlier versions kept) and **what we know** (facts and assumptions, each with a source). Team members suggest changes; Management or the Intel cell approves them.
- **Requirements on the plan.** The incident's requirements, with why each matters and where it stands for the team. Management adds requirements; the Intel cell and team members suggest them, and Management approves. A requirement has an answer for each team as well as the incident's.
- **Every team's plan** in the Intel console and Management, under **Plans**, with a count of the plans that have changes waiting.
- **Side pane tabs** that don't fit go under **More**.
- **Fixed:** reordering requirements could deadlock with another change made at the same moment; a growing text box kept its old size when its width changed; react-router 7.18.5, for two high-severity advisories.

**Upgrading from 0.1.0:** two migrations (0023 and 0024) when BlueMeld starts.

## 0.1.0 — 2026-11-17

The first release: investigation boards; TTP reports and their review by the Intel cell and Management; urgent action requests and the Gold cell; the common operating picture; the mind map and the network map, with replays; exports; the coach; and one deployment per incident, from a firm's kit to the close-out, the customer's handover and the purge. The [README](README.md) describes it all.
