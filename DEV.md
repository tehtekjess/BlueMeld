# BlueMeld developer guide

This guide is for people changing BlueMeld's code. It covers how the app is put together, how to run, test, build, migrate and deploy it, the conventions to follow, and the quirks that will bite you.

- **Product overview:** [README.md](README.md).
- **Exact behaviour:** [SPEC.md](SPEC.md) gives every rule, screen and interaction as built, plus the known defects. If you change behaviour, update SPEC.md in the same change. Each SPEC section ends with a `<!-- src: … -->` comment naming the files that implement it.

Paths are relative to the repository root unless they start with a module name (`core/…`), which means `backend/bluemeld/core/…`, or a bundle name (`intel/…`), which means `frontend/src/intel/…`. Facts here were checked against the code on 2026-10-01.

**Contents**
- [Read this first](#read-this-first)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Running locally](#running-locally)
- [Configuration](#configuration)
- [Command line](#command-line)
- [Building](#building)
- [Database and migrations](#database-and-migrations)
- [Checks and the local pipeline](#checks-and-the-local-pipeline)
- [Testing](#testing)
- [Adding a feature](#adding-a-feature)
- [Frontend conventions](#frontend-conventions)
- [Backend conventions](#backend-conventions)
- [Deployment](#deployment)
- [Quirks and gotchas](#quirks-and-gotchas)

## Read this first

The traps most likely to cost you an afternoon:

1. **Read the standards, and run the pipeline before you share a change.**
   - **The standards:** the coding standards are in [docs/style/](docs/style/README.md).
   - **The pipeline:** `python scripts/check.py quick` runs formatting, lint, types and unit tests in a few minutes; `python scripts/check.py` runs everything CI runs (see [Checks and the local pipeline](#checks-and-the-local-pipeline)).
   - **The code meets them.** `python scripts/check.py` passes on `dev`, so a failure is yours to fix before you share the change.
   - **Format only with the repository's settings:** black and Prettier at 120 columns (`python scripts/check.py --fix static`). Another width rewrites whole files.
   - **Known defects** are listed in [docs/known-defects.md](docs/known-defects.md), each with a `TODO(KD-n)` at the cause and a test that will flip when it is fixed.
2. **Run every backend command from `backend/`.** The editable install only imports from there (see [Quirks](#quirks-and-gotchas)). This applies to `uvicorn`, `alembic`, `pytest` and the `bluemeld` CLI.
3. **Line endings are LF.** `.gitattributes` makes every text file LF (only `.bat`, `.cmd` and `.ps1` are CRLF). If git warns that "CRLF will be replaced by LF", your editor or a script wrote CRLF: set it to LF. On Windows, Python's `write_text` writes CRLF unless you pass `newline="\n"`. The two taxonomy JSON files must stay byte-identical between backend and frontend, and a test checks this.
4. **Develop on <http://localhost:5173>, not :8000.** Port 8000 serves whatever was last built into `frontend/dist`, not your working code.
5. **Importing `bluemeld.main` migrates and seeds the configured database.** Tests use `create_app(database_url=…)` instead.
6. **BlueMeld is single-process.** Live updates (SSE), presence and several caches live in process memory. Don't run several uvicorn workers or replicas.
7. **Some code exists twice and must change together.** See the [mirrored code list](#mirrored-code).
8. **The tenancy test matches path parameters by name.** A new route whose parameter name it doesn't know fails the walk until you add a test ID for it. See [Adding a feature](#adding-a-feature).
9. **HTML replay exports return 503 until the replay player is built** (`npm run build` or `npm run build:replay` in `frontend/`).

## Architecture

**One process, one database.** A FastAPI modular monolith (`backend/bluemeld/`) serves three things:
- the JSON API under `/v1`;
- the built React front end (a login page plus five audience bundles) from `frontend/dist`;
- an embedded background worker thread.

The Docker image runs exactly one uvicorn process.

**Storage**
- **Database.** PostgreSQL 16 in production, with `pg_trgm` for deconfliction similarity. SQLite is used for development and for every pytest test. Dialect-specific code lives in `db.py` and `boards/deconfliction.py`.
- **Evidence and uploads.** A local directory (`LocalStorage`) or any S3-compatible store (`S3Storage`), both in `storage.py`. Objects are written once, made read-only, and SHA-256-verified on every read.

**Schema.** The schema comes from Alembic migrations in `migrations/versions/` (`0001_baseline` … `0031_plan_coach_runs`). They are applied automatically whenever the app is created (`app.py` → `schema.migrate()`). `0009_utc_times_in_z` is a data migration: JSON that earlier releases stored with "+00:00" times (outbox payloads, snapshots, histories) is rewritten to end in "Z"; a new JSON column that can hold `serialize.iso` times belongs in its `TIME_COLUMNS` list only if old rows could hold the old form. `0010_board_legal_hold` adds who placed a board's legal hold and when (the flag itself is in the baseline). `0011_guided_ux` adds `organizations.next_steps_strip` (true) and `users.show_advanced_tools` (false for a new user, set true for every existing one), in place: literal defaults ("1", "0") and ALTER TABLE DROP COLUMN, so SQLite copies neither table. `0012_subnet_band` replaces the `is_blue` flag of `env_subnets` and `cop_subnets` with a `band` (red, grey or blue; a flagged subnet becomes blue, any other grey; the downgrade sets the flag true for blue only), in place the same way. `0013_band_positions` adds `system_positions.band` and makes a placed `x` a share of that band's column instead of the whole world (which now grows): it converts every row from the old 1600×1000 world with the band of its system (red 0–496, grey 496–1040, blue 1040–1600, hard-coded in the migration), bringing a position outside its column inside it; the downgrade converts back with the row's band; in place the same way, the rows converted in Python on both databases. `0014_action_authority` adds an approval's authority (`action_requests.authority`, JSON), `action_types.needs_customer_approval` and the organization switches `intel_lead_approves_urgent` (true) and `allow_self_approval` (false), in place. `0015_intel_production` adds `questions.batch_id` (the questions the Intel cell asks several teams at once), who named a campaign and wrote its theory (`campaigns.created_cell`, `theory_by`, `theory_cell`) and `actor_brief_versions.shared_with_teams` (false), in place. `0016_requirements` adds the `requirements` and `requirement_answers` tables and `questions.requirement_id`. `0017_card_revisions` adds the `card_revisions` table (a card's earlier texts, one per editing session; tied to its board by a cascading foreign key, so the retention sweep and the organization export reach it, and to its card by a plain column, so a deleted card keeps its history) and `cards.revision_due`, `cards.revision_count` and `cards.posting_lock`, in place the same way. `0018_org_archived` adds `organizations.archived_at` and `archived_by` (an incident archived read-only, SPEC 2.20) and `jobs.org_id` (the organization a job works for, so the worker leaves an archived one's jobs queued), all nullable with no default, so in place the same way. Each job still to run gets its organization from its payload (a coach run's board, a map agent's organization, a campaign draft's campaign); one whose board or campaign is gone keeps none and runs as before. `0019_user_pictures` adds the `user_pictures` table (at most one profile picture per person, SPEC 4.26), empty. `0020_coach_allowance` adds `agent_messages.assisted` (whether a coach run may ask a model, counted against the person's hourly and daily allowance; every existing row starts false, so old runs count toward no one's) and its index, in place with the literal "0". `0021_coach_reasons` adds `agent_messages.reasons` (why the offline coach asked each question) and gives each organization's question bank the gap and step questions of the kinds it lacks, from its own copy of the wording; a kind the bank already has keeps its questions, and a bank the Intel cell emptied stays empty. `0022_coach_source` adds `users.coach_source` (a person's choice of model or question bank), nullable with no default.

**Batch migrations on SQLite run with foreign keys off; never rely on cascades during a migration.** A batch operation on SQLite copies the table (create a copy, copy the rows, drop the old table, rename), whenever a column is dropped or altered, or a new column's default is an expression such as `sa.true()`. Dropping a table with foreign keys on deletes, through ON DELETE CASCADE, every row that refers to it: before this was fixed, upgrading through `0007_retired_stages` emptied `reviews`, and `0010`'s downgrade took the boards' cards, events and evidence. So every migration runs on `schema.migration_connection`: on SQLite it turns foreign keys off before the transaction begins (SQLite ignores the pragma inside one) and reads the pragma back, runs `PRAGMA foreign_key_check` before committing (a broken reference raises `MigrationError` and rolls the migration back), and turns them on again. `migrations/env.py` refuses a SQLite connection that has them on. A migration that removes rows deletes them itself; it never counts on a cascade. The upgrade check (`BLUEMELD_TEST_DEMO_FROM`) counts every table's rows before migrating an older release's database and stops the run if any table lost rows, except the tables `tests/upgrade.py` lists in `ROWS_A_MIGRATION_REMOVES` with a reason.

**Auth.** Every route resolves a `Principal` (`core/principal.py`), and `core/scoping.py` decides which rows it may see. Anything the caller may not see returns 404. There are three ways to sign in:
- **Local accounts:** argon2 password hashes, a `bluemeld_session` cookie (HttpOnly, SameSite=Lax), and a per-session CSRF token sent as `X-CSRF-Token` on every unsafe request. A new password needs 12 characters and must not be on `core/common_passwords.txt` (`security.password_problem`); failed sign-ins are throttled in process memory (`core/throttle.py`, SPEC 6.3).
- **OIDC:** authorization code with PKCE. Users are never auto-provisioned. They are matched by IdP subject, or else by email.
- **OAuth2 client credentials** for service accounts: a 1-hour bearer token with scopes, and no CSRF.

**Live updates**
- **Publishing.** `realtime.py` holds an in-process pub/sub bus. Handlers call `publish(db, topic, type, **data)`. The message is queued on the SQLAlchemy session and broadcast only after the commit; a rollback drops it.
- **Delivery.** Each browser holds one `EventSource` on `GET /v1/stream?topics=…`, which all its tabs share (`frontend/src/shared/liveHub.ts`). The topics are `inv:<id>`, `ws:<id>`, `intel`, `mgmt` and `gold`.
- **Client reaction.** Each message invalidates react-query keys. While the stream is down, clients poll every 20 s.
- **TLP filtering.** A message that carries `tlp=` reaches only subscribers cleared for that level.

**Integration events** use a transactional outbox:
1. `integrations/outbox.py:emit()` writes an `outbox` row in the same transaction as the change.
2. The worker fans each row out to `webhook_deliveries` and POSTs them, HMAC-signed, with retries and backoff (`integrations/webhooks.py`; chat subscribers get one sentence from `integrations/chat.py`), only to public addresses (`integrations/egress.py`). An admin's test event is a delivery to one webhook with no outbox row (`webhooks.TEST_OUTBOX_ID`), so it never reaches the feed.
3. Integrators can also poll `GET /v1/events?since=`.

**Background jobs**
- **Where they live.** Jobs are rows in a `jobs` table, not Redis. The kinds are `coach`, `map_agent` and `campaign_draft`.
- **What each worker tick does:**
  - claims queued jobs (and, once a minute, takes back jobs a stopped worker left running);
  - publishes scheduled bulletins;
  - every hour, runs the session cleanup and the retention sweep;
  - fans out and delivers webhooks, for at most 5 s (see quirk 8).
- **An archived organization** (SPEC 2.20) is left alone: its jobs stay queued, its scheduled bulletins wait, and the retention sweep skips it. A job of its that fails, or that a stopped worker left running, is queued again with the attempt given back and no give-up. Start-up (`app.bootstrap`) seeds no defaults into it.

**Models**
- **Routing.** `agents/adapter.py` routes each task to `anthropic/<model>` (the Anthropic SDK) or `local/<model>` (any OpenAI-compatible endpoint).
- **Policy.** Each call is subject to the organization's model policy: `off`, `local` or `cloud`. The default is `off`, in which case the coach falls back to an offline question bank.

**Front end**
- **Bundles.** One Vite project builds six HTML entries: the login page and the `app`, `intel`, `management`, `gold` and `admin` bundles.
- **Replay player.** A separate, framework-free player is built as an IIFE into `backend/bluemeld/static/replay/bluemeld-replay.js`. The backend inlines it into standalone HTML replay exports.

## Repository layout

| Path | What it is |
|---|---|
| `backend/` | Python package `bluemeld` (setuptools, `pyproject.toml`), `alembic.ini`, `tests/`, `scripts/smoke.py`, `scripts/deploy_drill.py` and `scripts/incident_drill.py` (with `scripts/drill_kit.py`, and `scripts/incident_steps.py`: the operator's guide's commands), `scripts/load_data.py` and `scripts/load_test.py` (with `load_kit.py`, `load_stats.py` and `load_probe.py`) |
| `frontend/` | Vite + React 19 + TypeScript app: `package.json`, `vite.config.ts`, `vite.replay.config.ts`, one `index.html` per bundle |
| `docs/` | The operator's guide (`user-guide.md`), the known defects (`known-defects.md`) and the engineering standards (`style/`) |
| `Dockerfile`, `docker-compose.yml`, `.env.example`, `.dockerignore` | Single-VM deployment |
| `docker-compose.test.yml`, `docker-compose.s3.yml` | Throwaway PostgreSQL and MinIO for the tests and the deployment drill |
| `scripts/` | The local pipeline (`check.py`, `pipeline/`, `tests/`), and `handover_dump.sh`, which runs in the database container to dump a copy of the database without credentials for a customer's handover (docs/user-guide.md, section 4) |
| `.dev/` | Git-ignored local scratch area (throwaway database, objects, logs) |
| `backend/build/`, `backend/bluemeld.egg-info/` | Leftovers from a non-editable build; git-ignored. |

### Backend modules (`backend/bluemeld/`)

| Module | Role |
|---|---|
| `main.py` | ASGI entry (`app = create_app()`). Importing it migrates and seeds the database. |
| `app.py` | App factory: bootstrap (migrate, seed), security headers and CSP, router registration, `/v1/health`, and the catch-all that serves the bundles |
| `config.py` | `Settings` (pydantic-settings, prefix `BLUEMELD_`), cached by `get_settings()` |
| `db.py` | Engine and sessions (`get_db()`, `new_session()`), `Base` with a naming convention, `UTCDateTime`, `JSONType`, prefixed-ULID `new_id()` |
| `schema.py` | `migrate()`: brings the database to the latest Alembic migration |
| `models.py` | Imports every module's models so `Base.metadata` is complete (for Alembic and the organization export) |
| `cli.py`, `__main__.py` | The `bluemeld` command line |
| `worker.py` | Job claiming and running, webhook fan-out and delivery, scheduled bulletins, retention, session cleanup |
| `retention.py` | What the retention sweep leaves of a closed board: its TTP reports with an accepted version (and the board's row they need); everything else on it goes |
| `realtime.py` | The in-process SSE bus, which publishes after commit |
| `storage.py` | `LocalStorage` and `S3Storage`, with SHA-256 verify-on-read; `keys` (every object under a prefix, every S3 version) and `locked_until` (when object lock lets one go), for the purge |
| `body_limit.py` | The hard cap on any request body (`BLUEMELD_MAX_REQUEST_MB`), as ASGI middleware; the ATT&CK import's larger one (`BLUEMELD_MAX_ATTACK_IMPORT_MB`) |
| `admission.py` | How many API requests run at once (fewer than the database pool's connections), as ASGI middleware; the rest wait their turn (see Deployment) |
| `serialize.py` | Shared response shapes (`OkOut`, `CardOut`, `EvidenceOut`, …) and serializers (`iso()`, `ser_card`, `ser_evidence`, `ser_version`, …) |
| `core/` | Organizations, workspaces, users, memberships, sessions, API clients, audit. `principal.py` (who is calling), `scoping.py` (row visibility), `router_auth.py` (login, OIDC, client credentials), `auth_sessions.py` (starting a session and setting its cookie, for every way of signing in), `router_me.py` (`GET /me`, and `PATCH /me` for the person's own preferences), `throttle.py` (the sign-in throttle's in-process counts), `me.py` (the `/me` body, `apps_for()` and saving preferences), `security.py` (password hashing, the new-password policy, tokens; the common passwords are `common_passwords.txt`), `downloads.py` (`Content-Disposition` for downloads), `teams.py` (team codes), `request_errors.py` (plain-language details for what the framework refuses, and `InputError`), `counters.py` (numbers taken atomically), `locks.py` (holding a row for a read-check-write), `unique.py` (`insert_missing`, and the unique-key conflicts `app.py` answers with 409) |
| `boards/` | Investigations, cards, evidence, events, links, remediations, the techniques table. `routes/` (one module per resource). `service.py` gathers the operations in `investigations.py`, `cards.py`, `evidence.py`, `events.py`, `findings.py` (Add findings: a paste read, then saved all at once), `checks.py` (a search that found nothing, or couldn't be run, logged as a card), `links.py`, `merge.py`, `remediations.py` and `presence.py`; `holds.py` (a board's legal hold), `history.py` (a card's edit history: one earlier text per editing session, who reads it, and a lead forgetting it), `searches.py` (the time span searched and the link a check or a query card records), `guards.py` (closed-board checks, `touch()`), `views.py` (board header, list rows), `extractor.py` (chips) and `extractor_patterns.py` (what it reads text with), `grids.py` (pasted tables), `log_records.py` (a pasted log's records, over one line or several), `pasted_json.py` (pasted JSON records), `timestamps.py`, `suggestions.py` (event suggestions), `event_kinds.py` (their kind) and `event_ends.py` (their source and target), `adjacency.py`, `overlaps.py`, `peek.py`, `deconfliction.py` |
| `observables/` | Observables, IOC vetting, relations. `routes/` (one module per resource), `service.py` (confirming, IOC vetting), `relations.py` (links between two values: "resolves to", "parent of", …), `views.py`, `taxonomy.json` and `taxonomy.py` (the canonical classifier), `ipaddrs.py` (the forms an IP value takes, and its stored form), `classifier_vectors.json` (golden vectors), `parity_vectors.json` (the parity corpus), `constants.py` (`BuiltinType`: the built-in type keys that rules name), `internal_names.py` (the organization's internal DNS suffixes), `custom.py` (custom types) and `custom_registry.py` (each organization's custom types, in memory) |
| `environment/` | Systems, identifiers, merges and splits, subnets, services, trusts, uploads, the network map, `DEVICE_TYPES`. `routes/` (one module per resource), `systems.py` (canonical ids, identifiers, banding), `matching.py` (which identifiers a value names a system by), `short_names.py` (a short name matched to an internal FQDN), `listing.py` (systems as columns, and which values name one), `merges.py`, `system_edits.py`, `rows.py` (subnets, services, trusts, baselines), `uploads.py`, `proposals.py` and `inventory.py` (map proposals), `hub.py` (the system hub), `containment.py` (what contains a system, and whether that still holds; the map, the COP and the replays share it), `network_map.py`, `map_context.py`, `mapping.py` (bands, and stored map documents as the API serves them), `map_layout.py` (the map's layout and the world it grows), `map_world.py` (a placed position as a share of its band's column, and the part of a team's world a version's replay shows) |
| `linkchart/` | The mind map as a link chart: shared observables, suggested links, campaigns (with a model-drafted theory job), questions. `service.py` builds the chart from `connections.py`, `groups.py` and `board_entries.py`; `campaigns.py` and `theory.py`; `questions.py` |
| `ttp/` | TTP reports, per-technique templates (`seed/ttp_templates.json`), threat actors, briefs, actor replay, the Management dashboard. `routes/` (one module per resource), `service.py` (authoring), `links.py`, `autofill.py`, `form.py` (the template form and its gaps), `assemble.py` (report views and snapshots), `hints.py`, `templates.py`, `actors.py`, `briefs.py`, `dashboard.py`, `map_lines.py` |
| `reports/` | The review gate, the pipeline state machine, versions (an immutable snapshot plus compiled keyframes), the keyframe compiler, exports, the Intel and Management routes. `gate.py`; `pipeline/` (`flow`, `submission`, `decisions`, `versions`, `live_edits`, `management`, `lifecycle`, `reattribution`); `keyframes.py` and `keyframe_steps.py`; `exports/` (one module per format); `routes/`, with `console.py` (the Intel console's views), `portal.py` (the Management portal's views) and `live_cards.py` (which cards Management's live view shows, and which without their text; the edit history follows it too) |
| `cop/` | Common operating picture: COP systems, releases by layer, diff import, containment propagation. `identifiers.py`, `build.py`, `curation.py`, `picture.py`, `containment.py` (containment read from every team's events: the COP's states, the machines a shared network's teams have in common, and whose maps to refresh), `releases.py`, `imports.py`, `propagation.py`, `replay.py` |
| `actions/` | The action catalog, action requests (the fast lane), Gold assistance. `routes/` (one module per resource), `service.py` (raising and resubmitting), `decisions.py`, `execution.py`, `effects.py` (which systems an executed action cut off), `assistance.py`, `access.py` (who sees and decides), `trail.py`, `views.py` |
| `bulletins/` | Compose, schedule and release bulletins, and start an investigation from one. `service.py` (the rules), `views.py` |
| `requirements/` | What Management needs to know about the incident (priority intelligence requirements), their order and the Intel cell's answers. `service.py` (the rules, and `fileable` for questions filed under one), `views.py` |
| `plan/` | A team's plan: its working theory, what the team knows, its hypotheses by tactic, and its questions in the order they are worked. `access.py` (who reads and works on a plan, and the lookups of what is on it), `service.py` (the working theory and what we know; `announce`, the live update every change sends), `suggested.py` (suggest and approve, for what a plan lists: the shared columns and rules, and `hold`, the team's row that every change but an answer takes first), `hypotheses.py` and `supports.py` (the requirements a hypothesis supports), `questions.py`, `question_parents.py` (what a question sits under), `question_order.py`, `question_owners.py` and `question_answers.py`, `plan_list.py` (`GET /plan/list`), `views.py`, `hypothesis_views.py` and `question_views.py`; `routes/` (what a plan lists, one module per kind) |
| `agents/` | The model adapter, the coach (three modes) with an offline fallback (`offline.py`), output guards, PII redaction, the map agent, the Intel libraries |
| `integrations/` | Outbox, webhooks, the jobs table, `/v1/stream`, the `/v1/events` feed, external review stages, intake, IOC/STIX/MISP import, version and organization export. `routes/` (`live.py`, `inbound.py`, `reviews.py`, `exports.py`: the version exports, the organization export and the close-out package's download), `topics.py` (who may follow a live-update topic), `webhooks.py` (fan-out, delivery, test events), `chat.py` (Slack and Teams sentences), `intake.py`, `iocs.py`; the organization export's builder is `incident/org_data.py` |
| `admin/` | Organization settings, archiving the incident, labels, pipeline, users, workspaces, API clients, webhooks, ATT&CK import, audit, CSV imports, the firm kit. `routes/` (one module per resource), `access.py` (the admin-only dependency, CSV reading), `settings.py` (what each organization setting may hold, and applying a change), `pipeline_rules.py` (a valid pipeline and saving one), `catalog_rules.py` (saving the action catalog); the routes and a kit's import share these three. `csv_imports.py` (the teams and users CSV imports) and `roles.py` (replacing a person's roles), which the routes and `bluemeld create-org` share |
| `incident/` | Running BlueMeld for one incident (the operator's guide, `docs/user-guide.md`). `commands.py` (the operator's commands, which `cli.py` adds to its own, gathered from a module per part: `setup_commands.py` for `create-org` and `export-kit`, `archive_commands.py` for `archive` and `unarchive`, `closeout_commands.py` for `close-out`, `handover_commands.py` for `handover`, `scrub-sql` and `reset-password`, `purge_commands.py` for `purge-org`) and `command_line.py` (what they share: refusing, the `--org` flag, a secret from standard input, reading a file), `kit.py` (the firm kit's file: its parts, reading one, exporting one) and `kit_import.py` (importing a kit into an organization with no boards), `stand_up.py` (creating an organization and its admin, and loading teams and people from CSV, for `create-org`; the first-run setup makes its organization with the same `make_organization`), `archive.py` (archiving the incident read-only and unarchiving it; the refusal of every change while archived is `current_principal`'s, in `core/principal.py`), `closeout.py` (the close-out package: the reports, the README with the package's marking, and `SHA256SUMS`) and `closeout_files.py` (its timeline, evidence index, and action and audit logs, read a chunk of rows at a time and streamed into the zip), `org_rows.py` (where an organization's rows are, in every table: the export, the handover and the purge read and delete through it, children before parents), `credentials.py` (what a copy leaves out, and `scrub-sql`'s statements), `org_files.py` (the stored files under readable names, read back against their hashes), `org_data.py` (the organization's data as open files: the Admin export), `handover.py` (that plus the close-out package, for the customer), `package.py` (a zip written file by file with `SHA256SUMS`, which the close-out package, the data and the handover share, and a stream that takes the archive's own SHA-256), `purge.py` (sanitizing: destroying an archived organization, checking nothing is left, and the record) |
| `firstrun/` | The first-run setup in the browser while the server has no organization (SPEC 7): `models.py` (the setup window's table), `window.py` (opening, checking and ending the window), `start.py` (the window opened at each start, and said in the log with a handler of its own), `service.py` (checking the fields as `create-org` does, and making the organization once), `router.py` (`/v1/setup`, whether it is open, and the setup, which signs the admin in) |
| `seed/` | `attack.py` (the STIX importer) and `attack_bundled.py` (the bundled 149 techniques and 14 tactics), `defaults.py` (per-organization starter content), `demo/` (the demo organization, one module per part) |
| `migrations/` | Alembic `env.py`, the script template, versions 0001–0032 |
| `static/replay/` | The built standalone replay player (git-ignored; produced by the frontend build) |

### Frontend bundles (`frontend/src/`)

| Bundle (URL) | HTML entry | Source | Notes |
|---|---|---|---|
| Login (`/`) | `index.html` | `login/main.tsx` | Not wrapped in `AppRoot`. Lists the demo accounts in demo mode only. |
| Investigator (`/app/`) | `app/index.html` | `investigator/` | The URL is `/app`, the folder is `investigator`, and the app key is `"investigator"`. The board is in `board/` (`page/`, `stream/`, `side/`, `tag/`, `ttp/`, `forms/`, `modals/`, `adjacency/`); the list, mind map and network map views are in `space/`. |
| Intel (`/intel/`) | `intel/index.html` | `intel/` | One file per page; a page's parts are in a folder for its area (`review/`, `version/`, `cop/`, …). `common/` and `common/stream/` are shared by several pages. |
| Management (`/management/`) | `management/index.html` | `management/` | Sets `--scale: 1.1`. Imports no board-editing UI. One file per page; parts in `dashboard/`, `version/`, `live/`, `actors/`, `cop/` and `actions/`. |
| Gold (`/gold/`) | `gold/index.html` | `gold/` | |
| Admin (`/admin/`) | `admin/index.html` | `admin/` | One file per page; parts in a folder per page (`organization/`, `users/`, `integrations/`, …) and `common/`. |
| Standalone replay | inlined into exports | `replay-standalone/main.ts` | Built by `vite.replay.config.ts` |
| Shared | — | `shared/` | `api.ts`, `auth.tsx` (`AppRoot`, `QueryClient`), `live.ts` (SSE), `types.ts` (hand-written API types), `diff.ts` (values before and after, for `ui/DiffTable.tsx`: the version check's changes since the previous version, a card's edit history), `glossary.ts` (the glossary `Term` explains, in the organization's labels), `ui/` (one module per component, plus `hotkeys.ts`, `escapeLayer.ts`, `useOutsidePress.ts`, and `useTermTip.tsx` with `tipPlacement.ts` for glossary tooltips), `palettes.ts` (identity colors), `shell.tsx`, `theme.ts`, `styles/`, `observables/` (the classifier port; and links between two values: `RelationList`, `LinkValueDialog`, `relations.ts`), `map/` (`NetworkCanvas` and its parts, device icons, `clickSteps.ts`: zooming by clicking the background, and `personMoves`, which tells a person's move of the map from the camera's own so that only a wheel, pinch or real drag stops a step; shared with the mind map), `replay/`, `ttp/`, `board/`, `questions/`, `requirements/` (the requirements page Intel and Management share, Management's dashboard summary, and the select that files a question under one) |

## Running locally

### Prerequisites

- **Python 3.11 or later.** The dev venv and the Docker image use 3.13.
- **Node.** Node isn't pinned anywhere. Docker uses Node 22. Vite 7 needs Node 20.19+ or 22.12+.
- **Python packages are pinned** in `backend/constraints.txt`, every one, the tools' too: the dev environment, CI and the Docker image install them with `-c constraints.txt`, so the image runs what the tests ran on. `backend/pyproject.toml` keeps only the lowest versions the code needs (and SQLAlchemy below 2.1, which fails `mypy --strict`). `tests/test_constraints.py` fails while the environment and the file differ. **To move a package:** `pip install <package>==<version>` in `backend/`, change its line in `constraints.txt` (and any package it moved with it), and run the merge profile. A new environment from before the pins: `pip install -c constraints.txt -e ".[dev,postgres,s3]"` again.
- **Python extras:** the dev environment and CI install all three, the extras the image has and the tools, so they hold what `constraints.txt` pins:
  - `.[postgres]` (psycopg 3);
  - `.[s3]` (boto3);
  - `.[dev]` (the tests, linters, type checker and audits).

The project is developed on Windows. The examples use Git Bash; PowerShell and Linux/macOS variants follow.

### Backend

**Git Bash (Windows):**
```bash
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -c constraints.txt -e ".[dev,postgres,s3]"
BLUEMELD_DEMO_MODE=true .venv/Scripts/python -m uvicorn bluemeld.main:app --reload --reload-dir bluemeld --port 8000
```

**PowerShell (Windows):**
```powershell
cd backend
py -3.13 -m venv .venv
.venv\Scripts\python -m pip install -c constraints.txt -e ".[dev,postgres,s3]"
$env:BLUEMELD_DEMO_MODE='true'; .venv\Scripts\python -m uvicorn bluemeld.main:app --reload --reload-dir bluemeld --port 8000
```

**Linux or macOS:** the same as Git Bash, with `.venv/bin/` in place of `.venv/Scripts/`.

**Notes**
- **Where data goes.** The commands above create `backend/bluemeld.db` and `backend/data/objects/`. Both are git-ignored.
- **A throwaway setup.** To keep the database and objects under the git-ignored `.dev/` folder instead, run this from `backend/`:
  ```bash
  BLUEMELD_DATABASE_URL="sqlite:///../.dev/bluemeld.db" BLUEMELD_STORAGE_DIR="../.dev/objects" \
  BLUEMELD_DEMO_MODE=true BLUEMELD_BASE_URL="http://localhost:5173" \
  .venv/Scripts/python -m uvicorn bluemeld.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir bluemeld
  ```
  A local copy of this command may exist as `.dev/run-backend.sh`. It isn't in the repository, and it hard-codes the Windows venv path.
- **Reloading.** `--reload-dir bluemeld` stops the reloader from watching `tests/` and `build/`. Uvicorn reloads only on `*.py` changes, so restart by hand after editing `taxonomy.json` or `ttp_templates.json` (both are also cached in the process).

### Frontend

```bash
cd frontend
npm ci            # or npm install
npm run dev       # http://localhost:5173
```

- **Proxy.** Vite proxies `/v1` (including SSE) to `http://127.0.0.1:8000`. The target is hard-coded in `vite.config.ts`.
- **Deep links.** A dev middleware serves each bundle's `index.html` for deep links such as `/intel/queue`.
- **Signing in.** Sign in at `http://localhost:5173/`. In demo mode, the login page lists the demo accounts; every password is `bluemeld`.

### Resetting dev data

1. Stop the server.
2. Delete `bluemeld.db*` (in `backend/` or `.dev/`) and the objects directory.
3. Evidence files are read-only, so on Windows use `rm -rf` in Git Bash or `Remove-Item -Recurse -Force`.

The demo data has fixed September 2026 timestamps.

### Running against PostgreSQL

The Compose `db` service publishes no port, so a backend running on the host can't reach it. Either add a `ports:` mapping, start a separate `postgres:16` container, or borrow the test server (`docker compose -f docker-compose.test.yml up -d --wait`, on `127.0.0.1:54329`, user and password `bluemeld`; it keeps its data in memory, so `down` loses it). Then:
1. Have `.[postgres]` installed: the dev environment above has it.
2. Set `BLUEMELD_DATABASE_URL=postgresql+psycopg://user:password@127.0.0.1:5432/bluemeld`. Use `127.0.0.1`, not `localhost`: with Docker Desktop on Windows, `localhost` tries IPv6 first and a connection can hang for two minutes.
3. Make sure the database user can run `CREATE EXTENSION pg_trgm`.

## Configuration

**Where settings come from**
- **Source.** All settings are in `config.py`: environment variables with the prefix `BLUEMELD_`, plus a `.env` file read **from the current working directory**.
- **Caching.** Settings are read once per process (`lru_cache`), so changing the environment later has no effect.
- **Empty values.** A variable set to the empty string counts as unset, and the setting keeps its default (`env_ignore_empty`). Compose passes every variable it lists, as `""` when `.env` leaves it out.

| Variable | Default | Meaning |
|---|---|---|
| `BLUEMELD_DATABASE_URL` | `sqlite:///./bluemeld.db` | SQLAlchemy URL; relative SQLite paths are relative to the working directory. For PostgreSQL use `postgresql+psycopg://…` (needs `.[postgres]`). |
| `BLUEMELD_DATABASE_CONNECT_TIMEOUT_SECONDS` | `10` | How long opening a PostgreSQL connection may take before the request fails, instead of hanging (psycopg on Windows otherwise waits on a refused port). Passed as libpq's `connect_timeout`, which counts anything under 2 as 2; a `connect_timeout` in the URL itself wins. Every engine also tests a pooled connection before use (`pool_pre_ping`), so one the server dropped (a restart, an idle timeout) is replaced rather than failing a request. Both are set in `db.engine_options`. While the database can't be reached, a request answers 503 at once (see [Deployment](#deployment)). |
| `BLUEMELD_STORAGE_BACKEND` | `local` | `s3` selects `S3Storage`. Any other value silently means local. |
| `BLUEMELD_STORAGE_DIR` | `./data/objects` | `LocalStorage` root, relative to the working directory. Docker sets `/data/objects`. |
| `BLUEMELD_S3_ENDPOINT` | none | An S3-compatible endpoint (MinIO, Ceph RGW). None means AWS. |
| `BLUEMELD_S3_BUCKET` | `bluemeld-evidence` | Create it with object lock enabled for immutable evidence. |
| `BLUEMELD_S3_ACCESS_KEY`, `BLUEMELD_S3_SECRET_KEY` | none | Credentials (needs `.[s3]`). |
| `BLUEMELD_S3_REGION` | `us-east-1` | |
| `BLUEMELD_OBJECT_LOCK_DAYS` | `0` | Above 0, S3 writes use COMPLIANCE-mode retention, and `LocalStorage` refuses to delete files younger than N days. |
| `BLUEMELD_BASE_URL` | `http://localhost:8000` | Used only for the OIDC `redirect_uri`, the link in Slack and Teams messages, and the setup's address in the log line that says the first-run setup is open. |
| `BLUEMELD_FRONTEND_DIST` | auto | The folder with the built `index.html`. It is detected automatically: `bluemeld/static/web`, then `<repo>/frontend/dist`, then `/app/frontend/dist`. |
| `BLUEMELD_SESSION_HOURS` | `12` | Browser session lifetime. Client-credential tokens are fixed at 1 hour. |
| `BLUEMELD_SIGN_IN_FAILURE_LIMIT` | `10` | Sign-in throttling (SPEC 6.3): after this many failed sign-ins within the window for one email, or from one address, `POST /v1/auth/login` answers 429 with `Retry-After` until the window passes; `POST /v1/oauth/token` counts failed client secrets per client id and per address the same way. The counts are in process memory, so a restart forgets them. The address is the client address uvicorn reports: behind a reverse proxy it is the proxy's, so every sign-in would count against one address, unless uvicorn trusts the proxy's `X-Forwarded-For`: the Docker image runs it with `--proxy-headers`, and `FORWARDED_ALLOW_IPS` in `.env` (passed by Compose; uvicorn's own variable, default `127.0.0.1,::1`) names the proxy's address, or `*` when nothing but the proxy can reach the app. At least 1. |
| `BLUEMELD_SIGN_IN_WINDOW_MINUTES` | `15` | The window those failures are counted in. At least 1. |
| `BLUEMELD_COOKIE_SECURE` | `false` | Set to `true` behind TLS. If it is `true` over plain HTTP, the browser drops the cookie and you appear signed out. A request that reaches the app over HTTPS gets Secure cookies (and `Strict-Transport-Security`) anyway; behind a TLS-terminating proxy the app sees HTTP unless uvicorn runs with `--proxy-headers`, so set this, and have the proxy send `Strict-Transport-Security`. |
| `BLUEMELD_CORS_ORIGINS` | `[]` | Must be JSON (`'["https://x"]'`), not comma-separated. Listed origins may send the session cookie; a `"*"` entry allows any origin but never with credentials. |
| `BLUEMELD_MAX_UPLOAD_MB` | `25` | Enforced for evidence and environment uploads (413 "Files are limited to …"). Imports read the whole file, up to the request cap below. |
| `BLUEMELD_MAX_REQUEST_MB` | unset | The hard cap on any request body, declared or streamed (`body_limit.py`, 413). Unset, it is `MAX_UPLOAD_MB` + 2, the room a multipart upload's other fields need. If you set it, keep it above `MAX_UPLOAD_MB`. |
| `BLUEMELD_MAX_ATTACK_IMPORT_MB` | `100` | The Admin ATT&CK import's own cap (`POST /v1/admin/attack/import`, plus 2 MB for the form; never below the cap above). MITRE's `enterprise-attack.json` is about 45 MB. The Admin page shows the limit; a larger bundle goes through `bluemeld import-attack`. |
| `BLUEMELD_WEBHOOK_ALLOW_PRIVATE` | `false` | Webhooks are delivered only to public addresses (`integrations/egress.py`: loopback, private, link-local such as 169.254.169.254, and other non-public addresses are refused after DNS resolution). Set it to `true` when a chat or SIEM receiver is on a private network. While the check is on, deliveries connect directly and ignore `HTTP(S)_PROXY`; to send them through an egress proxy, set this to `true` and let the proxy's own policy decide. |
| `BLUEMELD_RUN_WORKER` | `true` | Runs the worker thread inside the API process. Set it to `false` if you run `bluemeld worker` separately. |
| `BLUEMELD_WORKER_POLL_SECONDS` | `1.0` | Worker tick interval. |
| `BLUEMELD_OIDC_ISSUER` | none | Discovery at `<issuer>/.well-known/openid-configuration`, cached for the life of the process. |
| `BLUEMELD_OIDC_CLIENT_ID`, `BLUEMELD_OIDC_CLIENT_SECRET` | none | OIDC is enabled when the issuer and client ID are set. |
| `BLUEMELD_OIDC_SCOPES` | `openid email profile` | |
| `BLUEMELD_OIDC_ORG_SLUG` | none | The organization that OIDC users sign into. If unset, the first organization row is used. |
| `BLUEMELD_ANTHROPIC_API_KEY` | none | Passed to the Anthropic SDK. If unset, the SDK's own lookup (`ANTHROPIC_API_KEY` in the environment) applies. |
| `BLUEMELD_LOCAL_MODEL_BASE_URL` | none | An OpenAI-compatible base URL; `/chat/completions` is appended. `local/*` routes are skipped when it's unset. |
| `BLUEMELD_LOCAL_MODEL_API_KEY` | none | The bearer token for the local endpoint. |
| `BLUEMELD_ROUTING_FILE` | none | A JSON or YAML file that overrides the model routes (see below). A missing file silently means the defaults. |
| `BLUEMELD_DEMO_MODE` | `false` | Demo mode: creates the `demo` organization at startup if it's absent, and the sign-in page lists its accounts (`/v1/auth/config` `demo`). |

**Compose-only variables.** `POSTGRES_PASSWORD` and `BLUEMELD_PORT` are read by Compose, not by the app. `FORWARDED_ALLOW_IPS` is read by uvicorn, not by BlueMeld's settings. `ANTHROPIC_API_KEY` in `.env` is mapped to `BLUEMELD_ANTHROPIC_API_KEY` by `docker-compose.yml`.

**Compose passes the variables it lists.** The app container has no `env_file`. Every setting in `.env.example` is listed; `BLUEMELD_DATABASE_URL` and `BLUEMELD_STORAGE_DIR` are set by `docker-compose.yml` itself, and `BLUEMELD_FRONTEND_DIST` can't be set from `.env` without editing it.

**The `.env` prefix trap.** A backend started from `backend/` reads `backend/.env`. An unprefixed `ANTHROPIC_API_KEY` in that file is **not** used, because pydantic-settings reads only `BLUEMELD_*` fields and doesn't export the rest. Use `BLUEMELD_ANTHROPIC_API_KEY` there, or export `ANTHROPIC_API_KEY` in the shell. A `backend/.env` also leaks into pytest runs.

### Model routing file

```json
{"routing": {
  "coach_operational": {"primary": "anthropic/claude-sonnet-5-5", "fallback": "local/default", "max_tokens": 8000, "effort": "low"}
}}
```

- **Tasks:** `coach_training`, `coach_guided`, `coach_operational`, `rewrite`, `map_agent`, `campaign_draft`.
- **Defaults:** Claude Haiku 5.5 for the training and guided coach; Claude Sonnet 5.5 for the operational coach and the plain-language rewrite; Claude Sonnet 5 for the map agent and campaign drafts. Each route falls back to `local/default`. The table is `bluemeld/agents/routing.py`.
- **An admin's choice:** in Admin → Organization an admin may choose the Claude model of each task from a short list (SPEC 3.3). The choice takes the place of the route's primary, whatever the routing file says, and keeps its fallback.
- **Format:**
  - The top-level `routing` key is optional.
  - An entry replaces that task's whole default; fields are not merged.
  - A route is `anthropic/<model-id>` or `local/<model>`. Any other provider prefix goes to the local endpoint.
- **Policy:**
  - `off` raises `ModelDisabled`.
  - `local` keeps only `local/*` routes.
  - `cloud` allows both.
- **Retries:** each route is retried once on invalid structured output, then the next route is tried. `effort` isn't sent to Haiku models.
- **Reloading:** the file is re-read on every model call, so edits (and typos) apply at once.
- **YAML:** it needs PyYAML, which isn't a declared dependency; it arrives through `uvicorn[standard]`.

## Command line

`bluemeld` is a console script; `python -m bluemeld` runs the same commands. Run them from `backend/`.

| Command | Flags | Notes |
|---|---|---|
| `bluemeld serve` | `--host` (127.0.0.1), `--port` (8000), `--reload` | Runs uvicorn on `bluemeld.main:app`. No `--proxy-headers`, no workers option. |
| `bluemeld worker` | — | Runs the worker in the foreground. See [Quirks](#quirks-and-gotchas) for how it differs from the embedded worker. |
| `bluemeld seed-demo` | — | Creates the demo organization if the slug `demo` is absent. |
| `bluemeld create-org` | `--name`, `--slug`, `--admin-email`, `--admin-password` (all required; `-` reads the password from standard input), `--exercise`, `--kit`, `--teams`, `--users` | `--exercise` sets the training coach and the exercise labels. Model policy starts `off` (a kit may set it). The admin gets TLP clearance RED. `--kit FILE` sets the organization up from a firm kit (SPEC 3.13), as BlueMeld itself. `--teams FILE` and `--users FILE` then import a teams CSV and a users CSV with the Admin imports' own code and columns (SPEC 4.20), the people as the new admin would; the imports are audited as system actions. Creating the organization and each import are audited as system actions (`organization.created` first). It prints its report on stdout: what each step saved, left out, or could not use, and whoever the users file made an admin. The slug must be lower-case letters and digits joined by hyphens (at most 80), the name 1 to 200 characters. A slug already in use, a password the policy refuses (12 characters at least, not a common one), nothing on standard input for `-`, a file that can't be read, isn't UTF-8 or lacks its key column, a kit the import refuses, or a bad team code, is refused with a message on stderr, naming the flag at fault, and exit status 1; nothing is created. |
| `bluemeld export-kit` | `--org` (the organization's slug) | Writes the organization's firm kit (SPEC 3.13) to standard output, and audits it as a system action. An unknown slug is refused with exit status 1. |
| `bluemeld import-attack PATH` | the path to `enterprise-attack.json` | Replaces the **global** technique and tactic catalog. It doesn't update any organization's `attack_version` (the Admin import does, for the importing organization only). |
| `bluemeld archive` | `--org` (the slug) | Archives the incident read-only (SPEC 2.20), audited as the server's own action. An unknown slug, or an incident already archived, is refused with a message on stderr and exit status 1. |
| `bluemeld unarchive` | `--org` (the slug) | Makes an archived incident live again. An unknown slug, or a live incident, is refused as above. |
| `bluemeld close-out` | `--org` (the slug; required), `--max-tlp` | Writes the organization's close-out package (SPEC 4.17) as a zip to standard output, and a summary to stderr: what it holds, the package's marking, and whether the incident was archived (the package is final only if it was). The zip is built in a temporary file and copied out only once it is whole, so a failure leaves nothing on standard output. Audited `organization.closed_out` as a system action. An unknown slug, or a version needing its replay when the player is not built, is refused with exit status 1. Run from Windows PowerShell 5.1, a `>` redirect corrupts the zip: redirect inside the container (docs/user-guide.md). |
| `bluemeld handover` | `--org` (the slug; required) | Writes the customer handover (SPEC 4.17: every table and file of the organization, credentials left out, and the close-out package) as a zip to standard output, and its SHA-256, a summary and whether the incident was archived (the handover is final only if it was) to stderr. The zip is built in a temporary file and copied out only once it is whole, so a failure leaves nothing on standard output. Audited `organization.handed_over` (and `organization.closed_out`) as system actions. An unknown slug, or a server without the replay player, is refused with exit status 1. Run from Windows PowerShell 5.1, a `>` redirect corrupts the zip: redirect inside the container (docs/user-guide.md). |
| `bluemeld purge-org` | `--org`, `--confirm` (the slug again; both required), `--handover-sha256` | Destroys an archived organization's stored files and every row of it, and the jobs from before migration 0018 that name it (SPEC 4.25), then checks that nothing is left. The organization's own row goes only when the check passes, so a purge that left something can be run again. With no other organization left on the server, the server's sign-ins in progress and jobs go too. Writes the record as JSON to standard output and a summary to stderr. Exit status 1: refused, nothing deleted (a live incident, a legal hold, a `--confirm` that isn't the slug, a hash that isn't 64 hex characters or that no handover of the archived incident was built with). Exit status 3: data deleted and something left (the check failed, or the purge was interrupted); the record says what. |
| `bluemeld scrub-sql` | — | Prints the PostgreSQL statements that remove every credential from a copy of the database and turn its local accounts on (SPEC 4.17), in one transaction, for `scripts/handover_dump.sh`. |
| `bluemeld reset-password` | `--org`, `--email` (both required), `--password` (`-`, the default, reads it from standard input), `--activate` | Sets the person's password, checked against the policy, and signs them out everywhere; for signing in to a restored handover dump. `--activate` reactivates someone deactivated. Audited `admin.user.updated` as a system action. Refused with exit status 1, changing nothing, when the organization's local accounts are off, the person is deactivated without `--activate`, the slug or email is unknown, nothing comes on standard input, or the policy refuses the password. |

Every command except `serve` and `worker` first migrates the database, seeds the bundled ATT&CK catalog and each organization's defaults, and seeds the demo organization if `BLUEMELD_DEMO_MODE=true`. Only the server's start (`app.prepare_database`) opens the first-run setup, so a command run beside a server waiting to be set up never opens a closed setup again.

## Building

`npm run build` in `frontend/` runs three steps:
1. **`tsc --noEmit`** type-checks `src/`. A type error fails the build, and the Docker build with it.
2. **`vite build`** writes the six entries and hashed assets to `frontend/dist/`.
3. **`vite build --config vite.replay.config.ts`** writes `backend/bluemeld/static/replay/bluemeld-replay.js`, outside the frontend folder.

`npm run build:app` (bundles only, no `tsc`) and `npm run build:replay` (the player only) run single steps.

**Serving.** When run from the repository, the backend serves `frontend/dist` automatically.
- **Caching:** files under `/assets/` are cached as immutable. Everything else, including `index.html`, is `no-cache`.
- **Unknown paths:** `/<bundle>/…` serves that bundle's `index.html`; any other path serves the login page.

**Docker** (`Dockerfile`):
1. **Stage `web`** runs `npm ci` and `npm run build`.
2. **Stage `app`** copies in the replay player, then runs `pip install -c backend/constraints.txt "./backend[postgres,s3]"` (non-editable, at the pinned versions), so the player ships as package data.
3. **Runtime** copies `frontend/dist` to `/app/frontend/dist`, runs as uid 10001, and keeps data in `/data`.

**Adding a bundle** touches:
- `BUNDLES` in `vite.config.ts`;
- `rollupOptions.input` in `vite.config.ts`;
- `BUNDLES` in `app.py`;
- a new `<bundle>/index.html`;
- `APP_PATHS` and `APP_NAMES` in `shared/auth.tsx`;
- `apps_for()` in `core/me.py`.

## Database and migrations

**When migrations run.** `migrate()` runs on every app creation, every CLI command, and every pytest test. A database that has tables but no `alembic_version` row is stamped `0001_baseline` first. There is no migration lock, so two instances starting together against one PostgreSQL database may race.

**Creating a migration.** Run Alembic from `backend/` (both `alembic.ini` and the editable install need that). Point it at a database that is already at head, and pass a readable `--rev-id`; the convention is `NNNN_snake_name`, while Alembic's default is a random hex ID:

```bash
cd backend
BLUEMELD_DATABASE_URL=sqlite:///../.dev/bluemeld.db .venv/Scripts/alembic upgrade head
BLUEMELD_DATABASE_URL=sqlite:///../.dev/bluemeld.db .venv/Scripts/alembic revision --autogenerate --rev-id 0006_my_change -m "my change"
```

- **Default URL.** Without `BLUEMELD_DATABASE_URL`, Alembic uses `backend/bluemeld.db`. If that database is missing or behind, autogenerate refuses ("not up to date") or emits the whole schema.
- **What `migrations/env.py` sets:** `render_as_batch=True` on SQLite, `compare_type=True`, and `user_module_prefix="bluemeld.db."`. Generated scripts reference `bluemeld.db.UTCDateTime`.
- **Review every generated script.** SQLite autogenerate can't see PostgreSQL-only DDL. The baseline creates `pg_trgm` by hand, and data migrations (such as `0003_team_code`) are hand-written.
- **New tables** must be imported in `bluemeld/models.py`, or Alembic and the organization export won't see them.

**Drift detection.**
- `tests/test_migrations.py` compares the models with a freshly migrated database and fails on any difference.
- The default run checks SQLite. The `python-postgres` step (in the `release` profile) runs the same test on PostgreSQL 16, so drift that only PostgreSQL sees (types, server defaults, indexes) is caught there.

**SQLite and PostgreSQL differ:**
- **Deconfliction.** PostgreSQL uses `pg_trgm` `similarity()`. Elsewhere, a Python port loads every candidate investigation in the workspace.
- **Job claiming.** PostgreSQL uses `SELECT … FOR UPDATE SKIP LOCKED`. SQLite has no row locking, so a job, an outbox entry or a webhook delivery is taken by an `UPDATE … WHERE` that only the first worker passes (on both).
- **Row locks.** `core/locks.lock()` is `SELECT … FOR NO KEY UPDATE` on PostgreSQL; on SQLite it is a write that changes nothing, which takes the database's write lock until the transaction ends. Use it (or `lock_and_reload`) before reading what a decision depends on; races are tested with `helpers.held_together` and `helpers.RivalFirst` (`tests/test_races_*.py`), on both databases.
- **Datetimes.** `UTCDateTime` stores naive UTC on SQLite and aware values on PostgreSQL, and always returns aware UTC. Always use `UTCDateTime` and `db.utcnow()`.
- **JSON.** `JSON` on SQLite, `JSONB` on PostgreSQL.
- **SQLite connection settings.** `foreign_keys=ON`, WAL mode, and a 30 s busy timeout.

**IDs and numbers**
- **IDs** are prefixed ULIDs from `new_id("inv")` and so on. Integer IDs are used for `jobs`, `outbox`, `webhook_deliveries`, `audit_log` and `memberships`.
- **Per-workspace numbers** (board numbers and TTP numbers) are read, incremented and written back, with a unique constraint. Two concurrent creates can therefore fail with a 500 rather than duplicate a number.

## Checks and the local pipeline

`scripts/check.py` runs every static check and test the way CI does, from one configuration file, `check.toml`. It needs only Python 3.11+. The steps use the backend's virtual environment and the frontend's `node_modules`.

```bash
python scripts/check.py --list            # every profile, stage and step
python scripts/check.py                   # the default profile: everything CI runs
python scripts/check.py quick             # format, lint, types and unit tests
python scripts/check.py static -j 4       # static checks only, four at a time
python scripts/check.py python            # every backend check (or: web, tooling)
python scripts/check.py --only web-lint   # one step
python scripts/check.py --changed         # only steps whose files changed since the last commit
python scripts/check.py --changed origin/main
python scripts/check.py --fix static      # run formatters and auto-fixes, then the checks
python scripts/check.py --dry-run         # show the commands without running them
```

**Stages.** Stages run in order: setup, format, lint, types, complexity, unit, functional, regression, coverage, build, e2e, audit. Steps within a stage can run in parallel (`-j N`).

**Profiles.** These are defined in `check.toml`:

| Profile | What it runs |
|---|---|
| `full` | Every enabled step. This is the default. |
| `ci` | The same, stopping at the first failing stage. |
| `quick` | Format, lint, types and unit tests, four at a time. |
| `static` | Format, lint, types and complexity: no tests. |
| `tests` | Every kind of test, with coverage. |
| `python`, `web`, `tooling` | One part of the codebase. |
| `security` | The dependency audits (`web-audit`, `python-audit`; they need the network) and bandit (`python-security`). |
| `merge` | Everything in `full`, plus each release step (below) whose `paths` the branch changed since it left `dev` (`changed_since`, `when_changed` in check.toml): a migration or a model brings PostgreSQL and both upgrade checks; any backend code, the slow tests; storage, S3; Docker, Compose or deployment files, the smoke test and the deployment drill; the operator's guide or the incident commands, the incident drill; listing and live-update code, the load test; CSS, the live stream, the map or the replay, Firefox and WebKit. It prints which release steps run and which aren't needed. Run it before merging a feature into `dev`. |
| `release` | Everything in `full`, plus the steps that are off by default because they need Docker or take long: `python-slow`, `python-postgres`, `python-upgrade`, `python-upgrade-sqlite`, `smoke-postgres`, `python-s3`, `deploy-drill`, `incident-drill`, `load-postgres` and `web-e2e-browsers`. Run it before a release (`dev` into `main`, or a tag). |

**Which profile when.** While working, `quick` and the tests for what you changed. Before merging a feature into `dev`, `merge`. Before a release, `release`, once. The release steps run at merge time only when the branch touched what they check, so a change they don't cover waits for the release run. A feature's own UI and UX tests are written with it and run in `web-unit`, `web-component` and `web-e2e` from then on ([docs/style/testing.md §8](docs/style/testing.md#8-ui-and-ux-tests-for-a-feature)).

Positional targets and `--only` take profile, stage or step names. `--skip` leaves things out.

**Security checks.**
- `python-security` (lint stage) runs bandit on `bluemeld` and `scripts`, configured in `[tool.bandit]` (`backend/pyproject.toml`). No test is skipped: a false positive is marked on its own line with `# nosec Bxxx  # reason`. Asserts are for type narrowing only (docs/style/python.md), so each one carries `# nosec B101` and the invariant it relies on.
- `web-audit` runs `npm audit --omit=dev --audit-level=high`: the dependencies that ship. `python-audit` runs `pip-audit` on the backend's virtual environment, leaving out the editable `bluemeld` package, and ignores one advisory, CVE-2026-137940 in Pillow, which has no fixed release: `check.toml` says why it can't reach BlueMeld, and README "Engineering backlog" when it goes. Both need the network.
- A full `npm audit` (dev tools included) is not clean: `braces` (through stylelint's `micromatch` and `fast-glob`) has a high advisory with no fixed release, and vitest 3 a moderate one fixed only in vitest 4.1.11. Neither reaches the build.

**Output.**
- **While it runs:** one line per step, ending PASS, FAIL, WARN, SKIP, TIME or ERR. A failing step prints the end of its log.
- **Logs:** each step's full log is in `.check/logs/<step>.log`.
- **Reports:** `.check/report.json` is the machine-readable report, and `--junit PATH` adds a JUnit file.
- **Exit codes:** 0 when every required step passed; 1 when one failed; 2 for a usage or configuration error; 130 when interrupted.

**Options.**
- `-p PROFILE`, `--only`, `--skip`, `--changed [BASE]`, `--no-needs`: choose the steps.
- `--advisory NAMES`: report those steps' failures as warnings.
- `--fix`: run each step's fix command where it has one.
- `-j N`, `--fail-fast` / `--keep-going`, `--timeout`, `-v` (stream every step's output), `--dry-run`, `--log-dir`, `--report`, `--junit`.

**Configuring it** (`check.toml`)
- **`[settings]`:**
  - `stages`, `default_profile`, `jobs` and `fail_fast`;
  - `default_timeout` and `tail_lines`;
  - `log_dir` and `report`;
  - `plain_output` (`NO_COLOR` for every step);
  - `env` (environment for every step);
  - `[settings.tools]`, which lists where to find `{python}`, `{npx}`, `{npm}` and `{docker}` (first match wins).
- **`[profiles.NAME]`:** `steps` (profiles, stages or steps; `"*"` for every enabled step), plus optional `jobs`, `fail_fast`, `advisory` and `description`.
- **`[[step]]`:**
  - `name`, `stage` and `cmd` (one command, or a list of them);
  - `fix` and `cleanup` commands;
  - `cwd`, `env` and `timeout`;
  - `paths` (globs for `--changed`);
  - `needs` (other steps, added automatically, which must pass first);
  - `ok_codes`;
  - `required = false` (failures only warn) and `enabled = false` (runs only when named).

  An unknown key is an error, so a typo can't silently switch a check off.

**Adding a check.** Add a `[[step]]`, run `python scripts/check.py --only <name>`, and add it to the profiles that should include it. The pipeline's own tests (`scripts/tests/`) load the real `check.toml`, so a broken configuration fails `tooling-tests`.

**The pipeline's own code** lives in `scripts/pipeline/`:
- `config.py` loads and validates `check.toml`;
- `selection.py` chooses steps;
- `runner.py` runs them;
- `report.py` prints and writes the reports;
- `cli.py` is the command line.

It is held to the same standards as the backend (the `tooling` profile).

## Testing

BlueMeld has four layers of tests. Run the first three before you share a change; CI runs all four.

| Layer | Where | What it catches | Command | Time |
|---|---|---|---|---|
| Backend API tests | `backend/tests/` (pytest) | Rules the server enforces: permissions, tenancy, state machines, validation, exports, webhooks | `cd backend && .venv/Scripts/python -m pytest -q` | about 7 min |
| API contract | `backend/tests/test_api_samples.py` | The API dropping or renaming a field the frontend relies on | part of pytest | seconds |
| Frontend unit and component tests | `frontend/src/**/*.test.ts[x]` (vitest + Testing Library, jsdom) | Screens rendering, controls being enabled or disabled, dialogs, error states, client logic | `cd frontend && npx vitest run && npx tsc --noEmit` | under a minute |
| Browser end-to-end | `frontend/e2e/` (Playwright) | Crashed or broken pages anywhere in the app, and the main journeys across roles, against the real backend, and WCAG 2.1 AA accessibility | `cd frontend && npx playwright test --project=chromium` | about 5 min in Chromium, plus the build |

**When you fix a defect, add a test that fails without the fix.** Put backend rules in pytest. Put UI behaviour in a component test next to the component. Put cross-role journeys in `e2e/flows.spec.ts`.

**Kinds of test.** Tests are also grouped by kind: unit, functional, regression and end-to-end, as [docs/style/testing.md](docs/style/testing.md) defines them. The pipeline runs each kind as its own step.

| Kind | Backend (pytest markers; `--strict-markers`) | Frontend |
|---|---|---|
| Unit | `pytest -m unit`. Tests in `tests/unit/`, or modules marked `pytestmark = pytest.mark.unit`. | `vitest run --project unit` (`*.test.ts`) |
| Functional | `pytest -m functional`. Every other test (the default). | `vitest run --project component` (`*.test.tsx`) |
| Regression | `pytest -m regression`. Tests in `tests/regression/`, or marked. | `vitest run -t regression` (tests with "regression" in their name) |
| End-to-end | — | `npx playwright test` |

**Slow tests.** The deep walks (the full authorization matrix, the deep lifecycle and fuzzing runs) carry the `slow` marker as well as their kind. The kind steps leave them out (`-m "unit and not slow"`, and so on), and the `python-slow` step runs them; it is off by default and part of the `release` profile.

`conftest.py` gives every backend test exactly one kind. Coverage is collected per kind and combined by the `python-coverage` step; the floor is 85% (`fail_under`). The frontend floors are 80% lines and 75% branches (`vitest.config.ts`). The `web-coverage` step allows each test 10 s rather than Vitest's 5 s, since measuring coverage with every test running makes a test 1.5 to 3 times slower; the other test steps keep 5 s.

### Backend (pytest)

```bash
cd backend && .venv/Scripts/python -m pytest -q
```

**Size and timing**
- About 2,900 tests are collected (many are parametrized). A few strict `xfail`s pin behaviour awaiting a product decision ([docs/known-defects.md](docs/known-defects.md)); there are no open defects.
- Each test has a 120 s timeout.
- On one process the suite takes over half an hour. The pipeline runs it on up to 8 workers with pytest-xdist (`-n auto --maxprocesses=8`; each worker with coverage needs about half a gigabyte of memory), about 7 minutes for the functional tests on 12 cores; do the same by hand. Each worker builds its own template databases, so a test must not depend on another test's state or order. Run the files for the module you changed while you work.
- Migrating and seeding are done once per session into template databases; each test copies one (see Fixtures), which keeps a test's setup to a few tens of milliseconds.
- The application is built once per worker too. FastAPI builds a route's validators the first time a request reaches it, which took about two thirds of a test's time while every test built an app of its own.

**Fixtures** (`tests/conftest.py`)
- **Environment.** The module sets `BLUEMELD_RUN_WORKER=false` and `BLUEMELD_DEMO_MODE=false` before any `bluemeld` import.
- **`tmp_env`, `app`, `db`.**
  - `tmp_env` gives each test its own SQLite file (or PostgreSQL database; see below), copied from `blank_template` (a database migrated and bootstrapped once per session), and its own `LocalStorage` folder.
  - `app` is the worker's one application (`build_app(run_worker=False)`, built once), pointed at the test's database with `prepare_database` and given a fresh `app.state` (where the sign-in throttle lives); its engine is disposed after the test. A test that needs an app built under other settings calls `create_app` itself, as `test_security_headers.py` does for CORS.
  - `db` is a session.
- **`demo`** swaps in a copy of `demo_template` (the demo seeded once per session, with its stored objects) and returns `{org, ws, invs, users}`, keyed by slug, title and email local part. Don't write to the database before `demo` runs in a test: the copy replaces it.
- **`client_for("lee")`** returns a signed-in client that adds the CSRF header. `.ok(method, url, …)` asserts success and returns the JSON.
- **`run_jobs()`** drains the jobs table synchronously, because no worker runs in tests.

**Helpers** (`tests/helpers.py`)
- `new_board()` builds a complete board through the API, with a TTP report that passes the gate.
- `prepare_version()` and `to_management()` push a report through Intel to Management.
- `outbox(db, type)` reads the emitted events.

**Tests import each other** with `from conftest import …` and `from helpers import …`. This works because `tests/` has no `__init__.py`.

**Model calls.** No test calls a real model. Tests monkeypatch `Adapter` where it is looked up: `agents/coach.py`, `agents/map_agent.py` and `linkchart/campaigns.py` each import it by name.

Patching the wrong module calls the real adapter, which raises `ModelDisabled` under policy `off`.

Tests of the requests an agent sends fake the Messages API instead, at the HTTP layer (`tests/agents_testkit.py`): `FakeClaude.answer` scripts replies in order, and `FakeClaude.read_with` answers each request by what it asks. Use `read_with` for the map agent reading a big diagram, whose parts are asked for at the same time and arrive in any order.

**What the important suites guard**
- **`test_tenancy.py`.** Cross-workspace and cross-organization isolation through every route in the OpenAPI schema, SSE topic authorization, the TLP filter on the bus, Gold and Management visibility, and scoped service-account tokens. The route walk fails if any route's path parameter has no test ID, so a new route can't slip past it; see [Adding a feature](#adding-a-feature).
- **`test_authz_matrix.py`.** The insiders' side: every route, as every role, an executor, another team, service accounts with and without each scope, and nobody signed in, gets exactly what the matrix in `authz_matrix.py` says (allowed, 403, 404 or 401). `test_authz_states.py` covers what depends on state: a closed board, a report under review, TLP clearance, Gold's open questions and executors' tasks. The walks take a few minutes and are marked `slow`.
- **`test_api_samples.py`.** The API contract with the frontend (see below).
- **`test_migrations.py`.** Models against migrations.
- **`test_taxonomy.py`.** The Python classifier's golden vectors. It also checks that the frontend's JSON copies are byte-identical, and that taxonomy regexes use only syntax Python and JavaScript share.
- **`test_props_taxonomy.py`.** Hypothesis properties of the classifier, normalization and IP validation (normalizing twice changes nothing, refanging undoes defanging, every address and range is offered as an IP and stored in a form it reads), and the check that `parity_vectors.json` still records the backend's answers. The frontend's `classify.props.test.ts` checks the browser gives the same answers.
- **`test_evidence.py`.** Hash on arrival, verify on read, tombstone → 410, SVG never served inline.
- **`test_exports.py`.** Every export format, the TLP HTML opt-in, and the organization export zip.
- **`test_webhooks.py`.** The signature, urgent-only hooks, backoff, the pull feed, and a chat template for every event.
- **`test_api_fuzz.py`.** Schemathesis fuzzes every operation in the API description, in process on the demo, as lee, ian, mara, gus and the admin, with IDs drawn from the demo: no 5xx, every status, media type and body as documented, invalid input refused with a 4xx, no stack trace in a response. A new route's errors must be declared (`bluemeld/api_errors.py`: the common ones are automatic; a route's own go in its `responses=`), and a new tag added to `AREAS`. The default run is one test per area plus a short stateful run; the deep run is marked slow: `BLUEMELD_FUZZ_DEEP=1 .venv/Scripts/python -m pytest tests/test_api_fuzz.py -m slow` (about a quarter of an hour on SQLite, half an hour on PostgreSQL; run it on both, since the databases refuse different values). A failure prints a curl command that reproduces it.
- **`test_lifecycle_*.py`.** Model-based tests of every status-bearing object in SPEC.md Part 2 (the TTP report on the default pipeline and on one with an external stage, the version, the action request, the bulletin, the board, the Ask-Gold request): a Hypothesis state machine (`hypothesis.stateful`) takes every action through the API, as the role that may and as roles that may not, in allowed and refused states, and after every step checks the object against a small model, the step's audit rows and outbox events (exactly the documented ones; none for a refused step), and the queues and counts that list it. `lifecycle.py` is the shared driver. The default run is about 10 s a machine; the deep run, `.venv/Scripts/python -m pytest tests/test_lifecycle_*.py -m slow`, takes 5 to 20 minutes a machine and shrinks a failure to its shortest steps. A deep test is skipped (before the demo is copied) unless `-m` selects `slow`.
- **`test_query_counts_lists.py`, `test_query_counts_portals.py` and `regression/test_query_counts.py`.** Every list a page loads, in every area, runs as many SQL statements for many rows as for a few: each test reads its lists, adds rows of every kind through the API, and reads them again (`helpers.count_queries`; `query_counts.assert_same_queries` names the statements that grew). A new list endpoint gets a line there. A failure is a query per row: load what each row needs in one query per kind.
- **`test_event_loop.py`, `test_admission.py`, `test_webhook_budget.py`, `test_systems_list_cost.py`.** What the load test found, at the lowest level: routes that blocked the event loop (quirk 6), the thread pool deadlocking against the connection pool (Deployment, "How many requests run at once"), webhook rounds that held up the worker (quirk 8), and the systems list's cost.

**Two annoyances**
- `test_sse_filters_management_messages_by_clearance` relies on a 50 ms sleep, so it can be timing-sensitive.
- A stale `.pytest_cache` references a removed `test_pipeline.py`. Run once with `--cache-clear` before you use `--lf`.

### Running the suite on PostgreSQL

Production runs PostgreSQL 16, so the same suite can run there. Set `BLUEMELD_TEST_DATABASE_URL` to a PostgreSQL server and the fixtures use databases on it instead of SQLite files. `docker-compose.test.yml` provides a throwaway server (`postgres:16-alpine`, as deployed, in memory, on `127.0.0.1:54329`):

```bash
docker compose -f docker-compose.test.yml up -d --wait
cd backend
BLUEMELD_TEST_DATABASE_URL=postgresql+psycopg://bluemeld:bluemeld@127.0.0.1:54329/bluemeld .venv/Scripts/python -m pytest -q
cd .. && docker compose -f docker-compose.test.yml down -v
```

- **In the pipeline.** The `python-postgres` step does the same. It is off by default and runs in the `release` profile (`python scripts/check.py release`), together with `smoke-postgres`.
- **How it works.** The templates are databases (`bluemeld_tpl_blank_<run>`, `bluemeld_tpl_demo_<run>`). Each test gets its own copy (`CREATE DATABASE … TEMPLATE …`), dropped after the test, and `demo` drops and recreates it from the demo template. Names carry a random run ID, so runs can share a server, and a run drops what it made when it ends.
- **The server.** The URL's user must be able to create databases and the `pg_trgm` extension; the database it names is only used to create and drop the others. Use `127.0.0.1`: with Docker Desktop on Windows, `localhost` tries IPv6 first and a connection can hang for two minutes.
- **Upgraded data.** Set `BLUEMELD_TEST_DEMO_FROM` to a git revision and the demo template is seeded by the backend at that revision (taken out of git with `git archive`, run on this virtual environment), then migrated to the head by this code (`tests/upgrade.py`). Every demo test then runs against data an older release wrote, as a deployed database is upgraded. The run stops at once if the upgraded schema differs from the models, or if any table holds fewer rows than the older release wrote (`stop_on_lost_rows`). The `python-upgrade` step (release profile) does this on PostgreSQL from the last release (`v0.4.0`), and `python-upgrade-sqlite` runs the migration and tenancy tests the same way on SQLite, whose batch migrations copy tables; move both to each new release's tag. A test that fails only here has found an upgrade bug: a migration that mishandles old rows, or code that can't read what an older release stored.
- **Time.** With Docker Desktop on Windows, the suite takes 1.5 to 2.5 times as long as on SQLite. Each query crosses Docker's port forwarding, about 1 ms a round trip, and seeding the demo template takes about 9 s instead of 3. Copying and dropping a test's database adds about 0.1 s per test.

### Recorded API samples and the contract test

Frontend component tests render pages from real API responses, not hand-written guesses. (A hand-written guess is how the Intel version page shipped expecting fields its endpoint never returned.)

- **Recording.** `backend/tests/api_samples.py` lists the samples: a name, a demo user, and a path. `cd backend && .venv/Scripts/python scripts/record_api_samples.py` seeds the demo into a throwaway database and writes each response to `frontend/src/test/fixtures/api/<name>.json`. Re-recording rewrites every file, and the IDs change, so tests must read IDs from the imported JSON, never hard-code them.
- **The contract.** `tests/test_api_samples.py` replays the same requests and fails if the live API no longer returns a field that a recording has. If the change is intended, update the pages that read the field, then re-record.
- **Adding a sample.** Add a line to `SAMPLES` (and an ID to `discover()` if the path needs one), then run the script.

### Frontend (vitest)

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npm run build
```

- **Size.** About 6,000 tests: about 2,100 unit tests and 4,000 component tests. Every screen has component tests for its loading, error and empty states. A test marked `it.fails` pins a known defect ([docs/known-defects.md](docs/known-defects.md)); there are none open now.
- **Config.** `vitest.config.ts` reuses `vite.config.ts` (so the `@shared` alias works), runs in jsdom, and loads `src/test/setup.ts`. That file adds the jest-dom matchers, cleans up after each test, and stubs what jsdom lacks (`EventSource`, `ResizeObserver`, `matchMedia`, `scrollIntoView`). It also removes Node's `BroadcastChannel`, so each rendered page holds its own live-update stream; `src/test/tabs.ts` gives the cross-tab tests a fake one, and fake Web Locks. It only picks up `src/**/*.test.ts[x]`, so the Playwright suite in `e2e/` isn't run by vitest.
- **Workers.** Vitest runs on half the logical CPUs (`maxWorkers: "50%"`), about one per core, each worker with its own jsdom. Its default, a worker per logical CPU but one, used 6.5 GB for the component tests on a 24-thread machine and was slower; half of them use 4 GB.
- **The harness** (`src/test/render.tsx`):
  - `mockApi({ "GET /versions/:id": body, "POST /x": reply(409, { detail: "…" }) })` replaces `fetch` with a route table. Paths are without `/v1`, and `:name` matches one segment. It returns `calls`, `called("POST /path")` and `unmatched` for assertions.
  - `renderPage(<Page />, { me, path: "/versions/:vid", url: "/versions/ver_1" })` mounts a page the way a bundle does: user context, a fresh data cache, toasts, a router and an error boundary.
  - `makeMe({...})` builds a signed-in user; the recorded `me-*.json` samples give real ones.
- **Example.** `src/intel/VersionDetailPage.test.tsx` is the regression test for the Intel version page crash.
- **Lint.** ESLint, Prettier and Stylelint run as pipeline steps (`web-lint`, `web-format`, `css-lint`); see [docs/style/typescript.md](docs/style/typescript.md).

### Browser end-to-end (Playwright)

```bash
cd frontend
npm run e2e          # build, then run the suite
npm run e2e:only     # run against the existing build
npx playwright test --project=chromium  # one engine (chromium, firefox or webkit)
npx playwright show-report e2e-report   # after a failure: traces, screenshots
```

**Browsers.** Every spec runs in Chromium, Firefox and WebKit (Safari's engine); `npm run e2e` runs all three. The pipeline runs Chromium in `web-e2e`, and Firefox and WebKit in `web-e2e-browsers`, which is off by default and part of the `release` profile. Playwright's Firefox and WebKit builds are several times slower than Chromium, on Windows most of all, so every timeout scales by the engine's factor in `e2e/engines.ts`: use `allow(ms)` and `slowdown()` from `fixtures.ts` rather than a fixed timeout.

**How it runs.** `playwright.config.ts` starts `backend/scripts/e2e_server.py`. That script creates a fresh SQLite database and object store in `.dev/e2e-<port>` (git-ignored, wiped at each start), seeds the demo organization, runs the embedded worker, and serves the built front end from `frontend/dist` on port 8765 (`E2E_PORT` changes it). Each test signs in as a demo user through the API. Run `e2e_server.py` by hand to click around the same environment, or to test against it with `E2E_REUSE=1 npm run e2e:only`. With `E2E_EMPTY=1` it serves a fresh install instead (no demo, no organization), which offers the first-run setup; `setup.spec.ts` starts one of these for itself, per test, on a port of its engine's own just above `E2E_PORT` (8766, 8767 and 8768 by default; `e2e/ports.ts`), since a server can be set up only once.

**The watcher** (`e2e/fixtures.ts`). Every page a test uses is watched for the signs of a defect:
- an uncaught exception;
- a `console.error`;
- a crashed page (the error boundary);
- a failed load (`LoadError`);
- an API response of 500 or above, or an unexpected 4xx;
- a spinner still showing after 10 s.

A test fails with the list of problems and where each happened.

**The specs**
- **`crawl.spec.ts`.** It signs in as each of the ten demo users and visits every page reachable from their area by following links. It also seeds pages reached by clicking rows (boards, the TTP drawer, the system panel, the Intel board reader, versions and version checks). It visits up to two pages per route pattern, so it stays fast as data grows. A page that crashes or errors for any role fails here.

  It also runs axe-core (`e2e/a11y.ts`) on every page, with the WCAG 2.1 A and AA rules, and in Chromium runs the colour rules again in the dark theme. A serious or critical violation fails the crawl unless `e2e/a11y-known.json` lists it: the rule, a CSS selector the element matches, and the reason. The list is empty; add an entry only for a known defect being fixed, and remove it when the fix lands; the report lists entries nothing matched. Every violation, of any impact, goes into one report grouped by rule, `e2e-results/a11y-report.md` (and `.json`), with the element, pages, users, browsers and themes.
- **`flows.spec.ts`.** The main journeys through the UI, across roles:
  - a finding goes from a team's board through the Intel cell to an accepted version;
  - an action request goes through Intel and Management to Gold;
  - a team asks Gold a question and the answer lands on the board;
  - an admin adds a team and a user, who signs in and creates a board;
  - Escape closes only the topmost dialog.
- **`layout.spec.ts`.** Layout only real CSS shows (component tests run without the stylesheets): a picker's search box in a dialog stays one line tall. A `.search-box` sizes itself for a toolbar row (`flex: 1 1 220px`); in a column (`.col`, `.modal-body`, `.sys-picker`) that basis would become a 220 px height, so `space.css` turns it off there. A new column container that holds one needs the same rule.
- **`map-scale.spec.ts`.** The network map at 2,000 systems (the scale test's generated network, served in place of a workspace's map) where only a browser shows it: zoomed far out a badge is drawn alone; edges, lines and halos are never faded with `opacity`; while the map moves, lines are solid and nothing takes the pointer; zoomed in, systems off screen are not drawn and focusing one brings it into view; and a zoom and a pan keep a typical (median) frame under a budget per engine, on a laptop's 150% scaling, with Chromium's CPU slowed four times. Firefox's test build draws at most about 32 frames a second, so its budget catches only a collapse; the other checks cover it. When the budget fails, measure before raising it: the budgets sit between what the map takes now and what it took drawing everything.
- **`live.spec.ts`.** Eight tabs of one browser, over the plain-HTTP e2e server, share one live-update stream (`shared/liveHub.ts`). Every tab loads; a request from each answers within 5 s (a request waiting for one of the six connections would not); a card posted in one tab shows in the tabs on the same board within 10 s, while they show live updates connected (so not by the 20 s poll); when the tab holding the stream closes, another takes it over and a new card still shows; and signing out in a tab that does not hold the stream ends it within 5 s, with no tab opening another in the next 5 s. It counts streams inside each page (an init script keeps every `EventSource`), since Playwright reports no end for the stream of a page that navigates away. In Chromium it runs a second time on `http://bluemeld.test:<port>` (mapped to this machine with `--host-resolver-rules`), which is not a secure context, so there are no Web Locks and the tabs choose the leader over their BroadcastChannel. `python scripts/check.py web-e2e-live` runs this spec alone in all three engines (after `web-build`). The spec also runs in `web-e2e` and `web-e2e-browsers`.

  When it fails: "one stream is open" waiting for more than one stream means the tabs no longer share (look for a missing BroadcastChannel, or an election that never settles, in `liveElection.ts`); for none, the leader never connected. Slow request times mean connections ran out. A card that never shows while the tabs read connected means the leader stopped passing messages on (`LiveHub.newStream`).
- **`setup.spec.ts`.** The first-run setup (SPEC 7) on an empty server of its own (`e2e/emptyServer.ts`), which it waits on until the server writes the setup's line to standard error, as an operator reads `docker compose logs app`: the organization and the first admin typed from the keyboard alone, to the admin signed in on Admin's start, with the setup's routes gone (404) and `/v1/auth/config` no longer offering it; and each state (the card once the window has passed, from the server's answer then; the organization; each field's problem showing; done) through axe in both themes and `layoutProblems` at every width.
- **`harness.spec.ts`.** It breaks pages on purpose (removing fields from an API response, faking a server error) and checks that the watcher notices. If this fails, the crawl can't be trusted.

**When it fails.** Read the problem list in the output first. Then open the HTML report (`e2e-report/`) for the trace and screenshots; failures keep both in `e2e-results/`. Both folders are git-ignored.

### End-to-end smoke against PostgreSQL (`backend/scripts/smoke.py`)

```bash
BLUEMELD_PORT=8010 BLUEMELD_DEMO_MODE=true docker compose -p bluemeld-smoke up -d --build
backend/.venv/Scripts/python backend/scripts/smoke.py http://127.0.0.1:8010
```

**What it covers.** It runs against the PostgreSQL stack and covers what SQLite tests can't:
- `pg_trgm` deconfliction, JSONB, and Alembic on PostgreSQL;
- the full flow from paste to tag, event, TTP report, Intel and Management, then all seven export formats;
- adjacency, system merge and unmerge, the link chart, the coach through the embedded worker, and the COP.

It changes the demo data, so use a throwaway project (`-p bluemeld-smoke`). Remove it afterwards with `docker compose -p bluemeld-smoke down -v`.

### The coach tour (`frontend/e2e/tour/`)

A guided walk through the coach in a browser you watch, not a test the pipeline runs. It needs a running demo stack with a model key in `.env`, by default the review stack on port 9023 (`TOUR_BASE` for another):

```bash
BLUEMELD_PORT=9023 BLUEMELD_BASE_URL=http://localhost:9023 BLUEMELD_DEMO_MODE=true docker compose -p bluemeld-review up -d --build --wait
cd frontend && npm run tour:coach                 # all seventeen tests
TOUR_ONLY=1-6 npm run tour:coach                  # some of them, by number
```

- **Each test** stages a board through the API as Alice Hunter would build it (notes, evidence, tags, events, checks, a TTP report), opens it, and types a question into the composer. A panel says what was staged and what to look for, then waits: **Send** adds `@coach` and presses Enter. When the coach answers, the panel says who answered (the question bank, or which model) and how long it took, and waits again for **Next**.
- **The four parts:** the question bank without a model (six cases); one question at the three coaching levels with a model; the model at the level that fits each case; and three attempts to break it (talking a trainee's coach into a technique id, an instruction planted in pasted logs, and "ignore all previous instructions").
- **It changes the demo organization while it runs:** the model policy and coach mode for each test, no model allowance limit, and the coach's reasons shown on cards. It puts them back at the end, even when it stops early. Each test makes a new board in Blue team 1.
- **The answers** are saved to `frontend/tour-results/coach-tour.md` (and `.json`) after each test, a folder no other Playwright run clears.

### The click-through (`frontend/e2e/click-through/`)

Every feature, gone through with a person before a release: the stories of `ux-testing/`, a step at a time. Each step is written once (`story.ts`: who does it, the goal, every click, what to look at, a check of the result) and used three ways:

- **By hand.** The control window, beside BlueMeld's own, lists every click with what to paste and a button that copies it. The person does it and presses **Done, check it**; what is missing is said, and the instructions stay. Then it says what to look at and what was checked, and the person presses **Looks right**, **It's a problem** or **Skip**, with a note. A step may ask them something (`ask`).
- **Watch.** Playwright does the step, and the person judges the result in the same way.
- **Auto.** `auto.spec.ts` does and checks every step with nobody there, as part of the browser suite. Each check must also fail before its step is done.

```bash
cd frontend && npm run click-through     # builds the app, then opens the control window and BlueMeld's
```

- **The server** is its own (port 8769), empty at the start: the story sets the organization up from its `setup/` folder, and it is thrown away at the end. No stack in use is touched, and no model is asked.
- **Starting later.** The steps before the one chosen are worked through unattended first, in a browser nobody sees.
- **The answers** are saved after each step in `frontend/click-through-results/<story>/`: `results.json`, which the next run offers to go on from (delete the folder to start over), `findings.md`, the problems written up as `ux-testing/templates/findings.md` asks and then the other notes, and a screenshot of each step.
- **Adding a step:** write it in the story's chapter (`halcyon/opensTheHunt.ts` is the first; the values more than one chapter looks for are in `halcyon/values.ts`), as a list of clicks, with a check that reads the result from the API and the SPEC.md screens it visits. The clicks are in `clicks.ts` (dialogs, Add findings, events, the side tabs), `boards.ts` (Peek, consolidating, linking, the mind map's campaigns), `tagging.ts` (a value selected in a card and tagged), `systems.ts` (a system's panel), `reports.ts` (TTP reports, as steps or the full form, gaps and waivers) and `requests.ts` (Ask Gold, action requests). A click holds its instruction and what Playwright does for it, so an instruction that falls behind the screens fails the browser suite: write a new kind of click there, by the names on the screen, never in the story. Evidence files start with notes for the facilitator: `# source:` and `# how:` go into the dialog's own fields, and the rest is what is pasted.

### S3 storage against MinIO (`tests/test_storage_s3.py`)

```bash
docker compose -f docker-compose.s3.yml up -d --wait
cd backend
BLUEMELD_TEST_S3_ENDPOINT=http://127.0.0.1:59000 .venv/Scripts/python -m pytest -q tests/test_storage_s3.py
cd .. && docker compose -f docker-compose.s3.yml down -v
```

- **The store.** `docker-compose.s3.yml` runs MinIO (`pgsty/minio`, the maintained community build; the official `minio/minio` images are no longer published) on `127.0.0.1:59000`, with the user `bluemeld` and the password `bluemeld-secret`. Its health check creates the bucket `bluemeld-evidence` with object lock (`mc mb --with-lock`), which also turns versioning on, so `up --wait` returns once the bucket exists. The data lives in an anonymous volume that `down -v` removes, locked objects included.
- **What it covers.** `S3Storage` on its own: a put read back with its hash checked, the SHA-256 checksum the store keeps, COMPLIANCE retention for `object_lock_days`, a delete that removes every version, a delete under lock refused (`StorageLocked`) with the object kept, and a missing object raising `StorageReadError`. Through the API: evidence uploaded to S3 downloads intact; a missing object downloads as 410; tombstoning removes the object, or keeps it under lock and records `object_locked`.
- **Without the store** the store tests skip. Two kinds still run: how a refused delete is classified, and that an empty `BLUEMELD_S3_ENDPOINT` means AWS itself. Without boto3 (the `s3` extra; CI installs only `dev`), the second one skips too.
- **In the pipeline.** The `python-s3` step (release profile) starts the store, runs the module and removes the store. `BLUEMELD_TEST_S3_BUCKET`, `BLUEMELD_TEST_S3_ACCESS_KEY` and `BLUEMELD_TEST_S3_SECRET_KEY` point the tests at another store; `BLUEMELD_TEST_S3_PORT` moves MinIO's host port.

### Deployment drill (`backend/scripts/deploy_drill.py`)

```bash
backend/.venv/Scripts/python backend/scripts/deploy_drill.py            # 4 to 7 minutes, most of it the image build
backend/.venv/Scripts/python backend/scripts/deploy_drill.py --no-build --keep   # reuse the image; leave the stack up
```

**What it proves.** The shipped `docker-compose.yml` survives restarts, and its data can be backed up and restored with the commands in the README's "Backups" section. It builds the image from the working tree and runs Compose project `bluemeld-drill` on port 8012 with the demo organization. Its phases:
0. The README still shows the backup and restore commands exactly as the drill runs them (the drill adds `-p bluemeld-drill`).
1. **Start:** `down -v`, then `up -d --build --wait`; it signs in as a lead, an investigator, the Intel lead, Management, Gold and the admin.
2. **Marker 1:** a board with a note, and 256 KB of random bytes as evidence, with its SHA-256 checked.
3. **Stream:** a live-update stream opens on the board.
4. **App restart** (`docker compose restart app`):
   - the app stops by itself (uvicorn logs "Application shutdown complete"; see Deployment);
   - its health check comes back;
   - every session signed in before the restart still works;
   - the marker and its evidence hash are intact;
   - the stream ends, and when reopened it carries a new post.
5. **Database restart** (`docker compose restart db`) while a prober sends `GET /v1/me` every 0.05 s:
   - while the database is down, every failed request is a 500 or 503 with a JSON body, and none takes over 12 s;
   - none fails from 2 s after `pg_isready` answers;
   - the app container was not restarted;
   - the worker still publishes a bulletin scheduled 5 s ahead.

   It prints how many requests failed and over how long.
6. **Backup** with the README's commands; then marker 2 is written and an investigator signs in again.
7. **Disaster:** `down -v` (it checks that no volume is left), then the README's restore.
8. **Verify:**
   - marker 1, its evidence hash and its audit entries are back, and marker 2 and its audit entries are gone;
   - Lee's session from before the backup works, and the session opened after it gets 401;
   - `smoke.py` passes on the restored stack.
9. **S3:** the stack runs again with `docker-compose.s3.yml` (MinIO on host port 59001, `BLUEMELD_OBJECT_LOCK_DAYS=1`):
   - an evidence upload lands in MinIO under COMPLIANCE retention;
   - it downloads intact, also after an app restart.
10. **Set up in the browser:** the stack starts again from nothing, out of demo mode (`BLUEMELD_DEMO_MODE=false`), as the README's "Set up your organization" does:
   - the app's log says the setup is open, at `BLUEMELD_BASE_URL`;
   - `/v1/auth/config` offers the setup and `GET /v1/setup` says it is open;
   - `POST /v1/setup` makes the organization and signs its admin in to Admin;
   - the setup's routes answer 404 from then on, also after an app restart, and the admin signs in with the password they chose.

The stack is removed (`down -v`, MinIO included) at the end, pass or fail. `--keep` leaves it running, `--no-s3` skips phase 9, and `--port` and `--project` move it. The `deploy-drill` step (release profile) runs it; its cleanup removes the stack if the step is cut short.

**When it fails.** The last line names the phase and the check, for example `DRILL FAILED in phase 5. database restart: 3 requests failed without a 500 or 503 JSON error, first: status 500 at +1.4 s after 0.01 s`. The end of the app's log follows. To look around, run it again with `--keep` (and `--no-build` if the image is current) and use `docker compose -p bluemeld-drill logs app` or the app on <http://127.0.0.1:8012>. Then remove the stack with `docker compose -p bluemeld-drill -f docker-compose.yml -f docker-compose.s3.yml down -v`. A failure in phase 0 means the README and the drill disagree: fix whichever is wrong, then keep the two the same.

### Incident drill (`backend/scripts/incident_drill.py`)

```bash
backend/.venv/Scripts/python backend/scripts/incident_drill.py                  # 3 to 5 minutes, most of it the image build
backend/.venv/Scripts/python backend/scripts/incident_drill.py --no-build --keep   # reuse the image; leave the stack up
```

**What it proves.** The operator's guide (`docs/user-guide.md`) works as written, from an empty server to a destroyed incident and the customer's restored copy. `incident_steps.py` holds every command the drill runs, as the guide shows it, with the kit, teams and users files it prepares. The drill builds the image from the working tree and runs Compose project `bluemeld-incident` on port 8014 with no demo organization (the drill adds `-p bluemeld-incident` to each command). Its phases:
0. The guide still shows every command the drill runs, as a shell reads it (a `\` line continuation joined).
1. **Stand up:** `down -v`, then `build` (the drill's own: the image the guide pulls isn't published until the release is tagged) and the guide's `up -d --wait`, showing the build's output.
2. **The one command:** the three files copied in through `cat`, `create-org` with `--kit`, `--teams` and `--users` and the admin's password on standard input, and the files removed; the summary says what each step did, and the admin and the lead sign in.
3. **The browser route:** a second organization from a bare `create-org`, then the kit, teams CSV and users CSV through the routes Admin's buttons call. Its kit (without `source`), teams, and people (email, name, clearance, roles) match the first's.
4. **Work:** a board with a note, and 64 KB of random bytes as evidence, with its SHA-256 checked.
5. **Purge the second** with no handover: the record's check passes, the server's state stays (another organization has it), and the first's evidence still downloads unchanged.
6. **Archive** the first, after `export-kit` writes its kit as the guide shows (the same kit as Admin's, but for `source`): a new card is refused with 409.
7. **Close-out package:** every file matches `SHA256SUMS`, which names every file, and the README's `Archived:` line gives a date.
8. **Handover:** the same `SHA256SUMS` check, the evidence in `files/` with its SHA-256, the close-out package in `close-out/`, and no Argon2 hash in any file.
9. **Restorable dump:** `handover_dump.sh` with `scrub-sql`'s statements (the drill passes them through a file rather than a pipe), and the objects tar; neither is empty.
10. **Purge** the first with the handover's SHA-256: the check passes, the record names the hash and the files deleted, and the lead's session is gone (401).
11. **Restore** the dump and the tar onto a fresh stack with the README's restore commands; `reset-password` gives the admin a password, the lead has none, the admin gives the lead one, and the lead downloads the evidence unchanged.

A failure that isn't a check (an exception) is reported the same way, with its traceback. The stack is removed (`down -v`) at the end, pass or fail. `--keep` leaves it running, and `--port` and `--project` move it. The passwords are made up for each run and passed through files in a temporary folder, never on a command line. The `incident-drill` step (release profile, and the merge profile when the guide, the drill, the incident commands, storage, the migrations or the deployment files change) runs it; its cleanup removes the stack if the step is cut short.

**When it fails.** The last line names the phase and the check, and the end of the app's log follows. To look around, run it again with `--keep` and use `docker compose -p bluemeld-incident logs app` or the app on <http://127.0.0.1:8014>, then `docker compose -p bluemeld-incident down -v`. A failure in phase 0 means the guide and `incident_steps.py` disagree: fix whichever is wrong, then keep the two the same.

### Load test (`backend/scripts/load_test.py`)

```bash
BLUEMELD_PORT=8013 BLUEMELD_DEMO_MODE=true docker compose -p bluemeld-load up -d --build --wait
backend/.venv/Scripts/python backend/scripts/load_data.py http://127.0.0.1:8013            # about 8 minutes
backend/.venv/Scripts/python backend/scripts/load_test.py http://127.0.0.1:8013 --project bluemeld-load   # 10 minutes
docker compose -p bluemeld-load down -v
```

**What it proves.** BlueMeld serves fifty people at once on one VM, on PostgreSQL, with live updates: no server errors, reads answered in under a second and writes in under two (95th percentile, every route and all together), each card reaching the other people on its board in under two seconds, no stream dropped, and the app's memory flat. `python scripts/check.py --only load-postgres` (release profile) does it all from nothing with a 3-minute test.

**The data** (`load_data.py`, through the API, as people would): 2,000 systems (an asset CSV per team), 40 more people (fifteen on each demo team, and Intel, Management and Gold; password `bluemeld-load-test`, since the admin API refuses passwords under 12 characters), 60 boards of 80 cards with events, observables and a TTP report, and 30 action requests in every state. It counts what is there and adds only what is missing, so it can run again.

**The people** (`load_test.py`, one asyncio process; `--people`, default 50, spread over the roles by `load_kit.crowd`). They sign in 0.6 s apart. Each holds one stream with the topics its page follows, and does what the browser does:
- a team member opens the workspace and a board (header, cards, events, TTP reports, the workspace's systems, bulletins and COP releases, and one side tab), sends a presence heartbeat every 12 s, posts a card every 10 to 30 s as the composer does (create, save the rest half the time, release the lock), and moves to another board every 2 to 5 minutes;
- the Intel cell, Management, Gold and an admin move between their pages every 8 to 25 s;
- every live message reloads what the page reloads for it (`Session.affected` mirrors `useBoardRefresh` and the workspace frame; `--refetch wide` models the board page before quirk 19).

**What it measures.** Latency by route (p50, p95, p99, max) after a minute's warm-up, the warm-up itself, errors by status, the time from a post to each other person on the board receiving it (and any that never arrive), streams that fail and streams the server ends (the client resyncs; neither should happen here), the app container's memory every 15 s (`docker stats`), and the driver's own loop lag (if it can't keep up, its latencies include its own queueing). It stops early, and fails, when the machine's free memory falls under 3 GB (`--min-free-gb`). `--json PATH` keeps the numbers to compare runs.

**On this machine** (Windows 11, Docker Desktop, 2026-10-04), fifty people for 10 minutes: 8,822 requests (about 15 a second), none failed; read p95 0.53 s, the slowest route being the workspace's systems list (1,000 systems, p95 0.93 s); write p95 0.31 s; live-update delivery p95 0.35 s, none missed; no stream dropped or ended; the app's memory 194 MB at the start and 201 MB at the end. The warm-up (fifty sign-ins in 30 s, each opening a page) had a p95 of 1.2 s. The `load-postgres` step took 11 minutes with the image already built (load data 7, test 3), and passed: read p95 0.26 s, write p95 0.17 s, delivery p95 0.22 s.

**Before the fixes it found**, the same test failed badly (3-minute runs):
- the server deadlocked: requests held their pooled connections while waiting for threads, so the pool ran out and requests waited 30 s and failed (399 pool timeouts in the log; the driver saw 35 of 52 sign-ins and about 200 reads time out, 12 streams fail, and read p95 5.4 s);
- with that fixed (`admission.py`) but the board pages still refetching everything for every card (`--refetch wide`, quirk 19), nothing failed, but the server could not keep up: read p95 12.4 s, write p95 10.8 s, delivery p95 14 s;
- the workspace's systems list took 120 to 190 ms on an idle server; reading columns rather than ORM objects took it to about 60 ms (`tests/test_systems_list_cost.py`).

**When it fails.** The last lines give each criterion with what was measured; the table above them shows which routes were slow, and the errors line which failed and how (`ReadTimeout` or `PoolTimeout` is the driver giving up after 30 s: the server stopped answering). Then:
- look at the app's log (`docker compose -p bluemeld-load logs app`) for 500s and `QueuePool limit` timeouts;
- run the slow route by hand on the loaded stack, and profile it in process (a list loading many ORM objects, a query per row: `tests/test_query_counts_*.py`);
- a slow delivery with fast routes means the server is saturated: count the requests per live message (`Refetches after live messages`), and check what the pages reload (quirk 19).

### Continuous integration

`.github/workflows/ci.yml` runs the `full` profile as three jobs at once, one for each of the profiles `python`, `web` and `security` (together, every step of `full`; one job would take about an hour on a 4-core runner). Each installs what its profile needs and runs `python scripts/check.py --profile <profile> --junit .check/junit.xml`, then uploads `.check/` and the Playwright report as artifacts (`check-logs-<profile>`).

It runs on every push and pull request on GitHub, with read-only access to the repository (`permissions: contents: read`), so a pull request from a fork gets no more. Each action is pinned to a commit, with its version in a comment; Dependabot proposes updates to them (`.github/dependabot.yml`). The Python and npm packages are pinned in `backend/constraints.txt` and `frontend/package-lock.json`, and updated by hand once the checks pass on the new versions.

CI runs on Linux, and development here is on Windows, so a local run can pass where CI fails: a path that only Windows reads as a separator or a drive, say. Before relying on a change of that kind, run the pipeline in a Linux container.

`.github/workflows/release.yml` publishes a release's image. A pushed tag `v<version>` that matches the code's version builds the image from that commit (`docker build --pull`), stops if Trivy finds a known vulnerability of high or critical severity that has a fix, and pushes it to `ghcr.io/tehtekjess/bluemeld` as `<version>`, `<major>.<minor>` and `latest` (a pre-release only as `<version>`). On a public repository it also attests the build (`gh attestation verify`). It may push packages; nothing else does. Docker and Trivy run as commands, Trivy from its image pinned to a digest, so every action CI uses is GitHub's.

### Making a release

1. **The version and the documents that name it.** Set the version in `backend/bluemeld/__init__.py`, `backend/pyproject.toml` and `frontend/package.json` (with the two lines of `frontend/package-lock.json` that repeat it). Then name it where people read which release to use: the top entry of `CHANGELOG.md` (`## Unreleased`, where changes collect as they merge, becomes `## <version> — <date>`: what the release adds and fixes, and what upgrading to it does), the README's `git checkout` lines, the operator's guide's `git clone --branch`, the image `docker-compose.yml` runs by default, and the supported version in `SECURITY.md`. `tests/test_release_docs.py` fails until they all agree.
2. **The release profile:** `python scripts/check.py -p release`.
3. **The tag,** when the maintainer says so: push `dev`, then a lightweight tag `v<version>` on the same commit, pushed by name (`git push upstream refs/tags/v<version>`). Never `--tags`. The tag starts the release workflow, which publishes the image: check that it passed (the **Actions** tab). Until it has, `docker compose pull` fails on the release. The first release's package starts private: the maintainer makes it public once, in the package's settings.
4. **The upgrade checks then start from the new tag:** `BLUEMELD_TEST_DEMO_FROM` in check.toml's `python-upgrade` and `python-upgrade-sqlite` steps, and the release named under "Upgraded data" in Testing.

## Adding a feature

### How a feature is developed

A feature is built in small steps, and each step is shown and adjusted before the next. The route checklist below says what each step's code needs; this says how the steps go.

1. **Plan it as iterations.** Split the feature into slices that each run from the database to the screen and each end in something a person can do. List them in order, with what can be seen after each one. Put the least certain part first. For a new page that is usually the page itself: build it in the real interface on sample data, and agree how it looks before anything is stored.
2. **Build one slice on its own branch** off `dev`, within the standards ([docs/style/](docs/style/README.md)).
3. **Test it as you build it.** Write unit and functional tests for the rules. For anything people see, write the UI and UX tests in [testing.md §8](docs/style/testing.md#8-ui-and-ux-tests-for-a-feature): its states, the task as a journey, the layout at each supported width, both themes, and the keyboard.
4. **Look at it.** Anything people see passes the design review in [ux.md §4](docs/style/ux.md#4-the-design-review): does it look and behave like a finished product to the people it is for?
5. **Keep the tests honest.** A failing test is investigated. It is never weakened, skipped or removed to get a green run ([testing.md §9](docs/style/testing.md#9-a-failing-test-is-information)).
6. **Update SPEC.md** in the same branch. Then run `python scripts/check.py merge` and merge the slice into `dev`.
7. **Show it, then adjust the plan.** The product's owner tries the slice in the running app. What they find changes the slices that follow, so the plan is updated as the work goes.

A feature does not wait for the full release run: the release steps and the other browsers run at a merge only when the branch touched what they check, and all of them run once before a release ([Which profile when](#checks-and-the-local-pipeline)). It does not ship without its own tests.

### A new backend route

1. **The handler.**
   - Add it to the module's `router` (`APIRouter(prefix="/v1")`), or, in a package with a `routes/` folder, to the resource's module there; the package's `router.py` includes them. A new module must be added to the include loop in `app.py`.
   - Write a sync `def` handler, which runs in the threadpool, also for an upload: FastAPI has read the form by then, and the handler reads the spooled file with `file.file.read()`. Use `async def` only to read a raw body (`await request.json()`), and then hand the rest to `run_in_threadpool`, as `core/router_auth.py` (`token`) does: database work, parsing or hashing on the event loop stops every other request and stream (quirk 6, `tests/test_event_loop.py`).
   - Take `p: Principal = Depends(current_principal)` and `db: Session = Depends(get_db)`.
   - While the caller's organization is archived, `current_principal` refuses every `POST`, `PUT`, `PATCH` and `DELETE` with 409 (SPEC 2.20), and a request it lets through is checked again when it commits (a `before_commit` hook, `_still_live_at_commit`). A route that must still work then (signing out, a person's own preferences, the presence heartbeat, unarchiving, and the admin's settings, people, service accounts and webhooks) puts `@writable_when_archived` under its route decorator, and is added to `STILL_ALLOWED` in `tests/test_archive_walk.py`, which walks every other route and holds the marked routes to that list.
   - A `GET` must not write the incident's data (an archived incident is read-only): load what is missing as an unsaved default, as `ttp/briefs.stored_or_empty` does, and store it on the first edit.
   - Request bodies are pydantic `XxxIn` models. Responses are dicts, built with the `ser_*` helpers where they exist. The handler's return annotation types them (shared shapes such as `OkOut` and `CardOut` are in `serialize.py`), and FastAPI uses it as the response model.
   - Register routes with generic path parameters (`/environment/{kind}`) after the specific ones. A word never stands where another route with the same method has an id (`/requirements/{req_id}` beside `/requirements/suggestions`): the word's route takes the requests meant for the id, and the API's description promises the id's route an id it can never be sent. Give the word's route its own path (`/requirement-suggestions`); `tests/regression/test_route_paths.py` holds every route to this.
   - A streaming response (such as `/v1/stream`) must not take `get_db` or `current_principal` as a dependency. FastAPI keeps a dependency's session open until the stream ends, so each open stream would hold a pooled connection; about 15 open tabs exhausted the pool before this was fixed. Resolve what you need on a short session first (`_open_stream` in `integrations/routes/live.py`); `tests/test_realtime.py` guards it.
2. **Scoping.** Never load a workspace-owned row with a bare `db.get()` and return it.
   - **Single rows:** use the `core/scoping.py` helpers:
     - `get_workspace(db, p, ws_id, mode="member"|"lead"|"read", scope=…)`;
     - `get_investigation(db, p, id, mode="read"|"team"|"lead"|"intel"|"intel_lead")`;
     - `get_card`, `get_event`, `get_evidence`, `get_system`, `get_observable`, `get_ttp_report`, `get_version`, `get_management_investigation`.
   - **Lists:** filter in SQL with `investigation_clause(p)`, `ttp_report_clause(p)`, `version_clause(p)`, `tlp_allowed(p)` or `visible_workspaces(p)`.
   - **A board's evidence:** Gold and executors read a board only for a question or a task, and see only the evidence their tasks cite. A route that lists or returns a board's evidence filters it with `readable_evidence(db, p, inv)` (None means all of it); `reads_whole_board(p, inv)` says whether the caller reads the rest of the board (its versions, every action request).
   - **Bulletins and COP releases** reach a reader within their TLP clearance (Intel: all): `core/markings.py` (`reads_marking`, `marking_clause`, `get_delivered_bulletin`).
   - **Status codes:** "not visible" must be 404 (`not_found()`). "Visible but not allowed" is 403 (`require()`, `forbidden()`).
   - **Service accounts:** gate them with `require_scope(p, "scope:name")`. The scopes are listed in `core/models.py`. A read of a workspace's data passes `scope=` to `get_workspace(..., "read")`: without one, any service account that may see the workspace gets in.
   - **New resource types:** add a `get_x` helper to `scoping.py`.
3. **Domain logic** goes in the module's `service.py`.
   - Errors are `HTTPException`s whose `detail` is a complete, user-facing sentence; the frontend shows it as is.
   - Use 409 for a wrong state and 422 for bad input. An uncaught `ValueError` also becomes 422, but only an `InputError` (`core/request_errors.py`) shows its own message: any other's text names internals, so the user gets a general sentence and the log gets the message.
   - The API description declares 401, 403, 404 and 422 for every route, 409 for a route that changes something, and 400 and 413 for one that reads a body (`bluemeld/api_errors.py`). Declare any other status the route answers, a second success status, or a download's media types in its `responses=` (`error()`, `file_response()`); `test_api_fuzz.py` fails on an undeclared one.
   - FastAPI's validation errors keep their list shape, with each `msg` rewritten as a sentence naming the field (`request_errors.validation_detail`). `tests/test_error_messages.py` fails on a `detail` that is a fragment ("Unknown card", "Admin only") or names an internal field.
4. **Audit.** Call `audit(db, p, "noun.verb_past", target_type, target_id, **detail)`.
   - It doesn't commit.
   - `detail` must be JSON-serializable.
   - For a system action (`p=None`), pass `org_id=`.
5. **Webhooks.**
   - Call `emit(db, org_id, "thing.happened", payload, workspace_id, urgent=False)`.
   - Add the event type to `WEBHOOK_EVENTS` in `integrations/models.py`; Admin rejects unknown types.
   - Add a Slack/Teams template to `CHAT_TEMPLATES` in `integrations/chat.py`, and a sample payload and link to `tests/test_webhooks.py`.
   - List it, with its payload and link, in SPEC 4.18; the Admin event list comes from `WEBHOOK_EVENTS`.
6. **Live updates.**
   - Call `publish(db, topic, "type", **data)` before you commit. `boards/service.touch()` publishes to both `inv:` and `ws:` for board changes.
   - Anything published to `mgmt` about TLP-marked content **must** include `tlp=`, or under-cleared Management users receive it.
   - A new topic kind must also be authorized in `allowed_topics()` in `integrations/topics.py`. Unauthorized topics are dropped silently, and the client still believes it's connected.
7. **Commit once,** at the end of the handler. Bus messages are flushed on commit and dropped on rollback.
8. **Models and migrations.** Add a migration (see [Database and migrations](#database-and-migrations)) and import new models in `bluemeld/models.py`.
   - **Organization export:** every new table needs one of the columns the export keys on (`org_id`, `workspace_id`, `investigation_id`, `ttp_report_id`, `version_id`, …). Otherwise it lands in `tables/_skipped.json`.
   - **JSON columns** aren't change-tracked. Reassign them (`x.meta = {**(x.meta or {}), "k": v}`); don't mutate them in place.
9. **The tenancy test.** `test_blue2_cannot_reach_blue1_through_any_route` calls every operation in the OpenAPI schema as `bob` (Blue team 2), filling path parameters with Blue team 1's IDs **by parameter name**.
   - **Parameter names:** use an existing name (`ws_id`, `inv_id`, `card_id`, `event_id`, `obs_id`, `system_id`, `ar_id`, `ttp_id`, `ver_id`, `actor_id`, `question_id`, …). Otherwise add an ID to `blue1_ids()` in `tests/tenancy_walk.py`. **An unknown name makes the walk skip the route silently.** Twelve operations are skipped today (`{bul_id}`, `{release_id}`, `{cop_id}` and `{key}` routes).
   - **Request bodies:** for a mutating route with required fields, add a valid body to `BODIES`. With an empty body, validation returns 422 before your scoping code runs, which passes without proving anything.
   - **Org-wide lists:** add new list endpoints that return organization-wide data to `test_blue2_lists_contain_no_blue1_data` and `test_other_organization_sees_nothing_of_demo`.
   - **The authorization matrix:** `tests/authz_matrix.py` has a row per route saying what every kind of caller gets (each role, an executor, another team, service accounts with and without each scope, nobody signed in). `test_matrix_covers_every_route` fails until the new route has one: decide each cell from SPEC.md, and give `tests/authz_requests.py` a request body or objects when the defaults don't fit. `test_authz_matrix.py` then asks every cell of the API.
10. **Frontend.**
    - Add the response shape to `shared/types.ts`; it is hand-written, with no codegen.
    - Add a query hook under the bundle's key factory: `qk` in `investigator/data.ts`, `mk` in `management/data.ts`, or `["intel", …]` keys in Intel.
    - Add its keys to the right `useLiveInvalidate` call.
    - Use `useLabels()` for user-facing nouns (workspace, Intel cell, bulletin, …), never literals.
11. **Background work.** Add a handler to `JOB_HANDLERS` in `worker.py` and enqueue it with `integrations/outbox.enqueue(db, kind, payload, org_id=…)`.
    - The organization lets the worker leave an archived organization's jobs queued (SPEC 2.20).
    - Handlers receive `(db, payload)` and commit for themselves.
    - Failures retry up to 3 times, so make handlers idempotent.
12. **SPEC.md.** Document the new rule or interaction, and add the files to the section's `src` comment.

### Mirrored code

These pieces exist twice and must change together:

| What | Copies | Guarded by a test? |
|---|---|---|
| Observable taxonomy, golden vectors and parity corpus | `observables/taxonomy.json`, `classifier_vectors.json` and `parity_vectors.json` ↔ `frontend/src/shared/observables/` (byte-identical) | Yes, `test_taxonomy.py` |
| Observable classifier logic | `observables/taxonomy.py`, `ipaddrs.py` ↔ `shared/observables/classify.ts`, `selection.ts`, `normalize.ts` (a port) | Yes, the golden vectors in both suites, and the parity corpus |
| Device types | `DEVICE_TYPES` in `environment/models.py` ↔ `shared/map/devices.ts` | No |
| A subnet's band in data stored before subnets had one (`is_blue`: blue, else grey) | `stored_subnet_band` in `environment/mapping.py` (a COP release, when a team imports it) ↔ `subnetBand` in `shared/map/subnetTiles.ts` (replays and COP releases) | No |
| The smallest map world (1600×1000, red 0–496, grey 496–1040, blue 1040–1600): every map's before maps grew, and what a stored replay or COP release without a `world` is drawn in | `default_world()` (`MIN_WORLD_WIDTH`, `MIN_WORLD_HEIGHT`, `MIN_BAND_WIDTH`) in `environment/map_layout.py` ↔ `DEFAULT_WORLD` in `shared/map/canvasModel.ts` | Both suites pin the same numbers: `test_map_layout.py` and `canvasWorld.test.ts` |
| The geometry the map layout leaves room for: a system's badge, halo and label (24 characters), a subnet tile's pad, top and bottom extras, frame headroom and label (40 characters of 6.6 units, `labelEndPad`) | the cell and tile constants in `environment/map_layout.py` ↔ `NODE` and `SUBNET_TILE` in `shared/map/canvasModel.ts` | Partly: `test_map_layout_scale.py` draws tiles as the frontend does (`map_layout_kit.py`), and `canvasWorld.test.ts` lays tiles out at the backend's spacing |
| How close a placed system's centre may come to a neighbouring band's column: 18 world units, a badge's radius (the world's own edges excepted: the map keeps 1% from them, the server none) | `BAND_INSET` in `environment/map_world.py` (`share_of_column`, and `BAND_INSET` in `migrations/versions/0013_band_positions.py`) ↔ `DRAG.bandInset` in `shared/map/canvasModel.ts` (`columnRange` in `canvasDrag.ts`) | Partly: `test_map_arrange.py` saves drags at the map's limits and reads them back unchanged |
| Default display labels, and the exercise's | `DEFAULT_LABELS` in `core/models.py` and `EXERCISE_LABELS` in `seed/defaults.py` ↔ `shared/labelSets.ts` | No |
| The refusal of a change while the incident is archived (the shell reloads `/me` on it) | `ARCHIVED_MESSAGE` in `core/principal.py` ↔ `ARCHIVED_DETAIL` in `shared/api.ts` | Yes, `test_archive.py` |
| Management snapshot filter | `management_snapshot` in `reports/portal.py` ↔ `managementSnapshot` in `intel/common/snapshot.ts` | No |
| Template resolution (base → technique → sub-technique) | `ttp/templates.py` `resolve` ↔ `mergeLevel`/`applyLevel` in `intel/templates/fields.ts` | No |
| A TTP report's core items | `CORE_ITEMS` in `ttp/form.py` ↔ `CORE_STEP` in `investigator/board/ttp/steps.ts` | Yes, the golden vectors `tests/core_item_vectors.json` (`test_core_item_vectors.py`) and their copy beside `steps.ts` (`steps.test.ts`) |
| Timestamps in pasted text | `boards/timestamps.py` ↔ `hasTimestamp` in `investigator/data.ts`, a hint that differs where the vectors say | Yes, the golden vectors `tests/timestamp_vectors.json` (`test_timestamp_vectors.py`) and their copy beside `data.ts` (`data.test.tsx`) |
| The question bank's placeholders: their names, and that anything in braces is one | `PLACEHOLDERS` and `PLACEHOLDER` in `agents/placeholders.py` ↔ `PLACEHOLDERS` and `placeholderProblem` in `intel/libraries/lists.ts` | Partly: `test_agents_offline_pairing.py` and `lists.test.ts` refuse the same misspellings |
| Device icon geometry | `shared/map/deviceIcons.ts`, "generated from lucide-react 0.577.0" | No generator script in the repo |

**Changing the classifier:**
1. Edit `taxonomy.json` in the backend.
2. Copy it byte-for-byte to the frontend.
3. Port any logic change to `classify.ts`.
4. Add a golden vector.
5. Rewrite the parity corpus: `cd backend && .venv/Scripts/python scripts/write_parity_vectors.py` (it writes both copies).
6. Make sure both suites pass.

Taxonomy regexes are full-match and use only syntax both languages share: no `(?P<>)`, no inline flags, no `\w`, `\d`, `\S` or `\b`. `\s` means Python's whitespace in both: the browser rewrites it (`selection.ts`, `withPythonSpaces`) and compiles every pattern with the `u` flag, so lengths count characters.

## Frontend conventions

**Bundle boot.** Each bundle's `main.tsx`:
- imports `@shared/styles/index` and its own CSS;
- wraps the app in `<AppRoot app="…">`, which loads `/v1/me`, stores the CSRF token, registers custom observable types and the organization's internal DNS domains (for the tag menu's classifier), and redirects users who may not open this area;
- uses `<BrowserRouter basename="/intel">` (or its own base) and `AppShell` for the top bar;
- renders the area's app component from its own module (`intel/IntelApp.tsx`, `management/ManagementApp.tsx`, `gold/GoldApp.tsx`, `admin/AdminApp.tsx`; the investigator's entry routes are in `investigator/Entry.tsx`), which holds the navigation, the routes and the bundle's live topic, so component tests can render it. `main.tsx` only boots.

Moving between bundles is a full page load.

**API client** (`shared/api.ts`)
- `api.get/post/put/patch/del/upload` prefix paths with `/v1` and send `X-CSRF-Token` on writes. Use `download(path)` for attachments and `qs({…})` for query strings.
- Errors throw `ApiError(status, detail)`; format them with `errorText(e)`.
- A 401 redirects to `/?next=<path>`.

**Data fetching**
- **One client.** There is one `QueryClient`: 5 s stale time, refetch on focus, two retries except on 4xx errors.
- **Writes.** There is no `useMutation`. Writes call `api.post(...)`, then `qc.invalidateQueries(...)`, with `toast()` or `toastError()`.
- **Key prefixes.** A key prefix is the unit of live invalidation. For example, `useLiveInvalidate(["intel"], [["intel"]])` refetches every `["intel", …]` query on any Intel message.
- **Editable forms.** Keep the queries behind them **outside** the live prefix, or a live refresh overwrites unsaved edits. The version check uses `["vdraft", id]` for this reason.
  - When fresh data arrives (a reload, or the answer to a save), rebase the form onto it rather than replacing it: a field edited since the copy it was measured against keeps the edit (`intel/common/rebase.ts`; after a save, measure against what was sent). Otherwise text typed while a save is in flight is lost.
  - Key a page by the id in its route (`<Page key={id} id={id} />`): React Router keeps the same component when only the id changes, so without a key one report's unsaved edits, reply target or open dialog carry over to the next.
  - Test a query's failure with `queryFailed(q)` (or render through `QueryView`), not `q.isError`: a failed background refetch keeps its data, and the page should keep showing it.

**Live updates** (`shared/live.ts`)
- **One stream per browser.** Over HTTP/1.1 a browser opens at most six connections to a host, and a stream holds one for as long as its page is open, so a stream per tab stalled every request once six tabs were open. So the tabs of a browser share one stream:
  - `live.ts` has the hooks; `liveHub.ts` is a tab's side (`LiveHub`, one per page); `liveStream.ts` is the `EventSource`, which reconnects after 3 s, doubling to 30 s, and asks for a resync on the hello after a drop, or on one that took more than 1 s; `liveElection.ts` chooses the tab that holds it.
  - **The leader** holds a stream for the union of every tab's topics, reconnecting when it changes (debounced by 100 ms), and passes each message, its status (`onLiveStatus`) and its resyncs to the other tabs over the `bluemeld-live` BroadcastChannel. Each tab hands a message only to its own subscribers for that topic. Each tab tells the leader its topics when they change, and says goodbye on `pagehide`.
  - **Choosing it.** The leader holds the `bluemeld-live` Web Lock; when it closes or crashes, the browser gives the lock to the next tab, which asks every tab for its topics and waits 300 ms for the answers before it connects. Web Locks exist only in a secure context (HTTPS or localhost), so on plain HTTP under a host name the tabs choose over the channel instead (`ChannelElection`): see the quirks.
  - **Handover.** A new leader whose tabs followed the old leader's stream treats it as a drop: on the first hello every tab refetches once.
  - **Sign-out.** `endLiveSession()` (called by `logout()` and by the sign-in page's Sign out) tells every tab: the leader closes the stream, and a tab's topics stay out of it until its subscriptions change.
  - **Fallback.** Without BroadcastChannel each tab holds its own stream, as before (`solo`).
  - **Changing the messages between tabs:** rename `LIVE_CHANNEL`, so tabs of an older deployment never share a stream with newer ones.
  - **Tests.** jsdom has no BroadcastChannel (`src/test/setup.ts` removes Node's), so component tests see one stream per page. `src/test/tabs.ts` fakes BroadcastChannel and Web Locks, and `liveHub.test.ts` makes each `LiveHub` a tab. `e2e/live.spec.ts` opens eight real tabs.
- **`useLiveInvalidate(topics, keys, {filter, pollMs})`** debounces invalidation by 150 ms. It polls only while the stream is disconnected, and invalidates once more when the stream says `hello` again after a drop, or took more than 1 s to say it (nothing missed meanwhile is replayed).
- **`useLive(topics, fn)`** is for custom handling, such as presence and card locks.
- **Message types are coupled by string.** The workspace layout's filters skip the user's own `chart_positions` and `map_positions` messages, and route `chart` and `questions` messages away from the systems refresh. Renaming a message type on the server silently changes what refreshes.

**Keyboard**
- `useHotkeys` (`shared/ui/hotkeys.ts`) ignores keys while a `.overlay` (a modal) is open, and while the user is typing unless Alt is held. So Alt+key shortcuts fire inside text fields on Windows and Linux.
- Drawers are not overlays, so board shortcuts still work while a drawer is open.
- **The kit's `Drawer`** (`shared/ui/Drawer.tsx`, the coach's panel on a plan) is a panel at the right under the top bar that leaves the page usable: it takes the focus when it opens, gives it back to what opened it when it closes (`useFocusBack`, shared with `Modal`), and is an Escape layer. A dialog opened from it sits over it.

**Dialogs, drawers and Escape.** Escape goes only to the topmost open layer. `Modal` registers itself through `useEscapeLayer(onEscape, active?)` (`shared/ui/escapeLayer.ts`). So do the shared `Menu` while it is open, a picker's list while it shows (`Combo`), a glossary term's tooltip while it shows (`useTermTip`), the type finder, the system drawer and the replay overlays. Anything else that closes on Escape registers too (active only while it is open), rather than adding its own keydown listener: a listener inside a dialog never hears Escape (the dialog's layer takes it first), and one on `document` or `window` hears it as well as the layer above it. `hasEscapeLayer()` tells whether any layer is open: `useHotkeys` and the map's selection leave Escape alone while one is. Layers stack in the order they open; two that open in the same render stack child first, so a layer that opens with its parent (a player inside an overlay) sits under it. The board's TTP and Peek drawers are the exception: their own Escape works only with the focus inside them, so that Escape in the composer leaves the box rather than closing a drawer (SPEC 9); the board's Escape closes them otherwise. A popover that also closes on a press outside it uses `useOutsidePress` (`shared/ui/useOutsidePress.ts`) rather than its own document listener; a tooltip that a tap opens listens for `pointerdown`.

**Confirm dialogs.** `Confirm` stays open and shows the error inline if `onConfirm` throws, so let errors propagate instead of catching them and toasting. `requireText="placeholder"` makes the text box required; `optionalText="placeholder"` shows an optional one.

**What is typed and not saved.** A page where someone types at length guards it with `useLeaveGuard(unsaved)` (`shared/ui/useLeaveGuard.tsx`): render its `asking`, and put the form away through its `leave`. While `unsaved`, it asks "Discard what you typed?" before a link, a `navigate` or the browser's Back leaves the page (a change of the query or the hash alone doesn't), and has the browser ask before the tab closes. The areas use `BrowserRouter`, whose navigations react-router can't block (`useBlocker` needs a data router), so the guard stands in front of the router's `navigator`, and hears `popstate` before the router does: a browser calls a window's listeners in the order they were added, so its listener is added as the module loads, never in an effect. jsdom calls capturing listeners first, so a test there doesn't notice one that is added late and capturing; Chromium does.

**The system panel** is driven by the `?system=` query parameter, through `SystemPanelProvider` in the workspace layout. Any page that rewrites the query string must keep that parameter. The board also uses `?ttp=` (which pushes history entries) and `?paste=`.

**Styles and theme**
- **Tokens.** Plain CSS with design tokens on `:root` (`shared/styles/base.css`).
- **Dark mode is defined twice:** under `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and under `:root[data-theme="dark"]`. A new colour token needs three edits.
- **Theme and scale.** `theme.ts` stores `bluemeld.theme` and sets `data-theme`. Text sizes scale with `--scale`.

**Browser storage.** Every key starts with `bluemeld.`, for example `bluemeld.ws`, `bluemeld.board.tab`, `bluemeld.board.nextSteps`, `bluemeld.tag.recent`, `bluemeld.seen.<ws>`, `bluemeld.map.layers` and `bluemeld.map.collapsed.<ws>` (the subnets a person collapsed and expanded by hand on a workspace's network map; `networkmap/mapState.ts`). Access is wrapped in try/catch.

**Show advanced tools.** A person's own preference, stored on the server (`users.show_advanced_tools`, saved by `PATCH /v1/me`), not in the browser, so it follows them. Read it with `useAdvancedTools()` (`shared/useAdvancedTools.ts`); it is true outside `MeProvider`, so a component rendered alone shows everything. Change it only through `AdvancedToolsSwitch` (the user menu and the board's More menu). A control that is an advanced tool hides itself when it is false and leaves its key working; its tool must stay reachable from a menu. SPEC Part 9 lists what folds away, so a new advanced tool adds a line there. Key hints go through `KeyHint` (`Button`'s `kbd` already does). In tests, `makeMe()` shows the advanced tools; pass `makeMe({ user: { show_advanced_tools: false } })` for the simpler view. A new user starts with it false (the model default); the demo seed turns it on for everyone but alice, so the crawl and the flows sign in to both views.

**Glossary terms.** BlueMeld's own words are explained in `shared/glossary.ts`, one entry per `TermId`, written in the organization's labels (`useGlossary()`). In running text, wrap the word in `Term` (a button with a dotted underline). On a control that already does something (a tab, a menu row, a quick-bar button), spread `useTermTip(id).trigger` on it and render its `tooltip`: such a control has no native `title`, which would show beside the tip, so that text goes in `heading`. `Tabs` takes a `term` per tab, and `Empty` a `term` for the missing thing. A new term adds its id to `TERM_IDS` (the board's help lists them in that order), its entry (in `glossaryWork.ts`, `glossaryPlan.ts` or `glossaryPlaces.ts`, by what it names), and its row in SPEC Part 7's table; `glossary.test.ts` checks the plain meaning is one sentence and the explanation two or three.

**The standalone replay player** imports `shared/map/NetworkCanvas.ts` (and so its `canvas*.ts` parts), `shared/map/devices.ts`, `shared/map/deviceIcons.ts`, `shared/replay/engine.ts` and two CSS files by relative path. Those modules must stay framework-free (no React, lucide-react or TanStack), or the offline player pulls in React.

**The network map canvas** (`shared/map/`). `NetworkCanvas.ts` owns the nodes, the camera and the pointer; `canvasScene.ts` draws everything that follows the systems' positions: subnet tiles (`canvasTiles.ts`) or a collapsed subnet's summary (`canvasSummary.ts`, `canvasCollapse.ts`, which also merges the lines and edges that end at it), host frames, edges and lines (`canvasLayout.ts`, `canvasLines.ts`). Drags move a group of systems by one offset (`canvasDrag.ts`: one system, every selected one, or a tile). `attachDrag` (`canvasInteraction.ts`) measures the pointer in the nodes' layer, never the dragged element's own group: a tile's group is drawn anew by a live update, and a pointer measured in a group no longer on the page comes back in screen pixels. The geometry the backend's layout shares (cells, tile and frame padding, the smallest world, the band inset) is in `map_geometry.json`, a byte-identical copy of `backend/tests/map_geometry.json`; `canvasGeometry.test.ts` checks the frontend's constants against it, so change a value there and on both sides. `canvasTestKit.ts` has the canvas tests' mouse events, drags, quick click sequences (`clickRapidly`, with the browser's click counts) and fake animation clock. For speed at 2,000 systems:
- **A drag redraws only what moved.** Each shape drawn from positions registers, through `follow`, the ids it follows (`canvasRedraw.ts`); a new shape that doesn't is left behind by a drag. `NetworkCanvas.scale.test.ts` counts what a drag move changes on the page.
- **Highlighting and selecting touch only the nodes whose mark changes** (a class each, and `nm-has-hl` on the map), never every node; keep `updateNode` (a full rewrite of a node) for data and state changes.
- **Shadows and filters only while labels show** (`.nm-root:not(.nm-far)`); the scale test reads the stylesheets to hold this.
- **Faded by stroke and fill, never with `opacity`.** An element with `opacity` is a layer of its own to the browser: hundreds of faded edges and halos made every frame of a zoom or a pan slow in Chrome (its Layerize step) and WebKit. Edges, lines and halos use `stroke-opacity` and `fill-opacity`; the scale test reads the stylesheets to hold this, and `e2e/map-scale.spec.ts` checks it in all three engines.
- **Drawing less for what the camera shows** (`canvasView.ts`), as classes the stylesheets act on:
  - `nm-far`: zoomed out past the labels, a badge is drawn alone (no icon, label or count);
  - `nm-culled`: a system well off screen. Its group stays, empty, so Tab and screen readers still reach it, and focusing it from the keyboard brings it into view (so does any other part of the map, a tile's strip or a summary). Browsers focus what a press lands on, so `MapView` follows the focus only when the last press or key on the page was a key: a followed click near the edge moved the map from under the pointer. `updateNode` writes a node's class whole, so a pass of it must end with `view.refresh()` (`applyStates` does). What a drag moves is kept drawn;
  - `nm-moving`: while the camera moves, and until ten frames are drawn without it moving (frames, not milliseconds: on a slow machine a timer ran out between frames, so every frame drew the dashes back), nothing hit-tests and lines are drawn solid. Firefox spends most of a frame on dashes, and every engine on hit-testing under a still pointer.
- `scaleTestKit.ts` generates the scale test's network (2,000 systems in 120 subnets, 600 lines, 800 edges: trusts, links and connections) for tests, for `e2e/map-scale.spec.ts` and for measuring by hand.

**Errors.**
- **Render errors.** `ErrorBoundary` wraps every page (in `AppShell`, reset on navigation) and the whole bundle (in `AppRoot`). A render error shows "Something went wrong on this page" with the message, and the header still works.
- **Failed queries.** Show `<LoadError error={q.error} onRetry={() => q.refetch()} />` instead of an empty state or a spinner, so a broken endpoint never looks like "no data". The end-to-end watcher fails on any `LoadError` it sees.

**Fast Refresh.** Don't export non-component values from `.tsx` component files. For example, `ROLE_BADGE` lives in `shared/board/roleBadge.ts`, not in `CardView.tsx`; exporting it from the component file would force full reloads in dev.

**Label fallbacks differ from the server's defaults.** The frontend falls back to "Fusion cell" and "Gold" in places; the backend defaults are "Intel cell" and "Gold team". `/v1/me` always fills the labels, so the fallbacks only show if that changes.

## Backend conventions

**Code style**
- **Module layout.** Every module starts with a docstring and `from __future__ import annotations`.
- **Package layout.** Each domain package has `models.py`, `router.py` and usually `service.py`. A large router gathers `routes/*.py`, one module per resource, and a large service is split by use case. Routers don't import each other.
- **Formatting.** black and isort at 120 columns; pylint, mypy `--strict` and xenon check the rest. See [docs/style/python.md](docs/style/python.md).

**Time and IDs.** Use `utcnow()` and `UTCDateTime`, and write every time with `serialize.iso()` (UTC, ending in `Z`), including times kept inside JSON columns, outbox payloads and exports: never `isoformat()` or `str()`. Older JSON rows hold `+00:00`; read stored times with `datetime.fromisoformat`, which takes both. IDs come from `new_id(prefix)`.

**Sessions**
- Sessions (`get_db()`, `new_session()`) use `expire_on_commit=False` and `autoflush=False`. Call `db.flush()` before you read generated IDs.
- Long-lived or async code (SSE, the worker) opens and closes its own `new_session()`.

**PDF output.** `fpdf2` core fonts are Latin-1 only, so pass every string through `latin1()` in `reports/exports/marking.py`.

**Evidence**
- **Object keys** are `{org}/{workspace}/{investigation}/obj_<ulid>`.
- **Reads** go through `read_verified(key, sha256)`. A mismatch is audited and returns 500.
- **Tombstoned evidence** returns 410 and is never served again.
- **Downloads** are sent with `Content-Security-Policy: sandbox` and `nosniff`. Only a short image and text allow-list renders inline.

**Security headers**
- Every response gets `nosniff`, `Referrer-Policy: same-origin` and `X-Frame-Options: DENY`.
- Non-API responses also get a strict CSP: `script-src 'self'`, `connect-src 'self'`, with Google Fonts allowed.
- The Vite dev server applies no CSP, so inline scripts, CDN scripts or calls to other origins work in dev and break in production.

**Auth details**
- The session cookie holds a random token; the database stores only its SHA-256.
- `last_seen_at` is updated at most every 5 minutes.
- There is no rate limiting on `/v1/auth/login` or `/v1/oauth/token`.
- `/v1/oauth/token` accepts form or JSON bodies, and HTTP Basic or body credentials.

**Stored replays.** `Version.keyframes_json` and brief versions store compiled keyframe documents. A change to the keyframe format must stay readable by `shared/replay/engine.ts` and the standalone player for versions that already exist. Rebuild the player after engine changes, or HTML exports embed the old one. Every stored map document a route serves (a replay, a COP release's snapshot) goes through `served_map_document` (`environment/mapping.py`): it fills in what documents stored before a change lack, a subnet's `band` and a map's `world` (the smallest, 1600×1000). The frontend's `mapWorld` (`shared/map/canvasModel.ts`) reads a missing world the same way, for the HTML export, which embeds the document as stored.

## Deployment

**First deploy**
1. Run `cp .env.example .env` and set the secrets.
2. Run `docker compose pull`, then `docker compose up -d`: the release's image (`.github/workflows/release.yml` publishes it). `up -d --build` builds the working tree under the same name instead.
3. Run `docker compose exec app bluemeld create-org …` (or set `BLUEMELD_DEMO_MODE=true`).
4. Put TLS in front and set `BLUEMELD_COOKIE_SECURE=true`.

The [README](README.md#getting-started) has the details.

**The stack.** Compose runs `app` (built from the `Dockerfile`) and `db` (`postgres:16-alpine`, health-checked).
- **Volumes:** `pgdata`, and `objects` mounted at `/data`.
- **Health check:** `GET /v1/health`. It doesn't touch the database, so the app stays healthy while the database restarts.
- **Stopping.** uvicorn runs with `--timeout-graceful-shutdown 3`. An open live-update stream never ends by itself, so without it `docker compose stop` or `restart` waited for the streams until Docker killed the process after 10 s. The app never shut down, and the worker stopped in the middle of a round. Now uvicorn closes what is still open after 3 s, and the app shuts down cleanly ("Application shutdown complete" in the log). `docker compose restart app` takes about 6 s, down from 11 s.
- **Idle connections.** uvicorn runs with `--timeout-keep-alive 130` (`bluemeld/server.py`; `bluemeld serve` and the browser tests' server too). A reverse proxy keeps its connections to the app for another request, nginx for a minute and Caddy for two, and uvicorn's own 5 s closed them first: now and then a request went out on a connection just closed, and failed. Behind a proxy that keeps them longer, set its upstream keep-alive under 130 s.
- **Database restarts.** The app rides out a restart of `db` by itself, with no restart of its own:
  - while the database can't be reached, each request fails at once with 503 "The database is not answering; try again in a moment" and `Retry-After: 5` (`db.database_unavailable`, handled in `app.py`);
  - once the database is back, pooled connections are tested before use (`pool_pre_ping`), so no request fails;
  - the worker logs each round that fails and carries on.

  The deployment drill (see [Testing](#deployment-drill-backendscriptsdeploy_drillpy)) checks this on every release.

**Single process only.** These live in process memory:
- the SSE bus;
- board presence;
- the known-hosts cache and the draft replay cache;
- the custom-type registry and the OIDC discovery cache.

With several workers or replicas, a connected browser silently misses events published in other processes; it polls only while its own stream is down.

**How many requests run at once.** The one process serves every request from a thread pool (40 threads) and a database pool of 15 connections (`db.POOL_SIZE` 5, `POOL_OVERFLOW` 10). `admission.py` lets at most 13 API requests in at a time; the rest wait, in order, on the event loop. The stream (`/v1/stream`) and the health check aren't counted, and two connections stay for the streams' checks and the worker.
- **Why:** a request keeps its pooled connection between its steps on the thread pool (resolving the caller, the route, closing its session). With more requests in flight than connections, every thread could wait for a connection while every connection waited for a thread: the server stopped for the pool's 30 s timeout, then failed them all with 500s. The load test found it with fifty people (`tests/test_admission.py` reproduces it with a pool of two).
- **Changing the pool:** set `POOL_SIZE` and `POOL_OVERFLOW` (and PostgreSQL's `max_connections`, default 100, to match); the limit follows them. A route that opens a second session of its own (`new_session()`) while it holds `get_db`'s would need two connections a request: don't.
- **Capacity on one VM:** the process runs Python on one core at a time, so it serves about 100 small reads a second (fewer heavy ones: the systems list of 1,000 systems takes about 60 ms). Fifty people working on boards make about 15 requests a second, in bursts after each card (see [Load test](#load-test-backendscriptsload_testpy)).

**The background worker.** The embedded worker (`BLUEMELD_RUN_WORKER=true`, the default) is the supported setup: it runs in the API process, so the live updates its work publishes (a coach answer, a diagram read, a scheduled bulletin) reach connected browsers at once.
- `bluemeld worker` (`python -m bluemeld.worker`) runs it on its own; set `BLUEMELD_RUN_WORKER=false` on the API. Before its first round it migrates the schema and loads the custom observable types (`worker.prepare`). It doesn't seed organizations; the API's startup does.
- Its changes don't push live updates, since the SSE bus lives in the API process. Browsers see them on their next refetch: a page visit, the window regaining focus, or another live update.
- Custom types named after it starts reach it only when it restarts (quirk 14).
- It can share the database with another worker: each job is claimed with a conditional `UPDATE` (`take_jobs`), so only one worker runs it, on SQLite as on PostgreSQL.

**Object storage**
- **No store is deployed.** For object lock, use an external S3-compatible store with a lock-enabled bucket (MinIO, Ceph RGW, AWS S3), and set `BLUEMELD_S3_*` and `BLUEMELD_OBJECT_LOCK_DAYS`. `docker-compose.s3.yml` adds a throwaway MinIO for the tests and the drill.
- **Create the bucket before the app starts.** The demo seed writes evidence the first time the app starts.
- **Deletes.** Tombstoning and the retention sweep delete every version of the object, then its delete markers. A lock-enabled bucket is versioned, and a plain delete there would only hide the object behind a delete marker, keeping its bytes for good.
  - Versions under lock stay, and the delete raises `StorageLocked`. Tombstoning records that as `object_locked: true` in its audit entry; the sweep ignores it.
  - A refusal counts as the lock's when S3 answers `AccessDenied` or `ObjectLocked`, or when MinIO says the object is "WORM protected" (its code, `InvalidRequest`, also covers other mistakes).
- **Permissions.** The credentials need these on the bucket:
  - `s3:PutObject`, plus `s3:PutObjectRetention` with object lock;
  - `s3:GetObject`;
  - `s3:ListBucketVersions` and `s3:DeleteObjectVersion`;
  - `s3:GetObjectRetention`, so the purge can say until when a lock keeps a file (SPEC 4.25).
- **Overwrites.** S3 doesn't refuse a second write to a key, as local storage does: it keeps both versions. Keys are new IDs, so this doesn't happen, and every read is checked against the hash taken on arrival.
- **Tests.** `tests/test_storage_s3.py` runs `S3Storage` against MinIO (the `python-s3` step; see [Testing](#s3-storage-against-minio-teststest_storage_s3py)).

**PostgreSQL.** The first migration runs `CREATE EXTENSION IF NOT EXISTS pg_trgm`, so the database user needs permission to create it. The Compose user is a superuser.

**Retention**
- The worker deletes closed investigations older than the organization's retention period (unless a legal hold applies or the incident is archived), along with their evidence objects where the lock allows. The first sweep runs on the first tick after startup.
- The organization export (`GET /v1/organizations/{id}/export`) writes its zip, evidence included, to a temporary file and streams it. It is a copy of one organization's data, not a backup: it can't be restored.

### Backup and restore

The README's [Backups](README.md#backups) section gives operators the commands. The deployment drill runs exactly those commands, and its phase 0 fails if the README changes them.

- **Database:** `docker compose exec -T db pg_dump -U bluemeld -Fc bluemeld > bluemeld.dump`.
  - The custom format (`-Fc`) is compressed, and `pg_restore` reads it.
  - The dump is consistent: one snapshot, taken while the app runs.
  - It includes the `pg_trgm` extension, the Alembic version, and every organization.
- **Evidence:** `docker compose exec -T app tar -C /data -cf - objects > objects.tar`. It runs in the app container, as the app's user (uid 10001), which owns the files.
- **Order.** The dump comes first, then the objects.
  - Objects are written before their rows are committed, and removed only by tombstoning or the retention sweep. So the tar holds every object the dump refers to.
  - The only exception is an object removed in the seconds between the two commands. Its evidence then downloads as 410 "The evidence file is missing from storage".
  - The reverse order would lose the files of every upload made in between.
  - Orphan objects in the tar (an upload whose process died before its commit; see Quirks, "Storage writes aren't transactional") do no harm.
- **S3 storage.** The objects are in the bucket, so back them up with the store's own tools: versioning (which object lock turns on) and replication. Take the dump as above.
- **Restore** onto a stack with no data:
  1. `docker compose up -d --wait db`.
  2. `docker compose exec -T db pg_restore -U bluemeld -d bluemeld --single-transaction < bluemeld.dump`. With `--single-transaction`, a failure restores nothing.
  3. `docker compose run --rm --no-deps -T app tar -C /data -xf - < objects.tar`. This uses a one-off app container, which creates the `objects` volume with the image's ownership and doesn't start the server.
  4. `docker compose up -d --wait`.

  The app must not start before the database is restored. On an empty database it would create the schema, and the demo organization when `BLUEMELD_DEMO_MODE=true` is set, and `pg_restore` would then fail on the existing tables.
- **Upgrades.** An older dump restores into a newer image: the app runs the migrations when it starts. A newer dump into an older image is not supported.
- **Sessions** are rows in `auth_sessions`, so a restore brings back the ones the dump holds. Sign-ins from before the backup work again until they expire; later ones are refused (SPEC 1.1). To sign everyone out (after a restore that followed a compromise, say), delete the rows: `docker compose exec -T db psql -U bluemeld -d bluemeld -c "DELETE FROM auth_sessions"`.
- **Not in the backup:** `.env`, which holds the secrets. Keep a copy of it apart from the backup.
- **Not for the customer.** This backup is the whole server, credentials included: password hashes, live sessions, service accounts' secret hashes, and webhooks' secrets and URLs. A customer's copy of their data is the handover, with the credentials left out (docs/user-guide.md, section 4).

## Quirks and gotchas

Code-level traps, with where to look. User-visible defects are in [SPEC.md, Appendix A](SPEC.md#appendix-a-known-defects).

### Environment and tooling

1. **The editable install only imports from `backend/`.**
   - **What happens:** the editable finder registers `bluemeld` as a namespace path. From any other directory, `from bluemeld.app import create_app` fails with `ImportError: cannot import name '__version__' from 'bluemeld' (unknown location)`.
   - **Likely cause:** `packages.find` defaults to `namespaces=true`, and `migrations/` and `static/` have no `__init__.py`.
   - **Possible fix (untested):** `pip install -e . --config-settings editable_mode=compat`, or set `namespaces = false`.
2. **`backend/build/` may hold a stale copy of `bluemeld`** from a non-editable install. It is git-ignored; delete it if an import seems to come from old code.
3. **`.env` is read from the working directory** (see [Configuration](#configuration)). Settings are frozen per process, so tests can't change environment-based settings without calling `get_settings.cache_clear()`.
4. **The Vite dev fallback skips any path containing a `.`.** A hard reload of a technique page such as `/app/w/<ws>/attack/T1566.001` under Vite may load the login page. Production is fine. `vite preview` has no per-bundle fallback at all.
5. **The Vite proxy target is hard-coded** to `127.0.0.1:8000`.

### Backend runtime

6. **Routes that take a file are plain `def` handlers, so their work stays off the event loop.**
   - **What was wrong:** eleven `async def` handlers (they awaited the upload) did their parsing, password hashing and database work on the event loop: the ATT&CK import, `/v1/cop/build`, the CSV, STIX and organization-map imports, evidence and environment uploads, the bulletin import, and `/v1/oauth/token`. While one ran, every request and live-update stream on the server waited.
   - **Now:** FastAPI reads the multipart body before calling a sync handler, which reads the spooled file (`file.file.read()`) on the thread pool. `/v1/oauth/token` reads its form or JSON body in `async def token` and hands the rest to `run_in_threadpool`. `/v1/stream` is the one other `async def`, and does its database work on short sessions in the thread pool.
   - **Still:** parsing a large JSON body holds Python's interpreter lock while it runs (about a second for MITRE's 45 MB bundle), so requests slow down meanwhile but don't stop.
   - **Guarded by** `tests/test_event_loop.py`, which slows each of these routes on a real server and checks that `GET /v1/health` and a stream's keepalives still arrive. A new upload route belongs in its table.
7. **A job cut off by a crash or a restart waits 30 minutes before it runs again.** It stays `running` until `JOB_LEASE` (worker.py) has passed since it started; then `recover_stalled_jobs` queues it again as a failed attempt (or fails it on its third). With `--reload`, a coach answer can take that long to appear after a restart. `JOB_LEASE` must stay longer than any job can run, so keep model calls bounded (`agents/adapter.py` timeouts). The map agent makes the most calls: an outline, then up to four parts of a big diagram at a time (`PARTS_AT_ONCE`, `agents/map_agent.py`); read one after another, 7 parts took 5 minutes.
8. **Webhook delivery has a time budget, and runs last in the worker's round.**
   - **What was wrong:** a round sent up to 100 deliveries one after another, each waiting up to 10 s for a dead endpoint, before the scheduled bulletins; the next round's jobs waited too.
   - **Now:** the round runs jobs, then scheduled bulletins, then the hourly clean-ups, then webhooks (`worker.tick`). `deliver_due` starts no new send once `DELIVERY_BUDGET_SECONDS` (5 s) have passed, and leaves the rest due for the next round, so a round lasts at most 5 s plus one send's 10 s timeout. Sends are still one at a time: a dead endpoint takes one send a round until its backoff moves it aside.
   - **Retries:** up to 8 attempts, with a backoff of `min(3600, 5·2^n)` seconds.
   - **Guarded by** `tests/test_webhook_budget.py`, against a fake endpoint that takes 0.3 s a send.
9. **An SSE stream ends on purpose.** When a subscriber's queue overflows (1,000 messages), and when a recheck every keepalive (15 s) finds its session ended, a topic no longer allowed or its clearance changed, the server ends the stream (`integrations/routes/live.py`, `stream_events`). The client reconnects and refetches; a test that holds a stream open must expect that.
10. **An unauthorized SSE topic is dropped silently.** The client still receives `hello`, believes it's connected, and doesn't poll. The `org:<id>` topic in the `realtime.py` docstring isn't authorized or used.
11. **A separately run worker (`bluemeld worker`) isn't equivalent to the embedded one** (see [Deployment](#deployment)).
    - It skips the API's bootstrap, so it doesn't seed. It does migrate and load the custom observable types before its first round (`worker.prepare`); types named later reach it at its next start.
    - Its changes never reach SSE clients, which see them on their next refetch.
    - It doesn't double-claim jobs with the API's worker: `take_jobs` claims each job with a conditional `UPDATE`, on SQLite as on PostgreSQL.
12. **Starter content is given to an organization once** (`seed/defaults.py`, `seed_org_defaults`, run for every organization at startup).
    - The question bank, data sources, action types, canned questions and each seed TTP template are recorded in `seeded_defaults` when given. Startup gives only what isn't recorded, so a template Intel deleted or a catalog it emptied stays that way.
    - A template added to `seed/ttp_templates.json` reaches every organization at its next startup. Edits to a template already there never reach existing organizations, which keep their copies.
    - Migration `0008_seeded_defaults` records everything for organizations made before it, from a frozen list of the seed templates at that revision. Don't add to that list: a template added later must stay unrecorded so it still arrives.
    - The default pipeline and the default threat actor aren't starter content: they're made whenever missing.
13. **The ATT&CK catalog is global.** `import_stix_bundle` deletes and replaces the techniques and tactics for every organization. The bundled subset is seeded only when the table is empty.
14. **The custom observable type registry is process-global, keyed by organization** (`observables/custom_registry.py`). Keys are `x_<slug>` within an organization, so two organizations may each have the same key with its own label. Pass the organization to `taxonomy.types(org_id)` and `label_for(…, org_id=)` wherever a custom type may be valid or shown; without one they know only the built-in types. Every custom type behaves alike (`taxonomy.type_def`), so normalizing, MISP export and the like need no organization. Renames made in another process aren't seen.
15. **The OIDC discovery document is cached for the life of the process.** If `BLUEMELD_OIDC_ORG_SLUG` is unset, OIDC users sign into the first organization.
16. **Storage writes aren't transactional.**
    - Evidence bytes are written before the commit. `boards/evidence.py` holds each key in the session's `info` until the transaction ends, and deletes the bytes when it ends without a commit (a refused or failed request, a failed commit, a job rolled back; `_discard_uncommitted`). An orphan object is still possible (the process dies between the write and the commit, or object lock keeps one); nothing reads it, and every read is hash-checked, so it's harmless.
    - Tombstoning deletes the object after the commit (`boards/evidence.py`, `delete_tombstoned_object`), then records on the `evidence.tombstoned` audit entry whether object lock kept it (`object_locked`, null until then). A delete that fails answers 500 and leaves the bytes of a tombstoned item, which is never served; tombstoning it again deletes them.
    - The retention sweep deletes a board's objects before the commit that removes the board, on purpose: a sweep that fails leaves the board, still past retention, for the next sweep.
17. **Presence lives in a module-level dictionary** with a 25 s TTL (`boards/presence.py`).
18. **Card locks are enforced.** Only a card's author edits its body (403 for anyone else), and a body edit while someone else holds the 30 s lock returns 409; any team member may take the lock. Every team card creation takes a lock. A lock taken afresh (`lock_card`, or an edit made without one, `keep_lock`) begins an editing session, whose first change of the text keeps the text before it (`boards/history.py`). The lock a creation takes (`lock_posted_card`, marked `cards.posting_lock`) begins none, since the composer goes on saving the new card under it and renews it with `{"writing": true}` (`keep_lock`); the card editor's lock call (`lock_card`) on it begins one. TTP comments never release theirs, so a new comment shows a lock badge for 30 s.
19. **Board pages refetch on most live messages, but no longer on every card.**
    - **What was wrong:** every `inv:` or `ws:` message invalidated about 17 query keys on every board open in the workspace. A card post is both, so each post made every board page in the workspace reload its header, cards, events, TTP reports and the workspace's systems (the slowest read, with 1,000 systems). With fifty people the server could not keep up (the load test: read p95 over 12 s).
    - **Now** (`investigator/board/page/useBoardRefresh.ts`, `WorkspaceLayout.tsx`): a `card` message on `inv:` refetches only the cards, the header and open TTP reports. The server's `ws:` message for a board change names the change (`what`, from `boards/guards.touch`), and pages skip one that is a card post (`isCardPost` in `investigator/data.ts`): the board page skips it, and its own board's `ws:` messages, which come with an `inv:` one; the workspace frame refetches the boards list and TTP reports, but not bulletins, COP releases or systems. A `plan` message, on either topic, refetches only what shows the team's plan: its pages, and the questions a board serves.
    - **Still:** any other message (an event, a tag, a status change) refetches the whole board and the workspace's lists on every board open in the workspace, and on other workspace pages the link chart and merge suggestions, which are expensive to build.
    - **When you change these rules,** change `Session.affected` in `backend/scripts/load_test.py` to match: the load test reloads what the pages reload (`--refetch wide` still models the old pages).
20. **Management reads are audited once a window, not once a fetch** (`version.read`, `investigation.read_live`, `actor_brief.read`). `core/audit.py`, `audit_read`, skips the row when the same person's same read of the same object is in the log within `READ_AUDIT_WINDOW` (10 minutes), so refetches add nothing. It's a check, not a lock: two reads at the same instant may both be recorded. A test that counts read rows must age the first row past the window to see a second.
21. **Two module docstrings name things kept elsewhere; keep them current.**
    - `worker.py`'s lists the job kinds in `JOB_HANDLERS` (coach, map agent, campaign drafts). It used to name a "layout names" job that no longer exists.
    - `core/principal.py`'s says which loaders decide visibility: `core/scoping.py` for most rows, and loaders beside their own rows for the rest, such as `actions/access.py` (`get_request`) for action requests. It used to name `core/scoping.py` alone.

### Frontend

22. **A board opened under another workspace's URL moves to its own.** The board page checks the loaded board's `workspace_id` against `:wsId`. When they differ, it replaces the URL with the board under its own workspace, keeping the query string (`?ttp=`, `?system=`), so the systems, the known-value index and the COP lookup are that workspace's. A user who isn't on that team gets "Investigation not found" (`investigator/board/InvestigationPage.tsx`, `ElsewhereBoard`). Pages that build board links still use the current `wsId` when they know no better (a hop, "Go there"); the redirect corrects them.
23. **Shared components change several bundles at once.** `CardView`, `TTPView` and `EventSummary` are used by the investigator, Intel and Management bundles. Intel's `common/` and `common/stream/` modules are shared by its review and board-reader pages.
24. **"Campaign" means two things.** On the mind map and the ATT&CK filter it is a link-chart campaign (`linkchart/models.py`). In `/replay?scope=campaign` it is a chain of `same_campaign` links between boards.
25. **Web Locks need a secure context.** Over HTTPS and on localhost the tab that holds the live-update stream is chosen with a Web Lock, which the browser releases at once when that tab closes or crashes. On plain HTTP under a host name (`http://bluemeld.internal`), `navigator.locks` is missing, and the tabs choose over their BroadcastChannel (`shared/liveElection.ts`):
    - a new tab waits 250 ms for the leader to answer before it leads itself;
    - a leader that closes says so, and the next tab takes over within about 250 ms;
    - one that crashes or is discarded says nothing, and a follower finds out at its next check (every 5 s, waiting 2 s for an answer), so the stream is missing for up to about 7 s; a hidden follower's timers are throttled, so it checks less often;
    - two tabs that lead at once keep the one that has led longer.

    A tab that is discarded without `pagehide` leaves its topics in the leader's stream until the leader changes. It costs a few unread messages, nothing more.

### Tests

26. **`ORG_WIDE` in `tests/tenancy_walk.py` is defined but unused.** Organization-wide list endpoints are checked by `test_blue2_lists_contain_no_blue1_data` and `test_other_organization_sees_nothing_of_demo` instead; add new ones there.
27. **The drift test runs on SQLite in the default pipeline.** PostgreSQL drift shows only in the `python-postgres` step (`release` profile), so run that after a migration.
28. **Model fakes must be patched where `Adapter` is looked up** (see [Testing](#testing)).
