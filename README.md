# BlueMeld

BlueMeld is where threat-hunting and incident-response teams work an investigation and turn it into reviewed reports. A team works on a board that feels like a whiteboard. An Intel cell vets and enriches every report. Management accepts each one or sends it back, and can replay what happened on a map of the network.

It runs the same way for a cyber exercise and for a real incident. An exercise is just a configuration: different labels ("Blue team", "Fusion cell"), a Socratic coach, and a different review pipeline.

**Contents**
- [What BlueMeld does](#what-bluemeld-does)
- [How work flows](#how-work-flows)
- [Key concepts](#key-concepts)
- [Roles](#roles)
- [Getting started](#getting-started)
- [Requirements](#requirements)
- [Configuration](#configuration)
- [Integrations](#integrations)
- [Status and roadmap](#status-and-roadmap)
- [Documentation](#documentation)
- [License](#license)

## What BlueMeld does

- **A board per investigation.** Paste logs, write notes, drop screenshots and files. Text you paste becomes typed observables (IPs, domains, hashes, accounts, …). Timestamps become one-click event suggestions. Files are hashed on arrival and kept as immutable evidence.
- **TTP reports are the product.** Each one describes one occurrence of an ATT&CK technique: the source, target and affected systems, the time range, confidence, the threat actor, and the events, observables and evidence behind it. Per-technique templates say what each report needs.
- **Review in two steps.** The Intel cell vets and enriches each report. When an Intel lead forwards a report to Management, BlueMeld freezes it as a version. Management accepts each version or returns it with questions, and can accept a threat actor's reports in bulk.
- **A fast lane for action.** A team can request containment or another action from an open board. The Intel cell endorses it, Management approves it, and the Gold team carries it out, while the hunt continues. Management sees an urgent request as soon as it is raised, and the Intel lead can approve one on Management's word. Every approval records whose authority it rests on, Management's own, an instruction, or the customer's, and nobody decides on a request they raised.
- **One picture of the network.** Each team keeps an environment of systems and subnets. The Intel cell builds a common operating picture (COP) and releases it to the teams in versions. Events and reports hang on that map.
- **Play mode.** Replay an investigation, a TTP report, a threat actor's accepted reports, or a date range on the network map. Replays can be exported as a self-contained HTML file or a PDF storyboard.
- **Connections across boards.** Boards that share a system or an observable are flagged as adjacent. The mind map (a link chart) shows what connects the boards and lets the team record campaigns and open questions.
- **A plan per team.** Each team works from a question-driven plan: its working theory, what it knows, its hypotheses by ATT&CK tactic, and the questions that test them, each with an investigation plan and the investigations that work it. Management and the Intel cell read and steer every team's plan.
- **An optional AI coach.** It asks the team questions, reviews a team's plan on request, and drafts plain-language text for Management. The organization's model policy decides whether any model is used. It is off by default.
- **Integrations.** There is a scoped REST API, signed webhooks, a pull feed, IOC/STIX/MISP import, and exports to PDF, DOCX, JSON, STIX 2.1, MISP and HTML.

## How work flows

```
 Team (workspace)                Intel cell                         Management
 ───────────────                 ──────────                         ──────────
 board ─▶ TTP report ─ submit ─▶ claim, vet, enrich ─ forward ────▶ version vN
          ▲                       │   (Intel lead runs the            │  accept ─▶ accepted
          └──── returned ─────────┘    version check)                 │  return ─▶ back to the team
          ▲                                                           │
          └──────────────────────── returned ─────────────────────────┘

 Action request:  team raises ─▶ Intel endorses ─▶ Management approves ─▶ Gold executes
```

- **Investigations are never submitted.** They hold the ambiguity. Only TTP reports move through review.
- **Gaps are checked before submit.** A report is checked against its technique's template. Missing required items must be filled or waived with a reason.
- **Versions are immutable.** Each time a report is forwarded into Management, BlueMeld creates a new version with its own TLP marking, management text and replay. Earlier versions stay readable.
- **The pipeline is configurable.** An admin can add external stages, such as a judging service in an exercise. BlueMeld talks to them through the API.

## Key concepts

| Concept | What it is |
|---|---|
| **Workspace** | A team's space: its boards, environment and reports. Shown as "Blue team" in the exercise labels. |
| **Plan** | A team's first page: its **working theory** (what it thinks is happening, kept with its earlier versions), **what we know** (its facts and assumptions, each with a source), what Management needs to know, its **hypotheses** by ATT&CK tactic, and the **questions** that test them, in the order they are worked. |
| **Question** | Something a team has to find out, under one of its hypotheses or straight under a requirement, with a priority, an owner and an answer. Its **investigation plan** breaks it into technical questions: the sources to look in, the queries or actions to run there, and what came of each. Investigations linked to it do the work, and their cards back the results. |
| **Requirement** | One thing Management needs to know about the incident ("Is data leaving the network?"), in order, at most 20. Management adds them; anyone else suggests one for Management to approve. Management and the Intel cell answer each, for the incident or for one team. |
| **Investigation (board)** | The working board: a stream of cards plus tabs for summary, events, TTP reports, observables, systems and evidence. |
| **Card** | One item on the board: a note, excerpt, query, screenshot, file, event, hypothesis, check (a search that found nothing, or couldn't be run), a comment from the Intel cell, Management or Gold, coach output, or a BlueMeld status note. |
| **Observable** | A typed value, such as an IPv4 address, domain, SHA-256 hash, JA3 fingerprint or `DOMAIN\user`. An **IOC** is an observable flagged as an indicator. Depending on the organization's IOC mode, either the team's flag counts at once or the Intel cell confirms it. |
| **Event** | A timestamped fact with a source and target system, a principal, and evidence. Events drive the replay. |
| **Evidence** | A hashed, immutable file or text. Downloads are hash-checked and audited. A lead removes evidence by tombstoning it. The stored file is deleted (unless object lock still holds it), but its hash and audit trail remain. Legal hold blocks tombstoning. |
| **System** | A machine or service in one of three bands: red (adversary), grey (external, not yet known to be hostile) or blue (your own network). Systems can be merged as aliases (undoable) or split, and VMs can sit on a host. |
| **TTP report** | One occurrence of an ATT&CK technique. Its key is the team code plus a number, for example `BLUE1-T7`. |
| **Version** | The frozen copy of a TTP report that Management reads and decides on. |
| **Threat actor** | An organization-wide catalog curated by the Intel cell. Teams can propose new actors. Intel publishes actor briefs, which Management acknowledges. |
| **COP** | The common operating picture: the organization's network map, built by the Intel cell and released to teams in numbered versions. |
| **Bulletin** | An Intel release to teams, with indicators, techniques and a TLP marking. Shown as "Advisory" in the exercise labels. A team can start an investigation from a bulletin. |
| **Action request** | A request for containment or another action against a system or observable, routed through Intel and Management to an executor group. |

**Display labels.** Admins can rename the concepts shown on screen. The API always uses the neutral names.

| Neutral (default label) | Exercise label | Real-world meaning |
|---|---|---|
| Workspace | Blue team | An IR team, SOC shift, region or client engagement |
| Intel cell | Fusion cell | Threat-intelligence analysts who vet every report |
| Management | Management | An incident commander, CISO or leadership; or exercise control (a white cell) |
| Gold team | Gold cell | Tool specialists and the people who carry out remediation |
| Bulletin | Advisory | An intel release or IOC push to teams |
| External stage | External stage | An optional extra review stage, such as judging in an exercise |

## Roles

Each user signs in once and sees an **area** for each role they hold. A user with several areas can switch between them from the grid icon in the top bar. Investigator roles are granted per workspace; every other role applies across the organization.

The full behaviour of every screen is in [SPEC.md](SPEC.md).

### Investigator — `/app/`

You work the boards in your workspace.
- **Plan.** Your team's first page. The **working theory** says what the team thinks is happening; anyone on the team suggests a change, and Management or the Intel cell approves it. **What Management needs to know** lists the requirements in order, why each matters, and the answers for your team and for the incident; suggest one there. **What we know** holds the team's facts and assumptions, each with its source; rule an assumption out when it proves wrong, or turn it into a question that tests it.
  - **Hypotheses and questions.** Suggest a hypothesis under the ATT&CK tactic it belongs to, and the questions that would show whether it holds; Management or the Intel cell approves them. The tactics show which have TTP reports and no hypothesis yet. The questions are worked in order of priority: arrange the list **By tactic** or **By priority**, and narrow it to what is **Still open** or **Mine**.
  - **Investigation plans.** Open a question to write how the team will answer it: technical questions, each with the sources to look in and the queries or actions to run there, and what each looks for. Record what came of each, and answer the technical question.
  - **Investigations.** Start an investigation from a question, or link one already open. A technical question can be worked in a linked investigation, and its results cite that investigation's cards. An investigation's **Summary** lists the questions it works, under **Plan**.
  - **Coach.** **Coach** reviews the plan on request and says what it may be missing; each check opens the plan's own dialog, filled in, for you to send or not. With a model, it also adds its own observations and another reading of the facts, and answers your questions about the plan, naming each item of the plan by its own words. It reads your team's plan alone, and changes nothing.
  - **Download.** **Download** over the list gives the plan as two CSV files, its questions and its queries and actions, for whoever works in a spreadsheet.
- **Find your way.** A **What's next** strip under the board's header shows the steps of a hunt (collect, tag, timeline, report, submit), which are done, and a button for the next one. Words with a dotted underline are BlueMeld's own: hover over one, or tab to it, to see what it means.
- **Capture.** Paste logs or alerts into the composer, attach screenshots and files, and write notes and queries. **Add findings** (**F**) takes what a search or a tool found: say where it came from, paste it, and tick the values to tag and the events to make. The paste is saved as evidence, with its tags and events, in one go. A search that found nothing, or couldn't be run, is worth keeping too: **Log a check** (or **I found nothing** in Add findings) records what was looked for, where, over which time span, and why it couldn't be run, so nobody runs it again; the Summary tab, Management's live view and the coach all read the board's checks. Type `@coach` to ask the coach, if your organization has turned it on.
- **Structure.**
  - Tag an observable: select text and press **I**.
  - Turn timestamped lines into events: press **M** on a card.
  - Record a hypothesis (**H**) and link related boards (**L**).
  - Link two values, such as a domain and the address it resolves to (**Link…** on the value's row, or on the mind map). The link connects the boards that saw them.
  - Keep track of the systems an investigation touches.
  - A card whose text changed shows **edited**, which opens its earlier text beside the new.
- **Report.** Select the events and cards that show one technique and press **Shift+T** (**Report as TTP**). The report fills itself from the selection. Fill or waive its gaps, then submit it to the Intel cell. Any member of the team can submit.
- **Ask for help.** Send a platform question to the Gold team (**G**), or raise an action request (**A**) for containment.
- **See the bigger picture.**
  - The **List**, **Mind map** and **Network map** views.
  - The **Environment** page, for the systems, subnets and services your team knows about.
  - Bulletins from the Intel cell, and the **Actor briefs** it shares with the teams: what it knows of each threat actor, and the techniques to look for.
  - An ATT&CK matrix of your team's reports.
  - COP releases, which you can review and import.

Press **?** on a board for every keyboard shortcut and the glossary.

**Show advanced tools.** New users start with a simpler board. Turn on **Show advanced tools** in your user menu (or the board's **More** menu) for adjacent boards, replay, linking, the mind map and the key hints. Every key works either way.

**Profile picture.** Add a picture of yourself from **Profile picture…** in your user menu. It shows instead of your initials on your cards, in a board's members and wherever else your avatar is, so two people with the same initials are told apart. An admin can remove one that shouldn't be shown.

### Lead — `/app/`

A lead can do everything an investigator can. Leads can also:
- close and reopen boards;
- consolidate two boards into one;
- place a board on legal hold, or lift it;
- tombstone evidence;
- mark an observable as "common" so it stops linking boards;
- delete cards other team members wrote, and forget a card's edit history;
- reopen an accepted or withdrawn TTP report to send an update;
- set a question's priority and its place on the team's plan, and choose who owns it.

### Intel analyst — `/intel/`

You see every workspace's boards and TTP reports. A board belongs to its team. You can comment on it, vet its IOCs, and consolidate duplicate boards, but you don't edit the team's work.
- Claim TTP reports from the **Queue** and review them.
- Set the final attribution, assessment and TLP marking.
- Vet IOCs, and comment to the team.
- **Return** a report with feedback and questions, **Hold** it, or **Forward** it to an external stage.
- Curate threat actors and team proposals, the IOC list, overlaps between teams, the COP, action requests (endorse, return or decline), questions addressed to the Intel cell, bulletins, and the coach's libraries and TTP templates. Pause the coach for everyone.
- Ask several teams, or all of them, one question at once, and read their answers together.
- Open every team's plan under **Plans**, which counts the teams with something waiting for a decision. Write a team's working theory, add hypotheses and questions, and approve or decline what a team member suggests. Say whether a hypothesis is supported or refuted, mark a tactic the team expects to find nothing under, set a question's priority and owner, and answer it. Work on the investigation plans and link the team's investigations to its questions, as the team does. **Coach** reviews a plan, and **Download** gives it as CSV.
- Answer the **Requirements**, the few things Management needs to know about the incident, with how sure you are: for the incident, or for one team. Earlier answers are kept. Suggest a requirement for Management to approve. A question to the teams can be filed under the requirement it helps answer.
- Name a team's connected boards as a campaign on its mind map, and write the campaign's theory. The team sees that the Intel cell did.

### Intel lead — `/intel/`

An Intel lead can do everything an analyst can. Only the lead can:
- run the **version check** (management text, TLP, change note, event descriptions, systems, IOC candidates);
- forward a report into Management, which creates a version;
- recall a version;
- re-attribute a report that Management already has;
- release a board's evidence to Management, one item at a time, and rewrite an event's description for Management;
- approve an urgent action request on Management's word, if the organization allows it (it does by default);
- publish actor briefs and COP releases;
- publish or schedule bulletins, and choose whether a bulletin names its sources.

### Management — `/management/`

You read finished work and decide on it.
- The **Dashboard** opens with **What we need to know**: your requirements, in order, with the Intel cell's current answers and how sure it is. Set them on the **Requirements** page (for example "Is data leaving the network?"), with the decision each informs. Anyone else suggests one, and it waits there for you to approve or decline. You and the Intel cell answer each, for the incident or for one team, and each team reads the answers on its plan.
- Open every team's plan under **Plans**, which counts the teams with something waiting for you: a change to the working theory, or a suggested hypothesis or question. Approve or decline it, or write the plan yourself: the working theory, hypotheses and questions. Say whether a hypothesis is supported or refuted, mark a tactic not expected, set a question's priority and owner, and answer it. You read each question's investigation plan, and the investigations that work it that your view lets you open. **Coach** reviews a plan, and **Download** gives it as CSV.
- The **Dashboard** groups the reports waiting for a decision by threat actor or by team.
- On a report version you can **Accept** it, **Return** it with feedback and questions, or later **Request an update** on an accepted one. You can also bulk-accept by actor.
- Replay a version or a threat actor's activity on the map, and view the common operating picture.
- Open a read-only live view of an investigation behind a version. From there you can comment or suggest tying an observable to a report; the team sees these as cards.
- If the admin sets **What Management sees** to **Everything, live** (an incident commander), you can open every team's investigation live, from the **Investigations** page, whether or not a report relies on it. The default, **Reviewed work only**, suits a white cell judging what the teams reported.
- Approve or deny action requests that the Intel cell endorsed, on your own authority or the customer's (some actions need the customer's). Urgent requests show as soon as they are raised.
- Read and acknowledge actor briefs and bulletins.

**TLP clearance.** Each person has a TLP clearance, set by an admin. Versions, actor briefs, bulletins and COP releases above your clearance never appear. The same clearance limits the briefs, bulletins and COP releases Gold and the teams read; a team still reads its own reports at any marking, and the Intel cell reads everything.

### Gold team — `/gold/`

- **Assistance:** answer the platform questions teams send you, in a thread that lands on their board.
- **Tasks:** carry out approved action requests routed to your executor group, and record whether each one was executed or failed. Isolating a system, or a subnet, marks what it cut off as contained on the map; blocking an address or locking an account marks no system.
- You can read a board only while it has an open or answered question, or an approved task routed to your group. The Gold area has no TTP reports.

**Executor groups.** An admin can give users executor groups (for example `netops`), and each catalog action routes to a group. A user with an executor group but without the Gold role sees only **Tasks**: the approved requests routed to their group, and each task's board while the task is open.

### Admin — `/admin/`

You configure one organization:
- **Organization:** display labels, IOC mode, network model, internal DNS domains, what Management sees, who may approve action requests (the Intel lead on urgent ones, and whoever raised one), coach mode, model policy, PII redaction, replay clustering, restricted HTML exports, retention and legal hold, the boards' what's-next strip, and local sign-in.
- **Pipeline:** the review stages, including external ones.
- **Users:** roles, TLP clearance, executor groups, and CSV import.
- **Workspaces:** one per team, each with a team code.
- **Integrations:** API clients (service accounts) and webhooks.
- The **action catalog**, **custom observable types** and the **ATT&CK** import.
- The **audit log**, the **agent log**, and a full **organization export**.

### Integrations (service accounts)

External systems use API clients with scopes (`reports:read`, `events:read`, `observables:read`, `systems:read`, `reports:review`, `links:write`, `bulletins:draft`, `actions:approve`, `actions:execute`, `investigations:create`, `feed:read`). See [Integrations](#integrations).

## Getting started

### Try the demo

You need Docker with Compose v2 and git. Clone the repository (GitHub's **Code** button gives its URL), then run these from its root folder. The first line picks the newest release; without it you get `dev`, which has the work since ([CHANGELOG.md](CHANGELOG.md) lists the releases):

```bash
git checkout v0.4.0
cp .env.example .env
# In .env: set POSTGRES_PASSWORD, and set BLUEMELD_DEMO_MODE=true
docker compose pull
docker compose up -d
```

`pull` downloads the release's image from GitHub's registry; `docker compose up -d --build` builds it from the folder instead.

Open <http://localhost:8000> and sign in with any demo account. The password for all of them is `bluemeld`. In demo mode the sign-in page lists the demo accounts, and a click fills one in.

| Account | Role |
|---|---|
| `lee@demo.test` | Lead, Blue team 1 |
| `alice@demo.test` | Investigator, Blue team 1 |
| `bob@demo.test` | Lead, Blue team 2 |
| `ivy@demo.test` / `ian@demo.test` | Fusion cell analyst / lead |
| `mara@demo.test` / `casey@demo.test` | Management, TLP clearance AMBER / RED |
| `gus@demo.test` / `nora@demo.test` | Gold cell (executor groups `gold` / `netops`) |
| `admin@demo.test` | Administrator |

The demo organization uses the exercise labels, the training coach, model policy **off**, separate enclaves, and IOC mode `fusion_confirms`. It contains:
- **Blue team 1, #1:** the INVOICE SPIDER intrusion. It has excerpts, events, two checks that found nothing (or couldn't be run), a note edited once, two containments, and six TTP reports:
  - the phishing, PowerShell, web C2 and SMB lateral-movement reports are accepted;
  - the archive report is with Management;
  - the exfiltration report is in Fusion review.
- **#2:** a scheduled-task TTP draft with a gap, an urgent action request, and a question for Gold.
- **#3:** a password-spraying report under a team-proposed actor.
- **#4:** a TLP:RED Kerberoasting report with Management, and a lockout request the Fusion cell endorsed. Only Casey can see the report.
- **#5:** shares WKS-HR-02 and h.ali with #2, so the two boards are adjacent.
- **Mind map:** one named campaign with a drafted theory, and four questions, one of them answered.
- **Blue team 2:** one board.
- **Environment:** 15 inventory systems, including ESX-01 hosting WEB-01 and WEB-02, plus systems discovered from events.
- **Actors:** the SPIDER brief v1 is published.
- **Advisories:** one, delivered to both blue teams.
- **COP:** COP v0 is released to both blue teams and imported.
- **Requirements:** four that Mara set, two of them answered by Ian.

Everyone but Alice has **Show advanced tools** on. Sign in as Alice to see the simpler board a new user starts with.

To start over, remove the stack and its volumes with `docker compose down -v`. This deletes all data.

### Set up your organization

**For an incident response engagement,** follow the operator's guide, [docs/user-guide.md](docs/user-guide.md), instead. It runs one deployment per incident: stand it up from your firm's kit, close the incident out, hand the customer their data, and destroy every copy you hold, with the commands for each step.

For a standing deployment, such as an in-house team's or an exercise:

1. **Deploy.** Check out the newest release (`git checkout v0.4.0`), copy `.env.example` to `.env`, change every secret, then run `docker compose pull` and `docker compose up -d`: they start the release's published image (`up -d --build` builds it from the folder instead). Put TLS in front of port 8000 (Caddy, nginx, or a load balancer) and set `BLUEMELD_COOKIE_SECURE=true`. Sign-in is throttled per address, so set `FORWARDED_ALLOW_IPS` to the proxy's address, and uvicorn takes each person's address from the proxy.
   - **Start with no data.** Leave `BLUEMELD_DEMO_MODE=false`, as `.env.example` has it. The server then starts with no organization, and its sign-in page offers the setup of step 2.
   - **If you tried the demo from this folder,** its data is still in Docker's volumes, and `up` keeps it. Remove the demo first with `docker compose down -v`, which deletes all of that stack's data.
   - **To run it beside another BlueMeld on the same machine,** give it its own project name, settings file and port, so it gets its own containers and volumes. Put its settings in a second file, say `acme.env`, with `BLUEMELD_PORT=8001` and `BLUEMELD_BASE_URL=http://localhost:8001`, then run:
     ```bash
     docker compose -p acme --env-file acme.env up -d
     ```
     Add `-p acme --env-file acme.env` to every `docker compose` command for that stack, step 2's included.
   - **To upgrade later,** read the new release's notes in [CHANGELOG.md](CHANGELOG.md), take a backup ([Backups](#backups)), fetch the new release (`git fetch --tags`), check out its tag, and run `docker compose pull` and `docker compose up -d` again. BlueMeld brings the database up to date when it starts.
2. **Set up BlueMeld in the browser,** within 15 minutes of starting it. Open the server's address (<http://localhost:8000>, or your `BLUEMELD_BASE_URL`): instead of the sign-in form, it shows **Set up BlueMeld**. Name the organization and say what it is for, real incidents or an exercise (the exercise labels and the training coach). Then make yourself its first administrator, with your name, your email and a password of at least 12 characters that isn't a common one. **Create organization** signs you in and leads on to Admin.
   - **Whoever opens the address first sets BlueMeld up,** so do it as soon as the server starts. Open it over HTTPS, or from the server itself (`http://localhost:8000`, or an SSH tunnel to it): the page warns when your password would cross the network unencrypted. The app's log says until when the setup is open (`docker compose logs app`).
   - **After 15 minutes the setup closes** until BlueMeld restarts: `docker compose restart app` opens it for another 15.
   - **Or create the organization from the command line,** which needs no window:
     ```bash
     IFS= read -rsp 'Admin password: ' ADMIN_PASSWORD; echo
     printf '%s\n' "$ADMIN_PASSWORD" | docker compose exec -T app bluemeld create-org --name "Acme" --slug acme \
         --admin-email admin@acme.test --admin-password -
     unset ADMIN_PASSWORD
     ```
     Run the first line on its own: it reads the password without showing it, so it never reaches your shell history. Add `--exercise` for the exercise labels and the training coach. For an incident deployment, `create-org` also loads the firm's kit, teams and people in one go ([docs/user-guide.md](docs/user-guide.md)).
3. **Work through the Admin area,** where the setup leaves you signed in (after `create-org`, sign in as the admin):
   - **Organization.**
     - Set the IOC mode and the network model before teams start; changing the network model later changes what existing COP links mean.
     - Choose **What Management sees**: **Reviewed work only** (the default, for a white cell) or **Everything, live** (for an incident commander). Below it, decide whether the Intel lead may approve urgent action requests on Management's word (on by default) and whether people may decide on their own requests (off by default).
     - Name your **Internal DNS domains** (for example `corp.acme.test`), so BlueMeld reads `fs-01.corp.acme.test` as your machine FS-01, not as a public domain.
     - **Investigation boards** shows the what's-next strip on every board, to guide new hunters. Turn it off if your teams don't need it.
     - Set the model policy. It is **Off** by default. **Cloud** needs `ANTHROPIC_API_KEY` in `.env`. **Local only** needs `BLUEMELD_LOCAL_MODEL_BASE_URL`, which points at an OpenAI-compatible endpoint.
     - Set retention and legal hold.
     - **Local accounts** can be turned off only when OIDC is configured; otherwise nobody could sign in.
   - **Pipeline.** The Intel cell always reviews first. Keep Management as the last stage, or add external stages.
   - **Workspaces.** Create one per team. Each needs a team code (2–10 letters and digits, unique). The code prefixes report keys, and it is fixed once the team files its first report.
   - **Users.** Add users or import them from CSV. Give each user their roles, a TLP clearance (it matters most for Management), and executor groups for the people who carry out approved actions (Gold, or anyone else, such as network staff). New users start with the simpler board; each person can turn on **Show advanced tools** in their user menu.
   - **Action catalog.** Review the starter actions and the executor group each one routes to.
   - **ATT&CK** (optional). BlueMeld ships about 150 Enterprise techniques. Import the full MITRE STIX bundle here, or with `bluemeld import-attack <file>`. The technique catalog is shared by every organization on the server.
4. **Intel cell:** build the COP and release it to the teams. Teams then review and import it from the banner at the top of their workspace.

### Develop locally

See [DEV.md](DEV.md). It covers SQLite and a local object store, hot reload, tests, migrations and the quirks of the codebase. The coding standards are in [docs/style/](docs/style/README.md), and `python scripts/check.py` runs every check and test the way CI does.

## Requirements

**To run BlueMeld**
- Docker Engine and Docker Compose v2. The image builds the front end with Node 22 and runs the API on Python 3.13.
- PostgreSQL 16 with the `pg_trgm` extension. The Compose file includes it, and the first migration creates the extension.
- Storage for evidence. Either a local volume (the default) or an S3-compatible store (MinIO, Ceph RGW, AWS S3). For immutable evidence, create the bucket with object lock enabled. The Compose file does not include an object store.
- A TLS-terminating reverse proxy in production.
- A current desktop browser. Layouts adapt down to about 720 px wide.

**Optional**
- An Anthropic API key for the cloud models. By default, Claude Haiku 5.5 runs the training and guided coach. Claude Sonnet 5.5 runs the operational coach and the plain-language rewrites, and Claude Sonnet 5 the map agent (reading network diagrams) and campaign drafts. An admin can choose another model for each, and limit how many coach answers each person gets from a model per hour and per day. Each route falls back to the local model when one is configured.
- An OpenAI-compatible local model endpoint, for **Local only** model policy.
- An OIDC identity provider for single sign-on. SAML is not supported yet.
- Webhook receivers, such as Slack, Microsoft Teams, a SOAR platform or a scoring service.

**Sizing.** The target is one VM with 8 vCPU, 32 GB RAM and 400 GB of disk for a 200-investigator exercise. A load test runs fifty people at once, each with live updates, against 2,000 systems and 60 boards of 80 cards: reads come back in under a second and live updates in under half a second (95th percentile), and the app uses about 200 MB (see DEV.md, "Load test"). The 200-investigator target has not been tested. BlueMeld runs as a single API process (see [Status and roadmap](#status-and-roadmap)), so one CPU core sets its pace, not the VM's eight. Real incidents usually have fewer users and more evidence, so size the storage first.

**The background worker** runs coach answers, diagram reading, campaign drafts, webhooks, scheduled bulletins and retention. It runs inside the API process, which is the supported setup. `bluemeld worker` can run it on its own, with `BLUEMELD_RUN_WORKER=false` on the API, but then its changes don't push live updates: people see them when their page next refetches (on a visit, when the window regains focus, or with another live update).

**Main software components**

| Layer | Components |
|---|---|
| Back end | FastAPI, Uvicorn, SQLAlchemy 2, Alembic, Pydantic 2, Argon2 (passwords), PyJWT (OIDC and API tokens), httpx, the Anthropic SDK, fpdf2 (PDF), python-docx (DOCX); psycopg 3 for PostgreSQL and boto3 for S3 |
| Front end | React 19, React Router 7, TanStack Query and Virtual, D3 (force, zoom, drag), lucide-react icons, built with Vite 7 and TypeScript 5.9 |
| Data | PostgreSQL 16 (production) or SQLite (development); a local file store or S3-compatible object storage |

## Configuration

BlueMeld reads its settings from environment variables. With Docker Compose, put the variables below in `.env`. Compose passes the container only the variables named in `docker-compose.yml`. It names every setting in `.env.example`, which covers the rest of [DEV.md](DEV.md#configuration)'s settings (such as `BLUEMELD_SESSION_HOURS`, `BLUEMELD_MAX_UPLOAD_MB` and `FORWARDED_ALLOW_IPS`), so any of them can go in `.env` too. `BLUEMELD_DATABASE_URL` and `BLUEMELD_STORAGE_DIR` are set by `docker-compose.yml` itself, and `BLUEMELD_FRONTEND_DIST` can't be set from `.env`.

| Variable | Default | What it does |
|---|---|---|
| `POSTGRES_PASSWORD` | `change-me` | Password for the bundled PostgreSQL. |
| `BLUEMELD_PORT` | `8000` | Host port for the app. |
| `BLUEMELD_BASE_URL` | `http://localhost:8000` | The public URL. Used for the OIDC redirect, the link in Slack and Teams messages, and the setup's address in the app's log while the server has no organization. |
| `BLUEMELD_COOKIE_SECURE` | `false` | Set to `true` behind TLS. |
| `BLUEMELD_DEMO_MODE` | `false` | `true` creates the demo organization at start, and the sign-in page lists its accounts. |
| `BLUEMELD_STORAGE_BACKEND` | `local` | `local` (a volume) or `s3`. |
| `BLUEMELD_S3_ENDPOINT`, `BLUEMELD_S3_BUCKET`, `BLUEMELD_S3_ACCESS_KEY`, `BLUEMELD_S3_SECRET_KEY` | bucket `bluemeld-evidence` | The S3-compatible store for evidence. |
| `BLUEMELD_OBJECT_LOCK_DAYS` | `0` | Object-lock retention in days (0 = none). Tombstoned evidence stays in storage until the lock ends, but BlueMeld never serves it again. |
| `ANTHROPIC_API_KEY` | empty | Enables cloud models when the organization's policy allows them. |
| `BLUEMELD_LOCAL_MODEL_BASE_URL` | empty | An OpenAI-compatible endpoint for local models. |
| `BLUEMELD_OIDC_ISSUER`, `BLUEMELD_OIDC_CLIENT_ID`, `BLUEMELD_OIDC_CLIENT_SECRET`, `BLUEMELD_OIDC_ORG_SLUG` | empty | OIDC single sign-on. SSO is configured only here, not in the Admin area. |

## Backups

A backup is two files: the database, then the evidence. Run these in the folder with `docker-compose.yml` while BlueMeld runs, and copy both files off the machine:

```bash
docker compose exec -T db pg_dump -U bluemeld -Fc bluemeld > bluemeld.dump
docker compose exec -T app tar -C /data -cf - objects > objects.tar
```

- **Take the dump first.** Evidence files are written once and removed only when evidence is tombstoned or retention removes a board. So the archive taken after the dump holds every file the dump refers to. The exception is a file removed between the two commands; that evidence then downloads as missing (410).
- **With S3 storage,** the evidence is in the bucket, not in the `objects` volume. Back the bucket up with the store's own tools (versioning, which object lock turns on, and replication), and take the dump as above.

**Restore** onto a stack with no data: a new machine with the same `.env`, or the same one after `docker compose down -v` (which deletes everything). Start only the database, restore both files, then start BlueMeld:

```bash
docker compose up -d --wait db
docker compose exec -T db pg_restore -U bluemeld -d bluemeld --single-transaction < bluemeld.dump
docker compose run --rm --no-deps -T app tar -C /data -xf - < objects.tar
docker compose up -d --wait
```

- **Upgrades.** A backup from an older version restores into a newer one: BlueMeld brings the database up to date when it starts.
- **Sessions.** The restore brings back the sign-ins the dump holds. People signed in before the backup are signed in again, until their session ends; sessions opened after it are gone. To sign everyone out, run `docker compose exec -T db psql -U bluemeld -d bluemeld -c "DELETE FROM auth_sessions"`.

The deployment drill (`backend/scripts/deploy_drill.py`) runs these exact commands on every release; [DEV.md](DEV.md#backup-and-restore) has the details.

## Integrations

- **API.** The OpenAPI reference is at `/v1/docs`. Create a service account under *Admin → Integrations*, then exchange its credentials for a bearer token:
  ```bash
  curl -s -X POST localhost:8000/v1/oauth/token \
       -d grant_type=client_credentials -d client_id=cli_… -d client_secret=…
  ```
- **Webhooks.** Admins subscribe a URL to any of these events:
  - `investigation.created`, `.closed`, `.reopened` and `.merged`;
  - `ttp_report.created`, `.submitted`, `.returned`, `.stage_changed`, `.withdrawn` and `.reattributed`;
  - `version.created`, `.accepted`, `.returned` and `.recalled`;
  - `bulletin.published`, `actor_brief.published` and `cop.released`;
  - `action_request.raised`, `.endorsed`, `.approved`, `.executed` (also when it failed; its `success` says which), `.returned`, `.declined` and `.denied`;
  - `assistance_request.opened`.

  A hook can be limited to urgent action requests, for paging. Each delivery carries these headers:
  - `X-BlueMeld-Event` and `X-BlueMeld-Delivery`
  - `X-BlueMeld-Timestamp`
  - `X-BlueMeld-Signature: sha256=HMAC(secret, timestamp + "." + body)`
- **Pull feed.** `GET /v1/events` returns the same events, for clients that can't receive webhooks.
- **External stages.** A service such as an exercise scoring app can register as a pipeline stage, receive reports, and return or forward them through the API.
- **Import.** Generic JSON intake, IOC lists, STIX and MISP, and CSV asset lists for the environment.
- **Export.**
  - Formats: PDF, DOCX, JSON, STIX 2.1, MISP (with galaxies), a standalone HTML replay, and a PDF storyboard.
  - TLP controls apply. AMBER+STRICT and RED versions export as standalone HTML only if an admin allows it.
  - Admins can also export the whole organization.

## Status and roadmap

**Built.** The core of BlueMeld:
- the board and the review pipeline;
- action requests and the Gold portal;
- the mind map, network map and play mode;
- the coach and bulletins;
- the integration surface.

A focus on incident response is in too: Management's live view of every board (a setting), urgent action requests seen at once with recorded authority and no self-approval, an Intel cell that asks every team and writes campaigns, requirements, checks, card edit history, and retention that removes a board's coach transcripts with it. So is one deployment per incident: a firm's kit exported and imported from the command line or the Admin area, `create-org` that loads the kit, teams and people in one go, archiving the incident read-only, the close-out package, the customer's handover without credentials, sanitizing with a record of what was destroyed, and the operator's guide ([docs/user-guide.md](docs/user-guide.md)), whose commands an incident drill runs end to end.

**The plan (0.2.0 and 0.3.0).** Each team's plan: its working theory, which team members suggest changes to and Management or the Intel cell approves; what it knows, as facts and assumptions; the incident's requirements, with why each matters, suggestions waiting for Management's approval, and an answer for each team as well as the incident's; its hypotheses by ATT&CK tactic, and the questions that test them, in order of priority, with owners and answers; an investigation plan for each question (technical questions, sources, the queries or actions, and what came of each); the investigations that work each question, and the cards their results cite; a coach panel that reviews the plan on request; and the plan downloaded as CSV. Management and the Intel cell open every team's plan.

Of the hardening work, these are done: PII redaction, retention with legal hold, TLP export controls, TLP filtering of live updates, database migrations, a deployment drill (restarts, and a backup restored onto a fresh stack; see [Backups](#backups)), and a load test with fifty people at once.

**Not done yet (hardening)**
- SAML single sign-on.
- A Helm chart and multi-node deployment.
- Running several API processes. Live updates, presence and some caches live in one process's memory. With several processes, a browser misses the updates published by the others. Fixing this needs PostgreSQL `LISTEN/NOTIFY` or similar.
- A load test at 250 users (fifty are tested).

**Engineering backlog.** Code-quality work that users don't see. It is not needed for a release, and is picked up when the code around it changes:
- **Inline styles to CSS.** About 530 `style={…}` values in about 250 frontend files hold fixed visual values that belong in CSS classes and tokens (docs/style/typescript.md §6). Converting them safely needs a screenshot baseline of every page, followed by a lint rule that keeps new ones out.
- **Spacing tokens.** About 880 margin, padding and gap declarations are written in `px`, and `:root` has no spacing scale, so Management's larger `--scale` enlarges the type but not the space around it (docs/style/css.md §2). The conversion needs the same screenshot baseline as the inline styles.
- **Domain errors.** Services raise FastAPI's `HTTPException` (about 280 places in 56 modules, routes aside). The standard is domain exceptions, mapped to status codes in one handler, so services don't depend on the web layer (docs/style/python.md §7).
- **Precise types for JSON shapes.** About 410 `dict[str, Any]` annotations remain. Many are untyped JSON by nature (snapshots, settings), but some could become `TypedDict`s.
- **Every frontend write through `useMutation`.** About 200 writes call the API directly. The standard asks new code to use `useMutation`, which also tracks pending and error states (docs/style/typescript.md §5). Double submits are already guarded where they matter.
- **Mutation testing** (mutmut for the backend, Stryker for the frontend), to measure how many seeded bugs the tests catch, starting with scoping, the pipeline and the gate.

**Planned next**
- **Subnets as TTP report targets.** A report can name a subnet ("the DMZ, 10.4.0.0/24, was scanned") instead of each system in it: the replay highlights the whole subnet, Management reads the subnet's name, and the STIX export carries the range. Today a system field takes systems only; picking a subnet adds the systems it holds at that moment.
- **Readable descriptions for events from pasted JSON.** An event that Add findings or Make events reads from a JSON record (Kibana, Splunk JSON, NDJSON) takes the whole record as its description today, so the Events tab, the replay and Management's view show raw `{"@timestamp": …}` text. It should read as a sentence built from the record's fields, for example "DNS TXT query for sync.example from WKS-CORP-14 (svchost-helper.exe)", with the record itself kept on the evidence.
- **Management's incident replay.** One Management page to step through everything reported in an incident: every accepted report, in order, on the network map, filtered by **Actor** (all, or one), **Team** (all, or one) and **From / To**. Today Management replays one report version or one threat actor's accepted reports (one tab per team in separate enclaves). This extends the actor replay to all actors and adds the filters. In separate enclaves there is no single map, so "all teams" shows one tab per team, or the Intel cell's common operating picture once one is built.
- **After-action review.** A transaction journal of every change, a playthrough timeline with time travel, and PDF/HTML exports, for exercise controllers. It is deferred and not started.

**Ideas for later.** These are not scheduled:
- Alert-source adapters: Splunk notables, Elastic and Security Onion alerts, CrowdStrike detections.
- Dropping SIEM search results onto a board as cards and event suggestions.
- Two-way MISP sync.
- A separate Fusion Intelligence app for cross-workspace analytics over the API.
- SOAR and EDR hooks to execute approved action requests.
- OCR on screenshots, and pcap or log summarization into event suggestions.
- Shared cursors and voice notes on the board.
- Signed acceptance of versions.
- Mobile capture.
- A provider layer for MSSPs running one Intel cell across client organizations.
- A shift-handoff summary: what changed on the team's boards since the last shift, for the people taking over.
- Teams asking other teams questions. It would be an organization setting, off by default, because a question tells one team about another.
- ATT&CK threat groups as reference actors: the techniques a team's reports have in common with a known group, labelled as a lead to follow, not an attribution.
- Moving a board to another team, for splitting an incident between teams once it is under way.
- A communication pack for the whole incident: every accepted version, and one replay of them all.
- Verifying a change after it is marked executed, for example that a blocked address really is blocked.
- Sign-in with TOTP, and account expiry dates, for short-lived accounts on a per-incident deployment without single sign-on.
- Citing checks in a TTP report, so a report can show what was searched and not found.
- A self-review rule for an Intel analyst who is also on the team that filed a report.
- Search across what people have written: the text of cards and evidence, and questions and their answers. Search covers board titles and summaries, observable values, techniques and systems today, so a note on a long board is found only by reading the board. Results would keep to what the reader may see.

**Borrowed from MISP and TheHive.** Features those platforms have that would help here. Not scheduled:
- **Observable enrichment** (TheHive's Cortex analyzers). One click on an IP, domain, URL or hash looks it up (WHOIS, passive DNS, GeoIP, VirusTotal, Shodan, or an internal CMDB) and keeps the answer as evidence on the board. Lookups are pluggable, each organization holds its own API keys, and a value's TLP decides whether it may be sent to an outside service.
- **Warninglists** (MISP). Curated known-benign lists, such as top domains, cloud and CDN ranges, RFC 1918, and public DNS resolvers, flag a value as a likely false positive when it is tagged. It is then kept out of IOC candidates and overlap cards, as values marked common are today, without each team marking them by hand.
- **Playbooks and task checklists** (TheHive's case templates). A board type such as phishing, ransomware or C2 beacon brings a checklist of investigation steps, ticked off on the board. This extends the question bank and the coach, and suits training teams.
- **IOC sightings and expiry** (MISP's sightings and decaying models). Each IOC records where it was seen again and when it was judged a false positive, with a last-seen date and an expiry, so blocklists and Gold's block actions don't keep stale indicators for ever. Today an IOC decision is permanent.
- **Operational metrics** (TheHive's dashboards). The time from a board's first event to its report, to acceptance and to containment, by board and by team, with workloads and trends. These feed Management's dashboard and exercise scoring.
- **Detection-content exports** (MISP's rule exports). Accepted IOCs as Suricata or Snort rules, Sigma rules, or plain blocklists for firewalls and DNS, alongside the STIX and MISP exports. These pair with Gold's block-IP and block-DNS actions.
- **An alert triage queue** (TheHive's alerts). Incoming alerts wait in a queue, grouped by likeness. Each is merged into an existing board, opened as a new one, or dismissed with a reason. It builds on intake's draft boards and deconfliction, and on the alert-source adapters above.
- **Custom fields on boards** (TheHive's custom fields). An admin defines the organization's own board fields (text, number, date, flag, or a choice from a list, optionally required), such as an external ticket number, the affected business unit, or an exercise inject ID. Boards can be filtered by them, and they appear in exports and webhooks. A built-in severity, and showing the external reference intake already stores, could come first.

**Known issues.** Open defects are listed in [docs/known-defects.md](docs/known-defects.md). Behaviour that works as coded but may need a product decision is in [SPEC.md, Appendix A.3](SPEC.md#a3-behaviour-that-needs-a-product-decision).

## Documentation

| Document | For | What it covers |
|---|---|---|
| [README.md](README.md) | Everyone | This overview. |
| [docs/user-guide.md](docs/user-guide.md) | IR firms' operators | One deployment per incident, start to finish: standing it up from the firm's kit, closing out, the customer's handover, and sanitizing, with the checklist to sign. |
| [SPEC.md](SPEC.md) | Product, QA, trainers, developers | The detailed product specification, as built: the rules, every screen, every interaction and keyboard shortcut, and known defects. |
| [DEV.md](DEV.md) | Developers | Architecture, local setup, configuration, tests, migrations, conventions, and the quirks to know. |
| [CHANGELOG.md](CHANGELOG.md) | Everyone | What each release added and fixed, and what upgrading to it does. |
| [SECURITY.md](SECURITY.md) | Everyone | How to report a vulnerability privately, and the essentials of a secure deployment. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contributors | How to report a bug or propose a change, the checks a pull request passes, and the Contributor Agreement. |
| [docs/style/](docs/style/README.md) | Developers, reviewers | The engineering standards: Python, TypeScript and CSS style, design principles, size and complexity limits, and how we test. `python scripts/check.py` checks them. |
| [ux-testing/](ux-testing/README.md) | Trainers, product, UX research | Three human-run hunt stories (APT via phishing, ransomware, a watering-hole worm), each with its fictional organization, setup files, pasteable artifacts and a script for every role, plus how to measure where BlueMeld is slow or confusing and a coverage matrix. Also usable as demo scripts. |
| [docs/known-defects.md](docs/known-defects.md) | Developers, QA | Known defects that aren't fixed yet, with their severity, where each lives, and the test that pins it. |

## License

BlueMeld is source-available, not open source. [LICENSE.md](LICENSE.md) holds the terms: the PolyForm Shield License 1.0.0, with an additional permission from Zeitwerks. In short:

- **You may** use BlueMeld for free, change it and share it, including in your own paid work. An incident response firm, for example, may run it for a client's incident throughout a paid engagement.
- **You may not**, without a commercial license from Zeitwerks, sell BlueMeld or a modified version of it, offer it to others as a hosted service (software as a service), or provide any other product that competes with it.

For a commercial license, email bluemeld@zeitwerks.com. Contributions are welcome under the terms in [CONTRIBUTING.md](CONTRIBUTING.md). [NOTICE.md](NOTICE.md) lists the third-party material BlueMeld includes, such as MITRE ATT&CK.
