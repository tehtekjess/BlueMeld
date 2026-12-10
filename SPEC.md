# BlueMeld product specification

**Status:** As built, 2026-11-17. This document describes the code in `backend/` and `frontend/`. Where it disagrees with the code, the code wins; fix this document.

It is for anyone who needs to know exactly what BlueMeld does: product owners, testers, trainers, support, and developers. For an overview, read [README.md](README.md). For how the code is built and run, read [DEV.md](DEV.md).

**Keeping it current.** Change this document in the same change as the behaviour. Each section ends with an HTML comment (`<!-- src: … -->`) naming the files that implement it. When you change one of those files, check that section.

## How to read this specification

- **Parts 1–6 are the product rules.** The server enforces them, whatever screen or API client asks: who can see and do what, how each object moves through its states, what the organization settings change, the data rules, the AI features, and the limits.
- **Parts 7–13 go screen by screen,** in the order a user meets them. For each screen they give who can reach it, its purpose, its layout, every interaction, its states, and what refreshes live. Each part ends with its dialogs and keyboard shortcuts.
- **Appendix A lists open defects,** the decisions taken while fixing the last batch, and behaviour that needs a product decision.

### Conventions

- **Bold text** is the exact UI string.
- **Display labels** are written in braces, for example `{intel_cell}`. An organization's display labels (set under *Admin → Organization*) replace them on screen; the API always uses the neutral names.

  | Label | Default | Exercise labels |
  |---|---|---|
  | `{workspace}` / `{workspaces}` | Workspace / Workspaces | Blue team / Blue teams |
  | `{investigator}` | Investigator | Investigator |
  | `{investigation}` / `{investigations}` | Investigation / Investigations | Investigation / Investigations |
  | `{intel_cell}` | Intel cell | Fusion cell |
  | `{management}` | Management | Management |
  | `{gold}` | Gold team | Gold cell |
  | `{bulletin}` / `{bulletins}` | Bulletin / Bulletins | Advisory / Advisories |
  | `{external_stage}` | External stage | External stage |

  The demo organization uses the exercise labels, so screenshots and seed data say "Fusion cell", "Blue team 1" and "Advisory".
- **Paths.** Browser paths include their bundle prefix: `/app/` (investigators), `/intel/`, `/management/`, `/gold/`, `/admin/`. The sign-in page is `/`. API paths are under `/v1`.
- **Roles.**
  - **Team**: a person with the `investigator` or `lead` role in the workspace that owns the object.
  - **Lead**: the `lead` role. A lead has every investigator right.
  - **Intel**: the `intel` (analyst) or `intel_lead` role. The Intel lead has every analyst right.
  - **Management**, **Gold** and **Admin**: the `management`, `gold` and `admin` organization roles.
  - **Executor group**: a label on a user, such as `gold` or `netops`, that routes approved action requests.
  - **Service account**: an API client with scopes.
- **Board** means an investigation.
- **Times.** Every time the API writes is ISO 8601 in UTC ending in `Z` (`2026-09-20T10:00:00.123456Z`): in responses, in times kept inside stored JSON (an action request's history, return feedback, a suggestion's decision, COP containment, audit details), in outbox events, webhook bodies and the `/events` feed, and in exports. Values stored before October 2026 in that JSON may end in `+00:00` instead; they are kept as they are, and since both forms are valid ISO 8601 every reader (backend and frontend) accepts both.
- **HTTP errors.**
  - "Not visible" returns **404**, so nobody learns that an object exists in another workspace or organization.
  - "Visible but not allowed" returns **403**.
  - A wrong state returns **409**.
  - Bad input returns **422**.
  - Every `detail` is a complete sentence, shown to people as written. A body or parameter of the wrong shape returns FastAPI's list of errors, each `msg` a sentence naming the field (`The field "title" is required`).
- **Toasts.**
  - Success toasts last 3 s. Error toasts are red and last 6 s.
  - At most four show at once.
  - An error toast shows the server's `detail` text.
- **Dialogs.**
  - Unless a section says otherwise, a dialog closes on Escape, on a click on the backdrop, or on its **Close** (X) button.
  - None of them asks first, so unsaved input is lost.
- **Accessibility.**
  - Every screen meets WCAG 2.1 AA in both themes: text has at least 4.5:1 contrast with its background, and dimmed items (tombstoned, retired, away) are dimmed with colour, not transparency.
  - A link inside running text (a paragraph, a table cell, a callout, a line of small text) is underlined. Navigation links, buttons and cards are not.
  - Every control has an accessible name, and a region that scrolls on its own can be focused and scrolled from the keyboard.
- **Live updates.**
  - Pages subscribe to server-sent-event (SSE) topics: `ws:{workspace}`, `inv:{investigation}`, `intel`, `mgmt` and `gold`.
  - A message invalidates the page's queries, debounced by 150 ms.
  - While the stream is down, the same refresh runs every 20 s.
  - Every query also refetches when the browser tab regains focus, if its data is older than 5 s.
  - All the BlueMeld tabs of a browser share one stream, so any number of tabs can be open over plain HTTP/1.1, which allows six connections to a host.

## Contents

- [1. Roles and permissions](#1-roles-and-permissions)
- [2. State machines](#2-state-machines)
- [3. Organization settings and their effects](#3-organization-settings-and-their-effects)
- [4. Data rules](#4-data-rules)
- [5. AI features](#5-ai-features)
- [6. Limits and validation](#6-limits-and-validation)
- [7. Sign-in and the shared shell](#7-sign-in-and-the-shared-shell)
- [8. Investigator app: workspace, maps and environment](#8-investigator-app-workspace-maps-and-environment)
- [9. Investigator app: the investigation board](#9-investigator-app-the-investigation-board)
- [10. Intel console](#10-intel-console)
- [11. Management portal](#11-management-portal)
- [12. Gold portal](#12-gold-portal)
- [13. Admin](#13-admin)
- [Appendix A. Known defects](#appendix-a-known-defects)

---

## 1. Roles and permissions

### 1.1 Who the caller can be

| Principal | How it signs in | Roles it carries |
|---|---|---|
| Person (user) | Local password (`POST /auth/login`) or OIDC (`/auth/oidc/start`, `/auth/oidc/callback`). Gets a browser session cookie. | Workspace roles (`investigator`, `lead`) per workspace. Organization roles (`intel`, `intel_lead`, `management`, `gold`, `admin`). A TLP clearance. Executor groups. |
| Service account (API client) | Client credentials (`POST /oauth/token`), then `Authorization: Bearer`. Refusals use OAuth 2.0's error codes, in the body's `detail` (`{"detail": {"error": "invalid_client"}}`): 400 `unsupported_grant_type`, 400 `invalid_request` (a JSON body that is not a JSON object: not JSON, not UTF-8, or a list or a string), 401 `invalid_client` (unknown, inactive or wrong credentials, or a Basic header that doesn't decode); 429 after too many failed secrets (6.3). | Scopes, and an optional workspace list (empty means every workspace). TLP clearance is always RED. No roles. |
| System | Internal only (worker jobs, coach). | None. Shown as "BlueMeld" or "Coach". |

Rules:

- A person can hold many roles at once. Rights are the union of them. For example, a lead of team A who is also Intel reads every board in the organization and edits team A's boards.
- `intel_lead` counts as Intel everywhere. `lead` counts as a workspace member everywhere.
- A person with the `gold` role and no executor groups gets the executor group `gold` automatically.
- Executor groups (for example `gold`, `netops`) live on the user record. They route approved action requests. A user can have groups without the `gold` role; such a user works the tasks routed to their groups, and nothing else in the Gold area.
- Deactivating a person or an API client signs them out: their sessions (a client's tokens) are deleted at once, so activating them again revives none, and an open live stream ends at its next check (4.19). An admin setting a person's password, on the Users page or in a users CSV, signs that person out everywhere too, except the admin's own session when it is their own password. Rotating a client's secret leaves its current tokens to expire within the hour (the Integrations page).
- A refused password sign-in always gets the same 401 "The email or password is wrong", whatever was wrong: no account with the email, a wrong password, an inactive account, an organization slug that doesn't exist, or an organization that signs in only with SSO (a right password there included), so the answer never confirms a password. Without an organization slug, sign-in looks for the email in every organization and signs in to the account whose password matches in an organization that allows local accounts. Failed sign-ins and failed client secrets are throttled (6.3).
- Browser sessions last `BLUEMELD_SESSION_HOURS` (default 12 hours) from sign-in, however active the person is. Client tokens last 1 hour. Unsafe methods (anything but GET, HEAD, OPTIONS) on a cookie session need the `x-csrf-token` header; bearer tokens do not. Without it, or with a stale one, the request gets 403 "The request's CSRF token is missing or out of date; reload the page and try again".
- Sessions are kept in the database, so they survive a restart of the app or the database. A restore from a backup (README, "Backups") brings back the sessions the backup holds: a session opened before the backup works again until it expires, and one opened after it is refused (401 "You are not signed in").
- `GET /me` returns the apps a person may open: `investigator` (has any workspace), `intel`, `management`, `gold` (gold role or any executor group), `admin`.
- `GET /me` also returns `user.show_advanced_tools`, the person's own choice to show the board's advanced tools (Part 9, "Show advanced tools"). A new person starts with it false, in the simpler view; everyone who existed before the setting did keeps the advanced tools (true). A service account's is always false.
- `GET /me` also returns `org.archived_at`: when the incident was archived read-only (2.20), or null while it is live.
- `GET /me` also returns `pictures`: the version of each profile picture in the organization, by person's id (4.26); `{}` for a service account. A person sets or removes their own with `POST` or `DELETE /me/picture`.
- `PATCH /me {show_advanced_tools}` saves that choice for the caller and returns the caller as `GET /me` does. It is the person's own: it follows them to every browser, changes nothing for anyone else, and is not audited (4.21). A field left out, or sent as null, stays as it is; a value that is not `true` or `false` (`"yes"`, `1`) is 422. It is for people only: a service account gets 403 "This endpoint is for people, not service accounts".

<!-- src: backend/bluemeld/core/principal.py, backend/bluemeld/core/router_auth.py, backend/bluemeld/core/router_me.py, backend/bluemeld/core/me.py, backend/bluemeld/core/throttle.py, backend/bluemeld/core/models.py -->

### 1.2 What each role can read

| Data | Investigator / Lead | Intel | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|
| Boards (cards, events, observables, evidence list, hypotheses, remediations) | Own workspaces | Every board in the org | A read-only live view of a board, only when a version it can see references that board, or any board when it reads boards live (3.12) | Boards with an approved action request routed to one of the user's executor groups, and, with the `gold` role, boards with an open or answered Ask-Gold ticket; on them, only the evidence their tasks cite | None | Boards in its workspaces, with `reports:read` (events and board replays need only `events:read`, observables need `observables:read`) |
| TTP reports (live) | Own workspaces | All | Never (versions only) | Never | None | `reports:read` |
| Versions | Own workspaces, any TLP, any state | All | Not superseded, within TLP clearance | None (a board's version list answers 403) | None | `reports:read`, any TLP |
| Systems, network map, environment | Own workspaces | All | None (COP map only) | None | None | `systems:read` |
| Link chart, campaigns | Own workspaces | Every workspace's chart; its campaigns too (named and edited, 2.15), not its positions or suggestions | None | None | None | None |
| Questions | Own workspaces | All workspaces | Those filed under a requirement: text, team, status, and when asked and answered (2.19) | None | None | None |
| Requirements (2.19) | Text and status on the list; on the team's plan also why each matters, the incident's answer and the team's, and the suggestions waiting | Whole: reasons, answers (the incident's and each team's) and their history, filed questions, suggestions | Whole: reasons, answers (the incident's and each team's) and their history, filed questions, suggestions | None | None | None |
| Teams' plans (2.21): the working theory, what we know, the hypotheses, and how many of the team's TTP reports fall under each tactic | Own workspaces | Every team's | Every team's | None | None | None |
| Threat actors | Curated actors, plus actors proposed by own workspaces | All, including proposals | Curated actors | None (403; an executor-group member without the `gold` role gets an empty list) | Empty list | Curated actors, with `reports:read` (an empty list without it) |
| Bulletins | Published bulletins delivered to own workspaces, within TLP clearance | All, including drafts | All published bulletins within TLP clearance | All published bulletins within TLP clearance | None | Published bulletins delivered to its workspaces, with `reports:read` |
| COP | Releases delivered to own workspaces, within TLP clearance | Everything | Live COP map and releases within clearance | None | None | Releases delivered to its workspaces, with `systems:read` |
| Action requests | Own workspaces | All | All; the evidence of those in its queues (endorsed to it, or decided since), and of an urgent one from the moment it is raised (2.9) | Approved, executed, or failed requests in their groups, a board's list included | None | With `actions:approve` in its workspaces, or on any board it can read |
| Profile pictures (4.26) | Everyone's in the organization | Everyone's in the organization | Everyone's in the organization | Everyone's in the organization | Everyone's in the organization | None (403) |
| Audit log | Own entries (`/admin/audit/mine`) | Own entries | Own entries | Own entries | Everything | Own entries |

<!-- src: backend/bluemeld/core/scoping.py, backend/bluemeld/core/markings.py, backend/bluemeld/ttp/actors.py, backend/bluemeld/bulletins/router.py, backend/bluemeld/cop/router.py, backend/bluemeld/actions/access.py, backend/bluemeld/actions/routes/requests.py, backend/bluemeld/linkchart/router.py, backend/bluemeld/linkchart/questions.py, backend/bluemeld/requirements/service.py (require_reader), backend/bluemeld/plan/access.py, backend/bluemeld/admin/routes/audit_log.py -->

### 1.3 Permissions matrix

"Own" means only in the caller's own workspaces. Footnotes follow each table. `backend/tests/authz_matrix.py` lists every API route with what each kind of caller gets (allowed, 403, 404 or 401) and the scopes a service account needs; `test_authz_matrix.py` checks the API against it.

#### Boards, cards, evidence, events

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Create a board | Own | Own | No | No | No | No | No | Intake only, `investigations:create` (creates a draft) |
| Deconfliction check before creating | Own | Own | No | No | No | No | No | No |
| Edit title, summary, management summary, assessment; open a draft | Own | Own | No | No | No | No | No | No |
| Post a note, excerpt, or query card | Own | Own | Posts an Intel card on any board | Same | Comment through its own route (1) | Replies only through the assistance queue | No | No |
| Edit a card's text | Own: the cards they wrote (2) | Same | Own Intel cards | Same | No | No | No | No |
| Pin or tag a card | Own | Own | Own Intel cards | Same | No | No | No | No |
| Delete a card (soft) | Own cards | Own cards, and on own boards any card a team member wrote | Own cards | Same | No | Own replies | No | No |
| Lock or unlock a card | Own | Own | Own cards | Same | No | Own replies, which it may not edit | No | No |
| Read a card's edit history (2.2), a deleted card's too | Own | Own | Yes | Yes | Cards its live view shows with their text (5) | On a board it reads | No | `reports:read` |
| Forget a card's edit history (2.2), a deleted card's too | No | Own | No | No | No | No | No | No |
| Upload evidence, promote a card to evidence | Own | Own | No | No | No | No | No | No |
| Download evidence bytes | Own | Own | Yes | Yes | Limited (3) | What its tasks cite (3) | No | `reports:read` |
| Edit an evidence caption (board not closed or merged) | Own | Own | No | Yes | No | No | No | No |
| Set the evidence type (board not closed or merged) | Own | Own | Yes | Yes | No | No | No | No |
| Mark evidence management-visible | No | No | No | Yes | No | No | No | No |
| Tombstone evidence | No | Own | No | No | No | No | No | No |
| Create, edit, delete events | Own | Own | No | Edit the management description only | No | No | No | No |
| Tag or untag observables on a board | Own | Own | No | No | No | No | No | No |
| Add findings: read a paste for its values and events, or save it all at once (4.23; saving: board not closed or merged) | Own | Own | No | No | No | No | No | No |
| Log a check (4.24; board not closed or merged) | Own | Own | No | No | No | No | No | No |
| Hypotheses, remediations | Own | Own | No | No | No | No | No | No |
| Link boards (`related`, `same_campaign`) | Own, same workspace only | Same | Any boards, across workspaces | Same | No | No | No | `links:write` plus `reports:read` |
| Delete a link (not `duplicate_of`) | Own | Own | Yes | Yes | No | No | No | No |
| Merge boards (consolidate, `duplicate_of`) | No | Own | Yes (same workspace only) | Same | No | No | No | No |
| Close or reopen a board | No | Own | No | No | No | No | No | No |
| Place or lift a board's legal hold (3.6) | No | Own | No | No | No | No | Any board in the organization (4) | No |
| Add or remove board members | No | Own | No | No | No | No | No | No |
| Adjacency list and Peek | Own | Own | Yes | Yes | No | No | No | No |
| Send presence, see who has the board open | Own | Own | Yes | Yes | No | On a board it reads | No | `reports:read` |
| Draft replay of a board | Own | Own | Yes | Yes | No | No | No | `events:read` via `/replay` |
| Ask the coach, rewrite, coach review (asking and rewrites: board not closed or merged) | Own | Own | No | No | No | No | No | No |
| Ask Gold | Own | Own | No | No | No | No | No | No |

1. Management comments go through `POST /management/investigations/{id}/comments`.
2. Only a card's author changes its text: a team member can't edit another member's note, nor a Management comment, Intel, Gold, coach, or system card (403 "Only the author can edit this card"). Pins and tags are the team's, on any card; an Intel author also pins and tags its own Intel card. Evidence cards are never editable (edit the caption instead).
3. Management can download an item only if (a) the Intel lead marked it management-visible and a version it can see references it, or (b) an action request in Management's queues cites it: one the {intel_cell} endorsed (`endorsed`, then `approved`, `denied`, `executed` or `failed`), or an urgent one from the moment it is raised (2.9). Any other request (a routine one still `raised`, or one `returned` or `declined`) opens nothing, and Management's queue sends such a request without its evidence. Management can see metadata (no bytes) of any evidence on a board it can view live. Gold and executors see, on a board they read, only the evidence their tasks cite (approved, executed or failed requests routed to their groups): the board's evidence list, the evidence on its cards, and metadata and downloads; other evidence is 404 to them. That holds for text evidence too, whose text is a card's body: such a card comes to them without its text (an empty body, no chips, no link to a query's search, no count of earlier texts, `text_withheld: true`), and its edit history is 404 to them. Anyone outside the team and Intel who can read a piece of evidence (Gold, Management, a service account) gets 403 from `PATCH /evidence/{id}`, whatever the body, an empty one included.

4. An admin reads no board, but places and lifts the legal hold of any board in the organization (`PUT /investigations/{id}/legal-hold`), also while the incident is archived, when a lead may not (2.20); the board page offers it to an admin who is also on the team.
5. Management reads the edit history of a card on a board it reads live (3.12), as long as its live view shows the card with its text: not a card that is text evidence, a coach card, or a deleted card. Anyone who may not read it gets 404 "The card was not found".

<!-- src: backend/bluemeld/boards/routes/cards.py, backend/bluemeld/boards/routes/checks.py, backend/bluemeld/boards/routes/evidence.py, backend/bluemeld/boards/routes/events.py, backend/bluemeld/boards/routes/findings.py, backend/bluemeld/boards/routes/links.py, backend/bluemeld/boards/routes/boards.py, backend/bluemeld/boards/routes/members.py, backend/bluemeld/boards/routes/remediations.py, backend/bluemeld/boards/links.py (_may_mark_duplicate), backend/bluemeld/boards/merge.py, backend/bluemeld/boards/holds.py, backend/bluemeld/boards/cards.py, backend/bluemeld/boards/evidence.py, backend/bluemeld/reports/routes/management_live.py, backend/bluemeld/reports/live_cards.py (shows_text), backend/bluemeld/core/scoping.py (get_evidence, readable_evidence), backend/bluemeld/boards/history.py (get_card_history, forget_history) -->

#### Observables and IOCs

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Flag or unflag an IOC (not once Intel set `yes` or `no`) | Own | Own | No (decides instead) | Same | No | No | No | No |
| Confirm, reject, or reset an IOC (`yes`, `no`, `unassessed`) | No (4) | No (4) | Any workspace | Same | No | No | No | No |
| Mark an observable `common` | No | Own | Yes | Yes | No | No | No | No |
| Change an observable's subtype | Own | Own | Yes | Yes | No | No | No | No |
| Add a relation between observables | Own | Own | Yes | Yes | No | No | No | No |
| Delete a relation | Own | Own | No | No | No | No | No | No |
| Name a custom observable type | Yes | Yes | Yes | Yes | No | No | Yes | No |
| Rename or delete a custom type | No | No | No | No | No | No | Yes | No |
| Import IOCs into a workspace | Own | Own | No | No | No | No | No | `investigations:create` |
| IOC vetting queue, cross-team overlaps | No | No | Yes | Yes | No | No | No | No |

4. A team member who asks for `yes` is treated as `flag` when the organization's IOC mode is `review_cell`; asking for `unassessed` is treated as `unflag`. Otherwise 403 "Only the {Intel cell} confirms or rejects IOCs" (the organization's label).

<!-- src: backend/bluemeld/observables/routes/board.py, backend/bluemeld/observables/routes/observable.py, backend/bluemeld/observables/routes/types.py, backend/bluemeld/observables/routes/workspace.py, backend/bluemeld/observables/routes/intel.py, backend/bluemeld/observables/service.py, backend/bluemeld/observables/relations.py, backend/bluemeld/observables/custom.py -->

#### TTP reports, review, versions

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Read TTP reports | Own | Own | All | All | No | No | No | `reports:read` |
| Create a TTP report | Own (board not closed or merged) | Same | No | No | No | No | No | No |
| Edit the team zone (draft or returned only) | Own | Own | No | No | No | No | No | No |
| Edit the Intel zone (final attribution, assessment, TLP) | No | No | While `submitted`, `intel_review`, `external_review` | Also while `with_management` | No | No | No | No |
| Edit management text during review | No | No | No | Yes | No | No | No | No |
| Run the check, submit | Own | Own | No | No | No | No | No | No |
| Waive a template or rubric gap (never "Pick the ATT&CK technique") | Own | Own | No | No | No | No | No | No |
| Waive a version-check item | No | No | No | Yes | No | No | No | No |
| Un-waive a template or rubric gap | Own | Own | No | Yes | No | No | No | No |
| Un-waive a version-check item (the Intel lead's waiver) | No (403) | No (403) | No | Yes | No | No | No | No |
| Withdraw (draft, returned, or accepted) | Own | Own | No | No | No | No | No | No |
| Reopen an accepted or withdrawn report | No | Own | No | No | No | No | No | No |
| Claim a submitted report | No | No | Yes | Yes | No | No | No | No |
| Return, hold, or forward from the Intel stage | No | No | Yes (5) | Yes | No | No | No | No |
| Forward into Management (creates a version) | No | No | No | Yes | No | No | No | `reports:review` from its own external stage |
| Read or preview the version draft | No | No | Yes | Yes | No | No | No | No |
| Edit the version draft (TLP, change note, management text, event management descriptions, evidence visibility) | No | No | No | Yes | No | No | No | No |
| Recall a version | No | No | No | Yes | No | No | No | No |
| Re-attribute (draft, returned, Intel or external review) | No | No | Yes | Yes | No | No | No | No |
| Re-attribute (with Management or accepted; creates a version) | No | No | Skipped with a reason | Yes | No | No | No | No |
| Comment on a report as Intel | No | No | Yes | Yes | No | No | No | No |
| Accept or return a version, bulk accept, request an update | No | No | No | No | Within clearance | No | No | No (external stages use `/reviews/{id}/decision`) |
| Comment, or suggest tying or untying an observable | No | No | No | No | On a board it opens live (3.12); a suggestion only on a report whose version it may see | No | No | No |
| Apply a suggestion | Own (report editable) | Own | No | No | No | No | No | No |
| Decline a suggestion (reason required) | Own | Own | Yes | Yes | No | No | No | No |
| Read versions, version replay | Own | Own | All | All | Within clearance, not superseded | No (6) | No | `reports:read` |
| Draft replay of a TTP report | Own | Own | Yes | Yes | No | No | No | `reports:read` |
| Export PDF, DOCX, storyboard, HTML replay | Own | Own | Yes | Yes | Within clearance | No | No | `reports:read` |
| Export STIX, MISP, JSON | Own | Own | Yes | Yes | No (403) | No | No | `reports:read` |
| Acknowledge a version | No | No | No | No | Yes | No | No | No |
| Edit or delete TTP templates | No | No | Yes | Yes | No | No | No | No |
| Technique hints | Own | Own | No | No | No | No | No | No |

5. Forwarding from the Intel stage to an external stage is open to any Intel analyst. In a pipeline whose only stage is `intel`, any analyst's forward accepts the report and makes its version without the version check, by design: the Intel cell is then the last stage, and its acceptance is the record (2.6).
6. Gold and executors open no TTP report or version: on a board they read, `GET /investigations/{id}/versions` answers 403.

<!-- src: backend/bluemeld/ttp/routes/reports.py, backend/bluemeld/ttp/routes/lifecycle.py, backend/bluemeld/ttp/routes/templates.py, backend/bluemeld/ttp/service.py, backend/bluemeld/ttp/editing.py, backend/bluemeld/reports/router.py, backend/bluemeld/reports/routes/intel_review.py, backend/bluemeld/reports/routes/replays.py, backend/bluemeld/reports/routes/version_drafts.py, backend/bluemeld/reports/routes/management.py, backend/bluemeld/reports/pipeline/, backend/bluemeld/integrations/routes/exports.py -->

#### Threat actors and briefs

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| List actors | Curated plus own proposals | Same | All | All | Curated | No (403) | Empty | Curated, with `reports:read` (an empty list without it) |
| Propose an actor (for a workspace) | Own | Own | No (403); without a `workspace_id` it adds a curated actor | Same | No | No | No | No |
| Create a curated actor, edit, curate, merge | No | No | Yes | Yes | No | No | No | No |
| Write the live brief | No | No | Yes | Yes | No | No | No | No |
| Publish a brief version | No | No | No | Yes | No | No | No | No |
| Read the live brief and published brief versions | No | No | Yes | Yes | If cleared for its TLP | No | No | No |
| Read each actor's latest brief as a team does (`GET /actor-briefs`: text and techniques only, 2.12) | Shared with the teams, within clearance | Same | No | No | No | No | No | No |
| Acknowledge a brief version | No | No | No | No | Within clearance | No | No | No |
| Actor replay | Own workspaces' versions | Same | All | All | Within clearance | No | No | No |

<!-- src: backend/bluemeld/ttp/routes/actors.py, backend/bluemeld/ttp/routes/briefs.py, backend/bluemeld/ttp/actors.py, backend/bluemeld/ttp/briefs.py, backend/bluemeld/ttp/actor_page.py -->

#### Action requests and Gold

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Raise (board open, not draft) | Own | Own | No | No | No | No | No | No |
| Resubmit a returned request | Own | Own | No | No | No | No | No | No |
| Endorse, return, decline | No | No | Yes | Yes | No | No | No | No |
| Approve (optionally narrower), deny | No | No | No | Approve an urgent request still `raised`, when the organization allows it (2.9) | Yes | No | No | `actions:approve` and owning an external stage marked "may approve actions" |
| Mark executed or failed | No | No | No | No | No | If the request's executor group is one of theirs (7) | No | `actions:execute`, on a request it can see (8) |
| Ask Gold | Own | Own | No | No | No | No | No | No |
| Reply to an Ask-Gold ticket | No | No | No | No | No | Gold role | No | No |
| Resolve an Ask-Gold ticket (9) | Own | Own | No | No | No | Gold role | No | No |
| Assistance queue | No | No | No | No | No | Gold role | No | No |
| Task queue | No | No | No | No | No | Gold role or any executor group | No | No |

7. The `gold` role is not needed: any person whose executor groups include the request's group can see it once approved, record the outcome, and read its board while it is approved. A board's request list (`GET /investigations/{id}/action-requests`) shows Gold and executors only their tasks: approved, executed or failed requests routed to their groups. The assistance queue and Ask-Gold replies still need the `gold` role.
8. Service accounts skip the executor-group check. They need `actions:execute` (403 "The token lacks the actions:execute scope; give the API client that scope" without it) and must see the request: `actions:approve` in its workspaces, or `reports:read` on its board.
9. An Ask-Gold ticket is visible to the Gold role and to whoever can read its board; they get 403 when they may not act on it. Anyone else (another team, Management) gets 404 from resolving it, as if it did not exist. Replying and the assistance queue check the role first: anyone without the `gold` role gets 403 "Only the Gold team can do this".

<!-- src: backend/bluemeld/actions/access.py, backend/bluemeld/actions/routes/requests.py, backend/bluemeld/actions/routes/assistance.py, backend/bluemeld/actions/service.py, backend/bluemeld/actions/execution.py -->

#### Bulletins

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Read bulletins released to a workspace | Own, within clearance | Own, within clearance | Yes | Yes | All published within clearance (Management list) | All published within clearance | No | Its workspaces, `reports:read` |
| Start a board from a bulletin | Own | Own | No | No | No | No | No | No |
| Draft, edit a draft or scheduled bulletin | No | No | Yes | Yes | No | No | No | `bulletins:draft`, own drafts only |
| Draft from TTP reports, set source reports, delete a draft or scheduled bulletin | No | No | Yes | Yes | No | No | No | No |
| Choose to name the source | No | No | No | Yes | No | No | No | No |
| Publish or schedule | No | No | No | Yes | No | No | No | No |
| Import indicators as a bulletin | No | No | Yes | Yes | No | No | No | `bulletins:draft` |
| Acknowledge a bulletin | No | No | No | No | Within clearance | No | No | No |

<!-- src: backend/bluemeld/bulletins/router.py, backend/bluemeld/bulletins/service.py, backend/bluemeld/core/markings.py, backend/bluemeld/integrations/routes/inbound.py, backend/bluemeld/reports/routes/acknowledgements.py -->

#### Environment, network map, link chart, COP

| Action | Investigator | Lead | Intel | Intel lead | Management | Gold | Admin | Service account |
|---|---|---|---|---|---|---|---|---|
| Read systems, environment, network map, system hub, merge suggestions | Own | Own | Yes | Yes | No | No | No | `systems:read` |
| A system's events | Own | Own | Yes | Yes | No | No | No | `events:read` |
| Create or edit systems, identifiers, merge, unmerge, split, runs-on | Own | Own | No | No | No | No | No | No |
| Subnets, services, trusts, baselines | Own | Own | No | No | No | No | No | No |
| CSV inventory import, diagram uploads, build map, accept or discard a proposal | Own | Own | Only COP uploads | Same | No | No | Only COP uploads | No |
| Save map positions (a system, a selection or a tile), reset one subnet's positions | Own | Own | No | No | No | No | No | No |
| Reset the whole map's positions | No | Own | No | No | No | No | No | No |
| Read the link chart (now or as of a day) | Own | Own | Yes, read-only | Yes, read-only | No | No | No | No |
| Chart positions, suggested links | Own | Own | No | No | No | No | No | No |
| Campaigns (name, edit, close, draft the theory, forget), campaign replay | Own | Own | Any workspace (2.15) | Same | No | No | No | No |
| Ask, answer, reopen a question | Own | Own | Any workspace | Same | No | No | No | No |
| Ask several teams, or all, one question (`POST /intel/questions`) | No | No | Yes | Yes | No | No | No | No |
| Remove a question | Own questions | Any in own workspace | Own questions | Same | No | No | No | No |
| Read the requirements (2.19) | What each asks and its status; on the team's plan, why, the incident's answer and the team's | Same | Whole, answers included | Same | Whole, answers included | No | No | No |
| Suggest a requirement, read the suggestions waiting | Yes | Yes | Yes | Yes | Adds directly instead | No | No | No |
| Approve or decline a suggested requirement | No | No | No | No | Yes | No | No | No |
| Withdraw a suggested requirement | Own | Own | Own | Own | No | No | No | No |
| Add a requirement directly | No | No | No | No | Yes | No | No | No |
| Edit, reorder, close or reopen a requirement | No | No | Yes | Yes | Yes | No | No | No |
| Answer a requirement, for the incident or for a team | No | No | Yes | Yes | Yes | No | No | No |
| Read a team's plan: the working theory, what we know and the hypotheses (2.21) | Own | Own | Any workspace | Same | Any workspace | No | No | No |
| See which teams' plans have something waiting for approval (2.21) | No | No | Yes | Yes | Yes | No | No | No |
| Add, edit, rule out or remove a fact or assumption | Own | Own | Any workspace | Same | Any workspace | No | No | No |
| Write the working theory | Suggests a change | Same | Directly, any workspace | Same | Directly, any workspace | No | No | No |
| Approve or decline a suggested change to the working theory | No | No | Any workspace | Same | Any workspace | No | No | No |
| Withdraw or replace a change one suggested to the working theory | Own | Own | No | No | No | No | No | No |
| Add or change a hypothesis (its tactic, words, why, the requirements it supports) | Suggests it | Same | Directly, any workspace | Same | Directly, any workspace | No | No | No |
| Say whether a hypothesis holds, remove one, or choose the hypotheses that support a requirement | No | No | Any workspace | Same | Any workspace | No | No | No |
| Approve or decline a suggested hypothesis, or a change to one | No | No | Any workspace | Same | Any workspace | No | No | No |
| Withdraw or reword a hypothesis, or a change to one, that one suggested | Own | Own | No | No | No | No | No | No |
| COP map | No | No | Yes | Yes | Yes (TTP lines within clearance) | No | No | No |
| COP systems, link candidates, link or unlink team systems, promote | No | No | Yes | Yes | No | No | No | No |
| Create a COP system, build the COP from CSV or diagram | No | No | Yes | Yes | No | No | Yes | No |
| Release the COP | No | No | No | Yes | No | No | No | No |
| List or read releases | No | No | Yes | Yes | Within clearance | No | No | No |
| See and diff releases delivered to a workspace, lookup | Own, within clearance | Own, within clearance | Yes | Yes | No | No | No | Its workspaces, `systems:read` |
| Import a release (within clearance) | Own | Own | Yes, on the team's behalf | Same | No | No | No | No |

<!-- src: backend/bluemeld/environment/routes/systems.py, backend/bluemeld/environment/routes/rows.py, backend/bluemeld/environment/routes/uploads.py, backend/bluemeld/environment/routes/network.py, backend/bluemeld/environment/uploads.py (load_upload), backend/bluemeld/linkchart/router.py, backend/bluemeld/linkchart/questions.py, backend/bluemeld/requirements/service.py, backend/bluemeld/cop/router.py, backend/bluemeld/cop/releases.py -->

#### Administration and libraries

| Action | Who |
|---|---|
| Organization settings, labels, pipeline, users, user CSV import, workspaces, workspace CSV import, API clients and secret rotation, webhooks, action catalog, ATT&CK import, full audit log, agent log, organization export, firm kit export and import (3.13), close-out package (4.17) | Admin |
| Archive and unarchive the incident (2.20) | Admin; on the host, the operator's `bluemeld archive` and `bluemeld unarchive` |
| `GET /events` (outbox feed) | Admin, or a service account with `feed:read` or `reports:read` (an account limited to some workspaces reads their events and the organization-wide ones) |
| Question bank and data-source catalog: read | Intel or admin |
| Question bank and data-source catalog: write; canned questions; coach pause and coach controls | Intel |
| TTP templates: write | Intel |
| Intel overview, queue, all boards, all TTP reports | Intel |
| Management dashboard, version lists, acknowledgements | Management |
| `GET /teams` (team names, codes, colours) | Management, Intel, Gold, admin see every team; a team member sees their own; a service account those it is limited to (every team when it is not) |

"Intel" in these tables means any member of the Intel cell, analyst or lead. By design, the cell's shared tools have no lead gate: any Intel member edits templates, the question bank, data sources and canned questions, writes an actor's live brief, edits the COP (systems, links, builds), and pauses or resumes the coach. The Intel lead's own gates are forwarding into {management}, the version draft and its waivers, the text for {management} during review and the Intel zone (all but the attribution) while the report is with {management}, recall, a re-attribution that makes a version, what {management} sees of a board (management-visible evidence, evidence captions, events' descriptions for {management}), publishing bulletins (and naming their source) and brief versions, releasing the COP, and approving an urgent action request before it is endorsed (2.9).

The ATT&CK import is the admin's and is audited (`admin.attack.imported`, with the technique count and version; the server's `bluemeld import-attack` writes the same entry in every organization as a system action). The technique catalog is shared by every organization on the server, by design: an import replaces it for all of them, and only the importing organization's pinned `attack_version` label changes (the server's import changes none).

<!-- src: backend/bluemeld/admin/access.py, backend/bluemeld/agents/router.py, backend/bluemeld/integrations/routes/live.py, backend/bluemeld/integrations/routes/exports.py, backend/bluemeld/boards/routes/workspaces.py, backend/bluemeld/admin/routes/catalog.py (import_attack), backend/bluemeld/cli.py (_import_attack), backend/bluemeld/ttp/routes/templates.py, backend/bluemeld/reports/routes/intel_lists.py -->

### 1.4 Service account scopes

| Scope | What it opens |
|---|---|
| `reports:read` | Boards and cards, TTP reports, versions (any TLP), version replays and exports, a TTP report's draft replay (`/ttp-reports/{id}/replay`), template list and resolved templates, a team's TTP reports on a technique (`/techniques?workspace_id=`, `/techniques/{id}?workspace_id=`), curated actors, action requests on readable boards, the bulletins delivered to its workspaces (`/workspaces/{id}/bulletins`), a workspace's people (`/workspaces/{id}/people`), the `/events` feed |
| `events:read` | Board events, a system's events, `/replay` for a board, a campaign (`same_campaign` links), or a workspace date range. It needs no other scope: `/replay` reads the boards with `events:read`. |
| `observables:read` | Board observables, workspace observables and the classifier index, observable detail, classifier with workspace boost |
| `systems:read` | Environment, systems, network map, system hub (its boards and events need `events:read` too), merge suggestions, the COP releases delivered to its workspaces, their diff, and COP lookup (`/workspaces/{id}/cop/releases`, `…/{release}/diff`, `/workspaces/{id}/cop/lookup`) |
| `reports:review` | Decide on reviews at an external stage it owns (`POST /reviews/{id}/decision`), including forwarding into Management. Reading a review addressed to its stage (`GET /reviews/{id}`) needs no scope. |
| `links:write` | Link boards (`related`, `same_campaign`) it reads with `reports:read` (without it the board is 404). Cannot mark duplicates or merge. |
| `bulletins:draft` | Create and edit its own bulletin drafts, import indicators as a bulletin |
| `actions:approve` | Read action requests in its workspaces (`GET /action-requests/{id}`). Approve or deny only if it owns a pipeline stage with "may approve actions"; such an account also reads {management}'s queue (`GET /management/action-requests`) for its workspaces, each request with its evidence. |
| `actions:execute` | Record an approved action request it can see (with `actions:approve` or `reports:read`) as executed or failed (`POST /gold/tasks/{id}/executed`, `/failed`). The only scope added for this; the others are reused. |
| `investigations:create` | Intake (`POST /workspaces/{id}/intake`), IOC import into a workspace |
| `feed:read` | The `/events` feed |

- `workspace_ids` limits every scope to those workspaces; the `/events` feed also gives such a client the organization-wide events (those of no workspace). Empty means the whole organization.
- Service accounts cannot act as workspace members: posting cards, editing, raising requests, or creating boards outside intake gets 403: "Service accounts cannot act as workspace members" on a workspace's routes, "Only the workspace's investigators can do this" on a board's (or the route's own message).
- Every read of a workspace's data needs a scope: its bulletins and people need `reports:read`, its delivered COP releases, their diff and lookup `systems:read`. Without it the client gets 403 "The token lacks the {scope} scope; give the API client that scope". Its workspaces' names and team codes (`/workspaces`, `/teams`) need none.
- A TTP report read by a service account leaves out the review internals (`stage`, `held`, `version_draft`), which are the Intel cell's; its `status_label` still says where it is.
- Service accounts read their own audit entries (`GET /admin/audit/mine`), as everyone does.
- The `/stream` SSE endpoint lets a client subscribe to `inv:` topics of the boards it reads (`reports:read`) and `ws:` topics of its workspaces (no scope needed), at every TLP.

<!-- src: backend/bluemeld/core/models.py, backend/bluemeld/core/scoping.py, backend/bluemeld/integrations/routes/live.py, backend/bluemeld/integrations/topics.py, backend/bluemeld/integrations/routes/inbound.py, backend/bluemeld/actions/access.py, backend/bluemeld/actions/routes/requests.py, backend/bluemeld/bulletins/router.py, backend/bluemeld/cop/router.py, backend/bluemeld/boards/routes/workspaces.py, backend/bluemeld/reports/routes/replays.py, backend/bluemeld/ttp/assemble.py, backend/bluemeld/boards/routes/techniques.py, backend/bluemeld/ttp/routes/templates.py, backend/bluemeld/integrations/routes/reviews.py, backend/tests/authz_matrix.py -->

### 1.5 Where clearance, membership, and settings change the answer

**TLP clearance.** Levels are ordered CLEAR (or WHITE) < GREEN < AMBER < AMBER+STRICT < RED. A user's default clearance is AMBER. Service accounts are always RED. Clearance filters Management-path reads, and what the {intel_cell} releases:

- Versions, the Management version list, the dashboard, and per-team scoreboards.
- Which boards Management may view live (only versions within clearance grant access, unless Management reads every board live, 3.12), and which items are badged "vetted".
- Actor counts, actor summaries, actor replay, the live brief and brief versions (by the brief's TLP), and the teams' actor briefs (`GET /actor-briefs`).
- COP releases and COP map TTP lines.
- Bulletins and COP releases, for every reader but Intel: a workspace's bulletins and its delivered COP releases (with their diff, import and lookup) for its team, the Management list of bulletins for Management and Gold, acknowledging a bulletin, and starting a board from one. One above the reader's clearance is left out of lists and is 404 when asked for by id.
- SSE messages that carry a `tlp` field.

Clearance does **not** filter: a team member's own workspace versions and reports (an AMBER-cleared investigator sees the team's RED versions, which the team wrote), anything Intel reads, exports by team members, or webhooks and the feed (an admin configures those).

**Workspace membership.** Membership decides almost every board, map, chart, and TTP right. Membership in one workspace never grants anything in another. Adjacency and merge suggestions never cross workspaces. Linking across workspaces is allowed only for Intel and service accounts. Intel reads every workspace, so a route only a workspace's members may use answers Intel 403, not 404.

**An archived incident.** While the organization is archived (2.20), every request that would change its data answers 409 "The incident is archived, so it is read-only", whoever sends it and whatever their role, before any other check but signing in (and a browser session's CSRF token). Signing out, a person's own preferences, profile picture and coach source, the presence heartbeat, unarchiving, and the admin's settings, people, service accounts, webhooks and boards' legal holds still work. Every read is answered as above.

**Organization settings.**

- `ioc_mode` changes what a team member's IOC flag does (section 3).
- `network_model` changes whether containment, identifiers, and merges propagate between teams through the COP (section 3).
- `model_policy` decides whether diagram reading, the rewrite, model-backed coaching, and the assistant's campaign drafts work at all (section 5).
- `coach_paused` (set by Intel) blocks on-demand coaching and rewrites with 409.
- `local_accounts = false` blocks password sign-in: every attempt gets the 401 "The email or password is wrong", a right password included (1.1). It can be turned off only while SSO (OIDC) is configured on the server.
- `allow_restricted_html_export` decides whether AMBER+STRICT and RED versions export as standalone HTML.
- `legal_hold` (the organization's, or a board's own) blocks tombstoning, forgetting a card's edit history, and the retention sweep.
- `management_view` decides which boards Management may open live: those a version it may see references, or every board (3.12).
- `intel_lead_approves_urgent` lets the Intel lead approve an urgent action request before it is endorsed (2.9).
- `allow_self_approval` lets whoever raised an action request decide on it (2.9).
- The pipeline decides which stages exist and who decides at each (section 2.6).

<!-- src: backend/bluemeld/core/principal.py, backend/bluemeld/core/scoping.py, backend/bluemeld/core/markings.py, backend/bluemeld/ttp/briefs.py, backend/bluemeld/ttp/actor_page.py, backend/bluemeld/cop/releases.py, backend/bluemeld/bulletins/router.py, backend/bluemeld/realtime.py, backend/bluemeld/integrations/routes/live.py -->

---

## 2. State machines

### 2.1 Investigation (board)

States: `draft`, `open`, `closed`, `merged`. A board is never submitted; its TTP reports are.

| From | To | Trigger | Who | Preconditions | Side effects |
|---|---|---|---|---|---|
| (new) | `open` | `POST /workspaces/{ws}/investigations`; `POST /bulletins/{id}/start-investigation` | Team member | Title required ("A title is the only required field"). Bulletin must be published, delivered to that workspace, and within the caller's clearance; the bulletin route's title defaults to "Hunt: <bulletin title>". One board per bulletin and workspace (a unique index): the bulletin route returns the board already started, followed through merges to the board it went into (200, `existing: true`), even when two people start at the same instant; the create route refuses a `bulletin_id` that already has a board there with 409 "#n was already started from this bulletin". The create route's `bulletin_id` must name a bulletin the team received (published by the organization and delivered to that workspace); any other (a draft, another team's, another organization's, one above the caller's clearance, an unknown id) is 404 "The bulletin was not found". | Next board number for the workspace. Creator becomes a board member. Optional hypothesis card and first note card. Outbox `investigation.created`. Audit `investigation.created`. The create route (not the bulletin route) queues the coach "open" trigger and can link to another own board, as `related` or `same_campaign` only (`duplicate_of`: 422 "A board becomes a duplicate only by consolidating it into the other board"). |
| (new) | `draft` | `POST /workspaces/{ws}/intake` | Team member, or service account with `investigations:create` | Payload is a JSON object | Title and summary from the mapping (title defaults to "Intake"). The raw payload (pretty-printed, cut to 100,000 chars) is posted as an excerpt card and promoted to evidence "Intake payload". The first 200 observable entries are confirmed; ones the board refuses are skipped. An event if a timestamp maps and reads. `origin_detail = intake`. Outbox `investigation.created`. Audit `investigation.created` and `evidence.created`. |
| `draft` | `open` | `PATCH /investigations/{id}` with `status: open` | Team member | — | Audit `investigation.opened_from_draft`. Any other `status` value is ignored. |
| `draft`, `open` | `closed` | `POST /investigations/{id}/close` (optional reason) | Lead | Not already closed or merged (409 "Only an open board can be closed") | System card "Closed. <reason>". `closed_at` set. Outbox `investigation.closed`. Audit `investigation.closed`. |
| `closed` | `open` | `POST /investigations/{id}/reopen` | Lead | Must be closed (409 "Only a closed board can be reopened") | System card "Reopened.". Outbox `investigation.reopened`. Audit `investigation.reopened`. |
| `closed` | `open` | Automatic | — | One of its TTP reports is returned by any stage, Management requests an update, or the Intel lead recalls its current version | A system card explaining why. No separate audit entry or outbox `investigation.reopened` for the reopen. |
| `draft`, `open`, `closed` | `merged` | `POST /investigations/{id}/merge`; `POST /investigations/{id}/links` with `duplicate_of`; `POST /intel/investigations/{id}/merge` | Lead of the workspace, or Intel (through `/links`, anyone else gets 403 "Only a lead or Intel can mark a duplicate") | Both boards in the same workspace and not the same board (422 "Boards must be different and in the same workspace"); not already merged (409 "This board is already merged"); the survivor was not merged into this board (422 "The board to keep was merged into this one, so this one cannot go into it"); neither changed by another merge meanwhile (409 "Someone else merged one of these boards at the same moment; reload them and try again") | See 4.12. Outbox `investigation.merged`. Audit `investigation.merged`. Board is terminal. |

What a closed or merged board blocks (its content is read-only): posting or editing cards, uploads, promotion, events, tagging, evidence caption and type edits, the assessment confidence, hypotheses, remediations, new TTP reports, the team's edits to its draft or returned TTP reports (fields, systems, observables, evidence and cited events), new action requests and the team's resubmission of a returned one, Ask Gold and Gold replies, Intel enrichment, Management comments, and asking the coach or a rewrite ("The board is closed; the coach answers only on an open board"). Errors: 409 "The board is closed" (or "Open the investigation to report from it" for new TTP reports, "Action requests are raised from an open investigation"). What it does not block (organizing the work): linking and unlinking, consolidation, withdrawing and reopening its TTP reports, TTP reports already in the pipeline, action requests already raised (2.9: every decision on them and the executor's outcome; their status cards and the containment event go on the closed board as system records, as a merge's card does), tombstoning, the Intel lead's management-visible mark and the rest of the version check's edits (the text for {management} and the events' descriptions for {management}, 2.6), marking observables common, the board's legal hold (3.6), and member changes. A draft board accepts everything except action requests.

<!-- src: backend/bluemeld/boards/routes/workspaces.py, backend/bluemeld/boards/routes/boards.py, backend/bluemeld/boards/investigations.py, backend/bluemeld/boards/guards.py, backend/bluemeld/integrations/intake.py, backend/bluemeld/bulletins/router.py, backend/bluemeld/bulletins/service.py, backend/bluemeld/core/markings.py, backend/bluemeld/boards/links.py, backend/bluemeld/boards/merge.py, backend/bluemeld/reports/routes/intel_boards.py, backend/bluemeld/reports/pipeline/flow.py -->

### 2.2 Card

**Kinds:** `note`, `excerpt`, `query`, `image`, `file`, `event`, `hypothesis` and `check`, which the team writes; `intel`, `management`, `gold`, `coach` and `system`, which another cell, the coach or BlueMeld writes.

| Event | Who | Rules and side effects |
|---|---|---|
| Create | Team (note, excerpt, query; a check through its own route, 4.24); Intel (intel card); system | The team author gets a 30-second lock at once, under which the composer goes on writing the card: that session keeps no earlier text (below). Extractor builds chips. Posting adds the team author as a board member. `@coach` in the text queues an on-demand coach run; when the coach can't run (paused, rate limited, or still answering the person's last question) the card is still created and the reply carries `coach_skipped` with the reason. A card can reply to a card and anchor to a TTP report on the same board only (422 "That card is not on this board", "That TTP report is not in this workspace", "That TTP report is not on this board"). Anyone but the team and Intel gets 403 "Only the team and the Intel cell post to a board". Tags as below. |
| Lock | Team, or the card's author | 409 "<name> is editing this card" if someone else holds an unexpired lock. A lock lasts 30 seconds and is renewed by each lock call or edit. A lock taken afresh, not renewed, begins an editing session (below), and so does a lock call on the lock the author got when posting the card. With `{"writing": true}` (the composer keeping the lock of the card it is still writing) the call renews the lock as an edit does, continuing the session. |
| Edit text | The card's author only (1.3 note 2); anyone else gets 403 "Only the author can edit this card" | Needs the lock (taken automatically). Evidence cards: 409 "This card is evidence; its content is immutable (edit the caption instead)". Re-extracts chips, keeping manual chips whose text is still present. Editing a hypothesis card changes its hypothesis too (empty: 422 "Write the hypothesis"). The first change of the text in an editing session keeps the text before it in the card's edit history (below). A check can't be emptied (422 "Say what you checked"); its other details don't change. |
| Search details | A query card's author only (403 "Only the author can edit this card") | `PATCH /cards/{id} {search: {span_from?, span_to?, link?}}` replaces the query's time span and link (4.24), evidence or not; its platform stays, and an empty `search` clears them. Any other kind: 422 "Only a query card records the time span and the link of its search". No lock needed. |
| Pin, tags | Team; the Intel cell on its own intel cards | No lock needed. Tags (also on create): max 20, each cut to 40 characters. |
| Delete (soft) | Author; a lead also deletes any card a team member wrote (a note, excerpt, query, image, file, event, hypothesis or check card posted by an investigator or lead) | Evidence cards: 409 "Evidence cards cannot be deleted; tombstone the evidence instead". Someone else's card: 403 "Only the author or a lead can delete a card", and for a lead a card another cell, an integration, the coach or BlueMeld wrote (Intel, Management, Gold, coach and system cards, an intake card, the event card of a containment): 403 "A lead can delete only cards the team wrote; only its author can delete this card". Deletes its chips, and a hypothesis card's hypothesis. The card keeps its edit history. Audit `card.deleted`. |
| Unlock | Team, or the card's author | Clears the lock only if the caller holds it. |
| Read its edit history (`GET /cards/{id}/revisions`) | Whoever reads the board: the team, Intel, Gold or an executor on a board they read (not for a card that is text evidence no task of theirs cites, 1.3 note 3), a service account with `reports:read`; Management for a card its live view shows with its text (1.3 note 5) | The card's earlier texts, newest first, each with who edited it (`edited_by`, and `edited_by_name`, the name shown then) and when (`edited_at`); the card's text now (`body`) and `deleted_at`; and whether the caller may forget the history (`can_forget`: a lead of the card's team). Each earlier text is followed by the next newer one, and the newest by the text now, so each edit can be compared with what it left. A deleted card's history stays readable. Not audited, as the earlier text of a version is not. Anyone else: 404 "The card was not found". |
| Forget its edit history (`DELETE /cards/{id}/revisions`) | A lead of the board's team | Deletes every earlier text, a deleted card's too, and on a closed board too, as a tombstone removes evidence; `revision_count` becomes 0. Not under the organization's or the board's legal hold (409 "Legal hold is in effect; the card's history cannot be forgotten"). Anyone else who reads the card gets 403 "Only a lead of the team can forget a card's history"; anyone who doesn't, 404. Audit `card.history_forgotten` with how many earlier texts went (`revisions`). |

Card kinds: `note`, `excerpt`, `query`, `image`, `file`, `event`, `hypothesis`, `check`, `intel`, `management`, `gold`, `coach`, `system`. A team can only create `note`, `excerpt`, and `query` directly through `POST /investigations/{id}/cards` (anything else, `check` included, becomes `note`); a check is logged through `POST /investigations/{id}/checks` (4.24). A query card may carry a `platform` (max 120 chars), and the time span it searched and a link to the search (`span_from`, `span_to`, `link`; set by Add findings, 4.23, or its author's search details). A check is never evidence: promoting one is 409 "A check records a search that found nothing, so it is never evidence".

**Edit history.** A card keeps one earlier text per editing session, never one per autosave:
- **An editing session** begins with an edit lock taken afresh: a lock call when the caller holds no live lock on the card (opening the card editor), or an edit made without one, which takes the lock. A lock call on the lock the author got when posting the card begins one too. Renewing the lock, by a lock call, an edit, or the composer keeping it (`writing`), continues the session. It ends when the lock is released or lapses, 30 s after its last renewal; the next lock or edit begins another.
- **The session's first change of the text** keeps the text from before the session: the earlier text, who edited it (their id and their name as shown) and when. Its later saves keep nothing more, and saving the same text keeps nothing. Two saves of one session at the same instant keep one (4.22).
- **The session that posts a card keeps nothing**: the lock the team author gets at once covers the composer writing the card, whose saves are its first text, not edits. The composer keeps that lock while it writes (`POST /cards/{id}/lock` with `{"writing": true}` every 20 s, Part 9). The session ends when the composer lets the lock go (Enter), when the lock lapses (the composer closed, or its renewals stopped), or when the card editor's lock call takes it over: a comment on a TTP report, whose lock is never let go, edited within 30 s still keeps the text it was posted with.
- **The card counts its earlier texts** in `revision_count`, on every card the API returns (0 for a card never edited; Management's live view says 0 for a card that is text evidence, 3.12). The stream shows **edited** on a card that has any (Part 9).
- **Where it goes:** a deleted card keeps it; a lead may forget it (above); tombstoning the card's evidence deletes it with the card's text (2.3); a merge moves it with the card (4.12); the retention sweep removes it with the board (3.6); the organization export includes it (`card_revisions`, 4.17). Cards made before histories were kept (migration `0017_card_revisions`) have none.

<!-- src: backend/bluemeld/boards/cards.py, backend/bluemeld/boards/card_locks.py, backend/bluemeld/boards/routes/cards.py, backend/bluemeld/boards/models.py, backend/bluemeld/boards/searches.py, backend/bluemeld/boards/evidence.py (promote_evidence), backend/bluemeld/boards/history.py, backend/bluemeld/reports/live_cards.py, backend/bluemeld/migrations/versions/0017_card_revisions.py -->

### 2.3 Evidence

| From | To | Trigger | Who | Preconditions | Side effects |
|---|---|---|---|---|---|
| (new) | active | Upload (`POST /investigations/{id}/evidence`), promote a card, create an event from a card, intake | Team; for intake, its caller (a service account with `investigations:create` too) | Board not closed or merged (409 "The board is closed"); size limit (413 "Files are limited to <n> MB"); promote needs non-empty text (422 "The card is empty, so there is nothing to keep as evidence") and not a coach or system card (409 "Coach and system cards are never evidence") or a check (409 "A check records a search that found nothing, so it is never evidence"); promoting a card that already is evidence returns that evidence | SHA-256 and size recorded. Object written once. Evidence type guessed. A `note` card becomes `excerpt`. Audit `evidence.created` with hash and size. |
| active | active (management-visible on or off) | `PATCH /evidence/{id}`, or the version draft | Intel lead | Not tombstoned: `PATCH` answers 409 "Tombstoned evidence cannot be shown"; the version draft leaves a tombstoned item as it is | Audit `evidence.management_visible` (PATCH route only). |
| active | tombstoned | `POST /evidence/{id}/tombstone` | Lead (anyone else who reads it: 403 "Only a lead can tombstone evidence") | No legal hold on the organization or the board (409 "Legal hold is in effect; evidence cannot be tombstoned", checked first); reason required (422 "A reason is required") | Raw text cleared, management visibility cleared, object deleted once the tombstone is saved, unless object lock forbids it (then kept but never served). Card body cleared, card marked `tombstoned`, chips removed, and the card's edit history deleted (a note edited before it was made evidence may hold the same text). Audit `evidence.tombstoned` with reason, hash, and whether the object was locked. Downloads now return 410 "This evidence was tombstoned; only its hash and audit trail remain". Tombstoning twice changes nothing, except that it deletes an object a failed delete left. |

<!-- src: backend/bluemeld/boards/evidence.py, backend/bluemeld/boards/history.py (delete_history), backend/bluemeld/boards/routes/evidence.py, backend/bluemeld/storage.py -->

### 2.4 Event

| Event | Who | Rules and side effects |
|---|---|---|
| Create | Team. An executed action request records its `containment` event, on a closed board too (2.9); intake records one at the payload's time | See 4.11 for fields. With `card_id` (a card on this board, 422 "That card is not on this board"; not a check, 422 "A check records a search that found nothing, so no events are made from it"), the card's content, promoted to evidence if it is not already, is added to the event's evidence. Posts an `event` card. When it has a source or target system, posts overlap cards (4.6). Publishes a map refresh. |
| Edit | Team | 409 "A TTP report under review cites this event; it is frozen until the report comes back" while any citing report is `submitted`, `intel_review`, `external_review`, or `with_management`; 409 "The board is closed" on a closed or merged board. A containment event can be edited like any other. |
| Edit management description | Intel lead outside the team (`PATCH /events/{id}`; a lead who is also on the team edits as the team) | Only the description for management changes; allowed even while frozen; 409 "The board is closed" on a closed or merged board. The version check (2.6) also writes it, on a closed board too. |
| Delete | Team | Frozen and closed-board rules apply. Containment events created by an action request cannot be deleted (409 "Containment events are recorded from executed action requests"). Linked cards are kept but marked `event_deleted`. The event is removed from every TTP report that cited it. Audit `event.deleted`. |

Accepted reports do not freeze their events; their versions already froze a snapshot.

<!-- src: backend/bluemeld/boards/events.py, backend/bluemeld/boards/routes/events.py -->

### 2.5 Observables, IOC state, and board confirmation

An observable is unique per workspace by `(type, value)`. Its IOC state is one of `unassessed`, `candidate`, `yes`, `no`. Only `yes` flows to bulletins drafted from TTP reports, STIX indicators, and MISP attributes.

| From | To | Trigger | Who | Rule |
|---|---|---|---|---|
| `unassessed` (an Intel `unassessed` included) or `candidate` | `candidate` | `flag` | Team | When the IOC mode is `fusion_confirms` |
| `unassessed` (an Intel `unassessed` included) or `candidate` | `yes` | `flag` | Team | When the IOC mode is `review_cell` |
| a team-set `yes` | `yes` | `flag` | Team | No-op: nothing is recorded or audited |
| `candidate`, or a team-set `yes` | `unassessed` | `unflag` | Team | |
| `yes` or `no` set by Intel | (unchanged) | `flag` or `unflag` | Team | 403 "The {Intel cell} set this IOC decision; ask them to change it". Once the Intel cell has decided, only it changes the value's IOC state (an Intel `unassessed` hands it back to the team). The tag menu and the Observables tab hide their flag controls for such a value. |
| any | `yes`, `no`, `unassessed` | decision | Intel | Always allowed, any workspace |

Only the Intel cell sets `no`, so there is no team-set `no`. Anyone outside the team who sends `flag` or `unflag` gets 403 "Only the workspace's hunters flag IOCs" or "Only the workspace's hunters unflag IOCs". A decision on a value someone else decided after this request read it is 409 "Someone else decided on this value at the same moment; reload it to see the decision".

Every change records who, which role (`team` or `intel`), when, and an optional note (max 2,000 chars), and writes audit `observable.ioc`. Setting `ioc: true` while tagging, while adding an observable to a TTP report, or in Add findings (4.23), is a `flag`; on a value the Intel cell has decided, the flag is skipped and the value is still tagged.

**Confirmation on a board.** Tagging links an observable to a board with a mark (`observed`, `derived`, `hypothesized`), evidence ids from that board, and a note. Untagging removes the link and the manual chips for it on that board. Each of a board's observables (`GET /investigations/{id}/observables`, and the row the tag and edit routes return) carries the other boards that confirm it, as far as the caller may read them: `other_investigations` counts them all, and `other_boards` lists them as `{id, number, title, status}`, open ones first and then the most recently active, at most 20 (the count is not capped). A board the caller can't read is in neither. **Chips (mentions)** are `auto` (rebuilt on every card save) or `manual` (from the tag menu, kept while their text is still on the card). A manual span replaces an auto chip it retypes or cuts across; nested spans (an address inside a URL) both stay.

**Common.** A lead or Intel can mark an observable `common` (audited). Common observables never count for adjacency, deconfliction, overlap cards, cross-team overlaps, or the link chart.

**Relations (links between two values).** A relation says how one value relates to another of the same workspace: `resolves_to` (a name and the address it resolves to), `parent_of` (a process and one it started), `contains` (an archive, a message or a disk and what is in it), or `related_to`. People record one from a board's Observables tab or the mind map (**Link to another value**, Part 8 and 9); an asset-list row records a name resolving to an address (4.5). `POST /observables/{id}/relations {to_id, verb, evidence_ids?, note?}` (201 `{id, verb, from_id, to_id}`), by a member of the first value's workspace or the Intel cell (anyone else who reads it: 403 "You are not allowed to do this"):
- the other value must be one the caller may read (404 "The observable was not found" otherwise, as for the first); the two must be different observables of one workspace (422 "Relate two different observables in one workspace": for the Intel cell, who reads every workspace, two values of two workspaces too), and the verb one of the four (422 "The relation must be one of resolves_to, parent_of, contains, related_to");
- evidence must be live evidence on the workspace's boards (422 "Evidence must come from this team's boards"), and the note is cut to 2,000 characters;
- recording the same relation again (same two values, same verb) returns it, adding the new evidence and replacing the note with a new one that isn't empty. An asset list's row never replaces a note: it records its own ("Named on one row of an asset list") only on a relation it makes.

`DELETE /observable-relations/{id}` removes one (a member of its workspace; 404 "The relation was not found", the same for one in a workspace the caller can't see as for one that doesn't exist; the Intel cell gets 403 "Only the workspace's members can do this"). Both are audited when a person records or removes one (`observable.related`, `observable.unrelated`, with the other value and the verb; an asset list's are part of its import) and announced on `ws:`. A value's relations come with its page (`GET /observables/{id}`) and with each of a board's observables (`relations`) for a caller who reads the whole board (the team, the Intel cell, a scoped service account; Gold and executors, who read a board only for a question or a task, get none, as the other value could come from a board they can't read), seen from that value: `{id, verb, direction, other, evidence_ids, note}`, `direction` `out` when it points from the value ("resolves to the other") and `in` when it points to it. A relation between values that two boards tagged connects those boards on the link chart (4.8); a `resolves_to` between identifiers of two systems suggests merging them (4.5).

<!-- src: backend/bluemeld/observables/service.py, backend/bluemeld/observables/relations.py, backend/bluemeld/observables/views.py (relations_of), backend/bluemeld/observables/routes/board.py, backend/bluemeld/observables/routes/observable.py, backend/bluemeld/observables/models.py, backend/bluemeld/core/scoping.py (team_evidence) -->

### 2.6 TTP report

States: `draft`, `submitted`, `intel_review`, `external_review`, `with_management`, `returned`, `accepted`, `withdrawn`. "Under review" means `submitted`, `intel_review`, `external_review`, `with_management`. The team edits only `draft` and `returned`.

The pipeline is an ordered list of stages per organization. The default is `[intel, management]`. The first stage is always `intel`. Entering a stage sets the status: an internal Intel stage gives `submitted`, an internal Management stage gives `with_management`, any external stage gives `external_review`. Entering a stage clears `held`, opens a review row, emits `ttp_report.stage_changed`, and (for Management) tells Management a version is waiting.

| From | To | Trigger | Who | Preconditions | Side effects |
|---|---|---|---|---|---|
| (new) | `draft` | `POST /investigations/{id}/ttp-reports` | Team | Board not closed or merged (409 "Open the investigation to report from it"); technique, events, and cards valid | Next TTP number for the workspace. Autofill (4.14). Outbox `ttp_report.created`. Audit `ttp_report.created`. |
| `draft`, `returned` | `submitted` | `POST /ttp-reports/{id}/submit` | Team | Report `draft` or `returned` (409 "Only a draft or returned TTP report can be submitted"); no open, blocking, unwaived gap (409 "Fill or waive the required items before submitting", with the gap list; the computed gaps are saved so they can be waived) | `submitted_at` set, feedback cleared. Enters the first stage. Card "<key> <technique> submitted to <stage label>." Outbox `ttp_report.stage_changed`, `ttp_report.submitted` (with the waived-gap count). Audit. |
| `submitted` | `intel_review` | `POST /intel/ttp-reports/{id}/claim` | Intel | Status is `submitted` (otherwise a no-op, not audited) | Review row records who claimed it. Audit `ttp_report.claimed`. |
| `submitted`, `intel_review` | (held flag on or off) | `POST /intel/ttp-reports/{id}/hold` | Intel | Stage is the Intel stage | Note stored on the review row. Holding a report that was not held posts a system card on the origin board, "<key> is on hold with <stage label>; it stays under review." (meta `{type: status, status: held}`; not the note, which stays the stage's; skipped if the origin is closed); holding it again and releasing it post nothing. No webhook. Audit `ttp_report.held` or `.unheld`. Status does not change. |
| `submitted`, `intel_review` | `returned` | `POST /intel/ttp-reports/{id}/return` | Intel | Stage is the Intel stage; feedback or at least one question (422 "A return needs feedback or at least one question") | Review closed as `return`. Stage cleared. `returned_feedback` = stage label and key, feedback, questions, time (and the version, for a {management} return). Card "<key> returned by <stage label>." with the feedback, on the origin board (reopens it if closed). Outbox `ttp_report.returned`. Audit. |
| `submitted`, `intel_review` | `external_review` | `POST /intel/ttp-reports/{id}/forward` | Intel | Next stage is external | Review closed as `forward`. Enters the stage. Audit `ttp_report.forwarded`. |
| `submitted`, `intel_review`, `external_review` | `with_management` | Forward | Intel lead (an analyst gets 403 "Only the Intel lead forwards to Management"), or the external stage's service account | Next stage is Management. The Intel lead's version check has no open blocking item (409 "The version check has open items"; the items are saved). External stages skip the check. | Creates version n (2.8). Enters Management with that version. Audit `ttp_report.forwarded` with the version number. |
| any stage | `accepted` | Forward from the last stage, or an external `accept` | Stage owner | No next stage (an `accept` from another stage: 409 "Only the last stage accepts") | Reuses the pending Management version, or creates one without the version check. Then accepted (below). |
| `external_review` | `returned`, held, next stage, `accepted` | `POST /reviews/{id}/decision` (`return`, `hold`, `forward`, `accept`) | The service account that owns that stage, with `reports:review` | A review of a stage it owns (otherwise 404 "The review was not found"); review undecided and current (409 "This review is already decided"); a decision of the four (422 "The decision must be return, hold, forward or accept") | As for the Intel actions; a hold's note is the `feedback`. A person posting here gets 403 "External stages decide through a service account"; the Intel cell's own hold, return and forward get 409 "This report is with an external stage". |
| `with_management` | `accepted` | `POST /management/versions/{id}/accept`, or bulk `POST /management/versions/accept` (the first 200 distinct ids; each is accepted or skipped with its reason, an unknown or invisible one as "The version was not found") | Management (cleared) | Version `pending`, report `with_management`, version is current (409 "This version is not awaiting a decision") | Version accepted. Report `accepted_at`, current version set, stage and feedback cleared. Card "<key> accepted as vN." (skipped if the origin is closed). Outbox `version.accepted`. Audit. |
| `with_management` | `returned` | `POST /management/versions/{id}/return` | Management | Version `pending` and report `with_management` (409 "This version is not awaiting a decision"); feedback or a question (422 "A return needs feedback or at least one question") | Version `returned` with feedback and questions. Then as an Intel return. Outbox `ttp_report.returned` and `version.returned`. |
| `accepted` | `returned` | `POST /management/versions/{id}/request-update` | Management | Report `accepted` (409 "Only an accepted report can be returned for an update"); the version is current (409 "A newer version exists; request the update on that one"); feedback or a question (422 "A request for more information needs feedback or a question") | Version keeps state `accepted`, by design: it stays the record {management} accepted, live on the dashboard and in actor summaries, until a newer version is accepted or it is recalled. The version records the request. Feedback marked `after_accept`. Origin card "<stage label> requested more information on <key>." with the feedback (reopens a closed board). Outbox `ttp_report.returned`. Audit `ttp_report.update_requested`. |
| `with_management`, `accepted` | `returned` | `POST /intel/versions/{id}/recall` | Intel lead (anyone else: 403 "Only the Intel lead can recall a version") | Version `pending` or `accepted` (409 "Only a pending or accepted version can be recalled"); reason required (422 "A recall needs a reason") | Version `recalled`. If it was current: the current version falls back to the newest other accepted version (or none), whatever the report's status (a recall of a withdrawn or reopened report's version changes only that); when the report was with Management or accepted, it is also returned: the open review, if any, closes as `recall`, the feedback (from the {intel_cell}) is the reason, and the origin card says "<key> vN was recalled by {intel_cell} for correction." with the reason (reopening a closed board). Outbox `version.recalled`. Audit. |
| `draft`, `returned`, `accepted` | `withdrawn` | `POST /ttp-reports/{id}/withdraw` | Team | Not under review, not already withdrawn (409 "Only a report that is not under review can be withdrawn"); reason required (422 "Say why (for example: duplicate of another report)") | Outbox `ttp_report.withdrawn`. Audit. When the report's current version is `accepted` (an accepted report, one returned for an update, or one reopened), that version is recalled with the withdrawal's reason, with a recall's side effects: state `recalled`, the current version falls back to the newest other accepted version (or none), outbox `version.recalled`, audit `version.recalled`, and {management}'s pages update. No card. Withdrawn reports drop out of the board's report list (unless asked for), TTP counts, technique counts, adjacency, map lines, and the chart. The workspace report list still includes them. |
| `accepted`, `withdrawn` | `draft` | `POST /ttp-reports/{id}/reopen` | Lead | Report `accepted` or `withdrawn` (409 "Only an accepted or withdrawn report can be reopened") | Reason cleared. Audit `ttp_report.reopened` (with the state it was in). The next forward creates the next version. |
| any but `withdrawn` | (actor changed) | `POST /intel/ttp-reports/reattribute` | Intel | See 4.16 | See 4.16. |

A returned report always restarts at the first stage when resubmitted.

Two paths make a version without the Intel lead's version check, by design. In a pipeline whose only stage is `intel`, any Intel analyst's forward accepts the report and creates its version: the Intel cell is the last stage. An external stage that forwards into {management} skips the check too, because it cannot edit the version; the version takes the Intel lead's draft (or the defaults, 2.8).

**The version check edits the team's live data**, by design: the Intel lead's save of the version draft (`PUT /intel/ttp-reports/{id}/version-draft`) writes the report's text for {management}, the cited events' descriptions for {management}, and which cited evidence is management-visible, on the team's board at once. Each save that changes any of these tells the team with one system card on the origin board (meta `{type: version_check}`, anchored to the report), however many fields it changed: "<name> ({intel_cell} lead) changed what {management} sees of <key>, in the version check:", then a list with one line per change: "the text for {management}", "the description for {management} of the <kind> event at <YYYY-MM-DD HH:MM> UTC" (or "(time unknown)"), and 'evidence "<caption or file name>": released to {management}' or "withheld from {management}" (an item with neither is named "pasted text"). A save that changes none of them (the TLP, the change note, or the same values again) posts nothing. The card is recorded on a closed origin board too, which stays closed; a merged board gets none. Every save is audited (`version_draft.updated`). A withdrawn report's draft can't be saved (409 "The report is withdrawn").

The Intel cell's hold, return and forward need the report in the Intel stage. In any other state they answer 409: "The report is not in review", "This report is with an external stage", or "The report is not with the Intel cell" (Management has it). Likewise its edits of the Intel zone (`PATCH /intel/ttp-reports/{id}`) on a report that is not under review answer 409 "The Intel cell edits a report only while it is under review". While {management} has the report (`with_management` or `accepted`), an Intel edit of its attribution answers 409 "{management} has this report: use Re-attribute to move it to another actor (a new version goes to {management} for a decision)".

The team sees only a status label: "Under review: <stage label>", "Returned by <stage label>", "Accepted (vN)", or the state's name, capitalized ("Draft", "Withdrawn"). Stage internals (`stage`, `held`, `version_draft`) are returned only to the Intel cell. The team does see the Intel zone fields on its own report (final attribution, Intel assessment, TLP) and the returned feedback.

<!-- src: backend/bluemeld/reports/pipeline/, backend/bluemeld/reports/routes/intel_review.py, backend/bluemeld/reports/routes/version_drafts.py, backend/bluemeld/reports/routes/management.py, backend/bluemeld/integrations/routes/reviews.py, backend/bluemeld/reports/console.py (save_version_draft), backend/bluemeld/reports/stages.py, backend/bluemeld/ttp/routes/reports.py, backend/bluemeld/ttp/routes/lifecycle.py, backend/bluemeld/ttp/service.py, backend/bluemeld/ttp/assemble.py -->

### 2.7 Review gaps and waivers

| Source | Computed when | Blocking | Who waives |
|---|---|---|---|
| `template` (core fields, required template fields, required one-of groups) | `POST /ttp-reports/{id}/check` and submit | Yes | Team, with a reason, except `core_technique` ("Pick the ATT&CK technique", 422 "Pick the technique: a TTP report cannot be submitted without one"; it blocks even if an older build stored a waiver on it) |
| `rubric` (recommended fields and groups) | Same | No | Team, with a reason |
| `version` (Intel lead's check) | A version-draft read computes it without storing it; a version-draft save and a forward into Management store it | Yes | Intel lead, with a reason, except `v_management_text`, `v_tlp`, `v_change_note` (422 "This item cannot be waived") |

Gaps are upserted by (source, code, target). A gap that no longer applies is closed but keeps its waiver; if it reappears, the waiver still applies. Stored `template` and `rubric` gaps are also re-checked on every change to a draft or returned report: one the change fills closes at once, the others take the current text, and nothing new is stored (only Check and Submit store). Every gap the API returns carries `waivable`. A waiver needs a reason (422 "A waiver needs a reason"); the team waives only its own gaps (anyone else: 403 "Only the team can waive its gaps"), and only the Intel lead the version check's (403 "Only the Intel lead can waive version-check items"). Un-waiving (`DELETE /ttp-reports/{id}/gaps/{gap}/waive`) needs a team member or the Intel lead; a version-check item's waiver is the Intel lead's, so only the Intel lead withdraws it (403 "Only the Intel lead can withdraw a waiver of a version-check item"). Un-waiving a gap that is not waived changes nothing. Version gaps are hidden from everyone but Intel. Waivers and un-waivers are audited (`gap.waived` with the reason, `gap.unwaived`, each with the gap's code).

<!-- src: backend/bluemeld/reports/gate.py, backend/bluemeld/reports/pipeline/submission.py, backend/bluemeld/reports/routes/version_drafts.py, backend/bluemeld/ttp/routes/lifecycle.py, backend/bluemeld/ttp/editing.py -->

### 2.8 Version

States: `pending`, `accepted`, `returned`, `recalled`, `superseded`. Numbers run 1, 2, 3 per TTP report and are never reused.

| From | To | Trigger | Side effects |
|---|---|---|---|
| (new) | `pending` | Forward into Management; re-attribution of a report with Management or accepted; acceptance at a last stage with no pending version | Any older `pending` version becomes `superseded`. Freezes the snapshot, management text, TLP (draft TLP, else the report's TLP, else AMBER), change note (the draft's; with the check skipped and no note in the draft, "Initial version" for v1 and empty after), title "<key> <title or technique>". Writes version refs (4.15). Compiles replay keyframes. Resets the version draft (keeps TLP, clears the change note). Outbox `version.created`. Audit `version.created`. |
| `pending` | `accepted` | Management accept, last-stage accept, re-attribution with no Management stage | Records who and when. |
| `pending` | `returned` | Management return | Records feedback and questions. |
| `pending`, `accepted` | `recalled` | Intel lead recall; the team's withdrawal of a report whose current version is accepted (2.6) | Records reason (the withdrawal's reason for a withdrawal). |
| `pending` | `superseded` | A newer version is created | Superseded versions are hidden from every list. |

**The version's TLP after v1.** Creating a version keeps its TLP in the version draft, so the next version takes the draft's TLP: after v1, changing the Intel zone's TLP no longer changes the next version's TLP. This is by design: the version check's TLP is the marking the Intel lead sets for {management}, and the lead changes it there.

Reading a version in the Management portal writes audit `version.read` (at most once per person and version in 10 minutes, 4.21); replaying a version, in any app, writes `version.replayed`; exporting writes `version.exported`.

<!-- src: backend/bluemeld/reports/pipeline/, backend/bluemeld/reports/models.py, backend/bluemeld/reports/routes/management.py, backend/bluemeld/reports/routes/versions.py, backend/bluemeld/integrations/routes/exports.py -->

### 2.9 Action request

States: `raised`, `endorsed`, `returned`, `declined`, `approved`, `denied`, `executed`, `failed`. Open states: `raised`, `endorsed`, `approved`.

| From | To | Trigger | Who | Preconditions | Side effects |
|---|---|---|---|---|---|
| (new) | `raised` | `POST /investigations/{id}/action-requests` | Team | Board `open` (409 "Action requests are raised from an open investigation"); an enabled catalog action (422 "Pick an action from the catalog"); a target (422 "A target is required"; cut to 500 characters); urgency `routine` or `urgent` (422 "The urgency must be routine or urgent"); evidence, remediation, and TTP report from this board or workspace (422 "Evidence <id> is not on this board", "That remediation is not on this board", "That TTP report is not in this workspace"); scope cut to 5,000 and justification to 10,000 characters | Executor group copied from the action type. Target resolved (4.5). History entry. System card "Action request raised: <action> on <target> (urgent).". Outbox `action_request.raised` (urgent flag). Audit. |
| `raised` | `endorsed` | `POST /action-requests/{id}/endorse` | Intel (anyone else who sees it: 403 "Only the Intel cell can do this") | — | Optional Intel note. Card "<action> on <target>: endorsed by the {intel_cell}, awaiting approval." Outbox `action_request.endorsed`. Audit. |
| `raised` | `returned` | `POST /action-requests/{id}/return` | Intel | Note required (422 "Say what evidence is missing") | Card "<action> on <target>: returned for more evidence." with the note. Outbox `action_request.returned` (with the note). Audit. |
| `raised`, `returned` | `declined` | `POST /action-requests/{id}/decline` | Intel | — | Card "<action> on <target>: declined by the {intel_cell}." with the note. Outbox `action_request.declined` (with the note). Audit. |
| `returned` | `raised` | `PATCH /action-requests/{id}` | Team (anyone else who sees it: 403 "Only the team can resubmit") | Request `returned` (409 "Only a returned request can be resubmitted"); board open (409 "The board is closed") | Target, scope, justification, evidence, urgency may change, with a new request's limits and checks (scope 5,000 and justification 10,000 characters; an unknown urgency is 422 "The urgency must be routine or urgent"). History step `resubmitted` with the optional `note`. Card "<action> on <target>: resubmitted with more evidence." Outbox `action_request.raised` with `resubmitted: true`. No audit. |
| `endorsed` | `approved` | `POST /action-requests/{id}/approve` | Management, or an approving service account (anyone else: 403 "Management approves action requests") | 409 "Only an endorsed request can be approved" when still `raised` | A narrower scope is stored only if it differs from the raised scope (cut to 5,000 characters, as a scope is). The authority it rests on is recorded (below). Card says on whose authority and where it is routed. Outbox `action_request.approved` (with `authority` and `by_intel_lead: false`). Audit (with the authority's kind). |
| `raised` | `approved` | `POST /action-requests/{id}/approve` | The Intel lead, when the organization's `intel_lead_approves_urgent` is on (403 "This organization keeps every approval for Management, urgent ones too" when it is off; anyone else 403 "Management approves action requests") | The request is urgent (409 "Only an urgent request can be approved by the {intel_cell} lead; endorse this one"); the authority names whose instruction it follows and how it was given (below) | The approval is the endorsement too (`endorsed_by` and `decided_by` are the lead). History step "approved by the {intel_cell} lead (urgent)". Card "<action> on <target>: approved by the {intel_cell} lead, on <who>'s instruction, <how>; routed to <group>." Outbox `action_request.approved` with `by_intel_lead: true`. Audit. |
| `endorsed` | `denied` | `POST /action-requests/{id}/deny` | Management, or an approving service account (anyone else: 403 "Management decides action requests") | 409 "Only a request the {intel_cell} has endorsed can be denied" when still `raised` | Card "<action> on <target>: denied." with the note. Outbox `action_request.denied` (with the note). Audit. |
| `approved` | `executed` | `POST /gold/tasks/{id}/executed` | Executor in the request's group (another person who sees it: 403 "This task is routed to <group>"); a service account with `actions:execute` | — | A `containment` event (confidence high, management description "<action> carried out on <target>.") with the target system and, for a user or process target, the principal. The map marks the system contained. In `shared_network`, containment propagates (3.1). Card "<action> on <target>: executed by <group>." with the outcome. Outbox `action_request.executed` (`success: true`). Audit. |
| `approved` | `failed` | `POST /gold/tasks/{id}/failed` | Same | Outcome text required (422 "Record what happened") | Card "<action> on <target>: FAILED by <group>." with the outcome. Outbox `action_request.executed` with `success: false`. Audit `action_request.failed`. |

A request raised before its board closed carries on: every step above but the team's resubmission works on a closed board, and its status cards and the containment event (with its event card) go on the closed board as system records (2.1). The team resubmits a returned request only on an open board (409 "The board is closed"; a lead can reopen it, and the Intel cell can still decline the request). Renaming the action's executor group in the catalog moves a request that is not yet executed, failed, declined or denied to the new name, with a `rerouted` history step (3.9).

Every transition appends to the request's history (time, who, kind, action, note) and refreshes the Intel, Management, and Gold queues. A step the request's state doesn't allow answers 409 "This action request is <status>, so that step is not open to it" (unless the table names another message). The board is never blocked by a request.

**Urgent requests reach Management at once.** Management sees every request in the organization; an urgent one comes with its evidence from the moment it is raised, so the incident commander knows before the {intel_cell} has vetted it. Deciding on it still waits for the endorsement, unless the Intel lead approves it in the fast lane (above). Management's dashboard counts urgent requests still with the {intel_cell} (`urgent_waiting_for_intel`).

**Whose authority an approval rests on** (`authority`, `actions/authority.py`). Every approval records one: `kind` `delegated` (the approver's own, or an instruction it acts on) or `customer` (the customer's approval, given outside BlueMeld), `by` (who gave it), `via` (how: `in_person`, `call`, `chat`, `email`, `meeting`, `ticket`, `other`), `ref` (a ticket number or email subject, optional) and `at` (when; the server's now when left out, which the forms do unless a time is typed, so a browser clock running ahead never makes it "in the future"). A `delegated` authority without a `via` is the approver's own, in the approver's name, whatever `by` was sent.
- Management may send none: the approval rests on its own authority (`delegated`, by the approver, no `via`).
- The Intel lead in the fast lane must name whose instruction it was and how (422 "Say whose instruction this approval follows, and how it was given"), or give the customer's.
- An action the catalog marks `needs_customer_approval` (3.9) is approved only on the customer's authority (422 "<action> needs the customer's approval: say who gave it, and how").
- The customer's always names who and how (422 "Say who at the customer approved it, and how").
- Other refusals (422): "The authority must be delegated or customer", "How it was given must be one of …", "Keep who gave it to 200 characters" (and the reference), "Give the time with its offset (or Z for UTC)", "The authority can't be given in the future" (more than 5 minutes ahead).
- The history step's note and the board's card say it in words, with the time in UTC ("on Dana Reyes's instruction, by phone or video call, 2026-10-19 08:30 UTC", "with the customer's approval: Sam Ortiz, by email, 2026-10-19 08:30 UTC (CHG-4471)"); Management's card, the {intel_cell}'s card and the executor's task show it with the time in the reader's zone.

**No self-approval.** Whoever raised a request, or resubmitted it since (and so wrote what it now asks for), may not endorse, return, decline, approve or deny it (409 "Someone else must decide on a request you raised"): a person who is on the team and also in the {intel_cell} or Management (rights are a union, 1.1) still needs someone else. The {intel_cell}'s and Management's cards show such a person "You raised this request: someone else decides on it." in place of the buttons. An organization may allow it (`allow_self_approval`, 3; `/v1/me` carries it as `org.allow_self_approval`); then each endorsement or approval of one's own request is audited as `action_request.self_approved` with the decision.

<!-- src: backend/bluemeld/actions/service.py, backend/bluemeld/actions/decisions.py, backend/bluemeld/actions/authority.py, backend/bluemeld/actions/access.py (approves_in_fast_lane), backend/bluemeld/actions/models.py (cited_for_management), backend/bluemeld/actions/execution.py, backend/bluemeld/actions/trail.py, backend/bluemeld/actions/routes/requests.py -->

### 2.10 Ask-Gold (assistance) request

| From | To | Trigger | Who | Side effects |
|---|---|---|---|---|
| (new) | `open` | `POST /investigations/{id}/assistance-requests` | Team | Question required (422 "Write the question"); a card it replies to must be on the board (422 "That card is not on this board"); the board not closed or merged (2.1). A note card tagged `ask-gold` (optionally a reply to a card). Outbox `assistance_request.opened`. Audit `assistance.opened`. The Gold role can now read the board. |
| `open`, `answered` | `answered` or `resolved` | `POST /gold/assistance/{id}/reply` (optional `resolve`) | Gold role (anyone else: 403 "Only the Gold team can do this") | Reply text required (422 "Write the reply"). A `gold` card replying to the question. 409 "This question is already resolved" if already resolved. Not audited. |
| any | `resolved` | `POST /gold/assistance/{id}/resolve` | Gold role, or the team (anyone else who sees it: 403 "You are not allowed to do this") | Records who and when (again, for a resolved one). Not audited. Gold loses read access unless another ticket or task keeps it. |

<!-- src: backend/bluemeld/actions/assistance.py, backend/bluemeld/actions/routes/assistance.py, backend/bluemeld/core/scoping.py -->

### 2.11 Bulletin

| From | To | Trigger | Who | Preconditions | Side effects |
|---|---|---|---|---|---|
| (new) | `draft` | `POST /intel/bulletins`; `POST /intel/bulletins/from-ttp-reports`; `POST /bulletins/import` | Intel; service account with `bulletins:draft` (first and last only); anyone else: 403 "Only the Intel cell can do this" | `POST /intel/bulletins`: a title (trimmed; 422 "A title is required"). From TTP reports: at least one (422 "Pick at least one TTP report"); the title is the report's own title, or "Activity across <n> reports". Import: titled "Imported indicators (<file name>)" unless a `title` is given; indicators whose value doesn't suit their type are dropped | A new draft goes to all workspaces at TLP GREEN until changed. From TTP reports: techniques and every `yes` IOC (once each, those whose value suits their type), TLP AMBER, source reports recorded. Audit `bulletin.drafted` or `bulletin.imported`. |
| `draft`, `scheduled` | same | `PATCH /intel/bulletins/{id}` | Intel; service account (own drafts) | Not published (409 "Published bulletins are immutable; compose a new one"). A scheduled bulletin keeps at least one workspace (422 "Pick the workspaces to release to"), so the worker never releases it to no one. The title stays required (422 "A title is required"; it is trimmed). A service account edits only its own drafts (403 "Service accounts edit only their own drafts"). An unknown TLP is 422 "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED"; an indicator whose value doesn't suit its type is 422; workspaces outside the organization are dropped. | Naming the source needs the Intel lead (403 "Only the Intel lead can name the source"). Setting source reports needs Intel (403 "Only the Intel cell can do this"). Not audited. |
| `draft`, `scheduled` | (deleted) | `DELETE /intel/bulletins/{id}` | Intel | Not published (409 "Published bulletins cannot be deleted") | Audit `bulletin.deleted`. |
| `draft`, `scheduled` | `scheduled` | `POST /intel/bulletins/{id}/publish` with a future `scheduled_for` (none, or a past time, publishes now) | Intel lead (anyone else: 403 "Only the Intel lead publishes bulletins") | All workspaces, or at least one workspace (422 "Pick the workspaces to release to") | Audit `bulletin.scheduled`. |
| `draft`, `scheduled` | `published` | Publish now, or the worker when `scheduled_for` passes | Intel lead (or the worker) | Same | Delivered to each target workspace (all workspaces in the org at that moment, or the list). Outbox `bulletin.published` (org-wide), when it is released (for a scheduled one, by the worker, with its `scheduled_for`); scheduling sends none. Audit `bulletin.published` (publish-now only). Published is terminal. |

A bulletin stays editable and deletable until it is published, scheduled ones included (publishing a scheduled one again re-schedules it or releases it now). A published bulletin is never published again (409 "This bulletin is already published"), edited or deleted, even by a request made at the same instant as its release, or by the worker's round when the lead published it meanwhile (4.22).

A bulletin's source note (`source_note`, free text the Intel cell writes) reaches the workspaces and {management} only when the Intel lead turns on `name_source`; nothing names the source workspace on its own, and the TTP reports it was drafted from (its sources) are the Intel cell's alone. Management acknowledges published bulletins.

<!-- src: backend/bluemeld/bulletins/router.py, backend/bluemeld/bulletins/service.py, backend/bluemeld/bulletins/models.py, backend/bluemeld/bulletins/views.py, backend/bluemeld/core/markings.py (get_delivered_bulletin), backend/bluemeld/worker.py, backend/bluemeld/integrations/routes/inbound.py -->

### 2.12 Threat actor, actor brief, acknowledgements

**Actor.** `curation` is `proposed` (team) or `curated` (Intel). Each organization has one default actor, "Unknown actor" (`kind: unknown`), created with the organization (and on demand when missing). New reports get it unless another actor is chosen.

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| (new) | `curated` | `POST /threat-actors` (without `workspace_id`; Intel sending one gets 403) | Intel | Name required (422 "An actor needs a name"); kind `named` or `cluster` (default `cluster`; anything else 422 "The actor's kind must be named or cluster"); 409 "<name> already exists" (with that actor's id) if a visible actor has the same name, whatever its case. Audit `threat_actor.created`. |
| (new) | `proposed` | `POST /threat-actors` with `workspace_id` | Team member of that workspace (without a `workspace_id`, anyone outside Intel gets 403 "Only the Intel cell or a team member can add an actor") | The same name and kind rules. Visible to that workspace and Intel only. Audit `threat_actor.created` (`curation: proposed`). |
| `proposed` | `curated` | `PATCH /threat-actors/{id}` with `curation: curated` | Intel | Clears the proposing workspace. Audit `threat_actor.curated`. |
| any | merged | `POST /threat-actors/{id}/merge` (`into_id`, followed to its survivor) | Intel | Not the same actor (422 "An actor cannot be merged into itself; pick a different actor"); the default actor cannot be merged away (409 "The default actor cannot be merged away"); neither changed by another merge meanwhile (409 "Someone else merged one of these actors at the same moment; reload them and try again"). The duplicate's TTP reports, withdrawn ones included, move to the survivor. The duplicate's name and aliases become aliases. Versions keep the id they were published with and resolve through the pointer. Audit `threat_actor.merged`. |

Editing, curating and merging the catalog is the Intel cell's: anyone else who sees the actor gets 403 "The Intel cell curates the actor catalog". Edits other than curating are not audited. The default actor keeps its name (409 "The default actor keeps its name") and its kind `unknown`, which no other actor may take (422 "The actor's kind must be named or cluster"). A rename (`PATCH /threat-actors/{id}` with `name`) follows a new name's rules: trimmed and not empty (422 "An actor needs a name"), and no other visible actor's name, whatever its case (409 "<name> already exists", with that actor's id).

**A team's view.** A brief reaches the teams only when the Intel lead shares it on publishing (`share_with_teams`, off by default: a brief written for Management may name a team; every brief published before this was kept stays Management's). `GET /actor-briefs` gives a team member (a person on any workspace) the newest shared brief within the reader's clearance of each curated, unmerged actor: its id, the actor (id, name, kind, aliases), the number, TLP, change note, publication time, the text, and the techniques of the reports it covers (id, name, tactics). Nothing that names another team goes with it: not the reports it covers, the systems or workspaces of its summary, nor the actor replay. Anyone else gets 403 "Only a team member reads the actor briefs here". Each brief read is audited `actor_brief.read` (once a window, 4.21). Publishing a shared brief tells every team's frame (`ws:<id>`), so the page refreshes; the publish audit records whether it was shared. A version says whether it was shared (`shared_with_teams`).

**Brief.** Intel edits one live brief per actor (`PUT /intel/threat-actors/{id}/brief`: text cut to 50,000 chars, TLP default AMBER; anyone else 403 "The Intel cell writes actor briefs"). The Intel lead publishes immutable numbered versions (an analyst gets 403 "Only the Intel lead publishes actor briefs"), at a TLP it picks (default: the live brief's): text and change note required (422 "Write the brief before publishing it", "Write the change note"). A published version freezes the brief text, TLP, which TTP report versions it covers (latest accepted version per report, for this actor and its merged aliases, at or below the brief's TLP), a summary, and the actor replay (in separate enclaves, each team's carrying only the systems those versions touch, with their subnets, 4.15; replays frozen before this keep the map they were compiled with). Side effects: outbox `actor_brief.published`, audit `actor_brief.published` (with the number, the TLP and whether it was shared), Management notified (filtered by TLP) and the Intel console too. Reading a brief version writes audit `actor_brief.read` (at most once per person and version in 10 minutes, 4.21). A brief version lists reports that have since been re-attributed elsewhere ("moved").

**Acknowledgements.** Management acknowledges a version, a bulletin, or a brief version within its clearance once per person (idempotent; a version or a bulletin takes an optional note). Anyone else gets 403 "Only Management can do this"; an unknown or invisible one is 404 ("The version was not found", "The bulletin was not found", "The brief was not found"). Audited as `version.acknowledged`, `bulletin.acknowledged`, `brief.acknowledged`.

<!-- src: backend/bluemeld/ttp/actors.py, backend/bluemeld/ttp/briefs.py, backend/bluemeld/ttp/routes/actors.py, backend/bluemeld/ttp/routes/briefs.py, backend/bluemeld/reports/routes/acknowledgements.py, backend/bluemeld/reports/portal.py (acknowledge), backend/bluemeld/seed/defaults.py -->

### 2.13 COP: systems, releases, team imports

- **COP system**: added by Intel or an admin by hand (`POST /cop/systems`; 422 "Name it or give an identifier" without a name or an identifier), or from a CMDB CSV or an accepted diagram proposal; added by the Intel cell's promotion of a team system; or added from a vetted IOC (red infrastructure) when a release includes `red_infra`. It has a `layer`: `baseline`, or `red_infra` for a red or grey host. Only the Intel cell edits, links, promotes or retires one (403 "The Intel cell curates the COP"). A system is `retired` by the Intel cell (and brought back with `retired: false`), or when two linked systems merge in a shared network.
- **Release**: `POST /intel/cop/releases`, Intel lead only (an analyst gets 403 "Only the Intel lead releases the COP"). Layers are any of `baseline`, `red_infra`, `actor_ttps` (default `baseline`; any other: 422 "Each layer must be one of baseline, red_infra, actor_ttps"). TLP default AMBER; a release carries only the actor TTP lines at or below its own TLP. Goes to listed workspaces (each once, however often listed; one outside the organization is 422 "That workspace is not in this organization"), or to Management only, which ignores any workspaces named (422 "Pick the workspaces to release to, or release to Management only" for neither). Its title defaults to "COP v<n>". Including `red_infra` first syncs red infrastructure from vetted IOCs: a team system it links to takes the red band when the team imports it. Releases are numbered per organization and immutable. Side effects: outbox `cop.released` (`workspaces` counts the workspaces it was delivered to; 0 for Management only), audit, notifications to each workspace, Management (filtered by TLP), and Intel.
- **Team delivery**: each workspace row goes delivered → imported (`imported_at`, `imported_by`). The team (or the Intel cell on its behalf) imports a release many times, in parts: all of it, or by COP system, subnet (CIDR) or zone (nothing picked: 422 "Pick systems, subnets, or zones to import (or all)"). A released system that one of the team's systems already names by an identifier is linked to it, not duplicated. A field the team edited locally is kept unless the import names it in `overwrite_local`. `mark_only` records the release as imported and changes nothing. Audit `cop.imported` (with what it created, linked, updated and kept local) or `cop.marked_imported`.
- **COP subnet**: made from a CMDB CSV or a diagram proposal (blue). Like a workspace subnet it has a band, `red`, `grey` or `blue` (4.5), and its read-only `is_blue` (6.4). A release carries the COP subnets, and an import creates each workspace subnet its imported systems sit in that the workspace is missing, by CIDR, in the released subnet's band (a release made before subnets had a band: blue when its `is_blue` was set, else grey).

<!-- src: backend/bluemeld/cop/curation.py, backend/bluemeld/cop/build.py, backend/bluemeld/cop/releases.py, backend/bluemeld/cop/imports.py, backend/bluemeld/cop/router.py, backend/bluemeld/cop/models.py -->

### 2.14 Question

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| (new) | `open` | `POST /workspaces/{ws}/questions` | Team or Intel | Text required ("Write the question"), cut to 4,000. Anchored to a board, observable, or campaign of that workspace, or to the team itself (`workspace`, the workspace's id): any other kind is 422 "A question is about a board, an observable, a campaign, or the team", another team's object 422 "That board, observable or campaign is not in this workspace". For one person (`user`: a team member or Intel), the team (`team`, the default), or the {intel_cell} (`intel`); anything else is 422 "A question is for one person, the team, or the {intel_cell}", and someone else 422 "That person isn't on the team or in the {intel_cell}". With `review_id`, the text must be a question from a returned review of this team's report (422 "That question isn't on a returned report of this team"). With `requirement_id`, it is filed under that requirement (2.19). Audit `question.asked`. |
| (new) | `open`, one per team | `POST /intel/questions` (`text`, `workspace_ids` or `all_teams`) | Intel | Text required ("Write the question"); teams required ("Pick the teams to ask", 422); a team that is not the organization's: 404 "A team you named was not found". One question per team, about the team itself (`workspace`), for the whole team, asked by the Intel cell, all sharing a `batch_id` (`qbt_…`) so the cell reads the answers together; each question carries `batch_size`, how many teams its batch asked. With `requirement_id`, each is filed under that requirement (2.19). Audit `question.asked` for each, with the batch. |
| any | `answered` or `cant` | `POST /questions/{id}/answer` | Team or Intel | Status `answered` or `cant` (422 "Mark it answered or can't answer"). Answer text required (422 "Write the answer" or "Say why it can't be answered"), cut to 8,000. Evidence must come from this team's boards and not be tombstoned (422 "Evidence must come from this team's boards"). An answered question can be answered again; the new answer replaces the old. Records who, which cell, when. Audit `question.answered` or `question.cant_answer`. |
| any | `open` | `POST /questions/{id}/reopen` | Team or Intel | Clears `answered_at` (the answer text stays). Audit `question.reopened`, for an open question too. |
| any | (deleted) | `DELETE /questions/{id}` | The asker, or a lead of the workspace (anyone else who sees it: 403 "Only the person who asked, or the team lead, can remove a question") | Audit `question.removed`. |

Anyone but the team and Intel (a service account included) gets 404: "The workspace was not found" when asking or listing, "The question was not found" for one question.

A question carries `requirement_id`, the requirement it is filed under (none for most). The requirement must be the organization's and on the list (open or answered): otherwise 422 "That requirement was not found", "That requirement is closed", or "That requirement is waiting for approval" (a suggestion, 2.19).

<!-- src: backend/bluemeld/linkchart/questions.py, backend/bluemeld/linkchart/router.py, backend/bluemeld/requirements/service.py (fileable) -->

### 2.15 Campaign

- Created by a team member, or by the Intel cell on any team's mind map, from at least two boards of the team (422 "A campaign needs at least two boards from this team"). The Intel cell also edits, closes, redrafts and forgets any team's campaign, and replays it; it never moves the chart's positions or decides its suggestions. A campaign records who named it (`created_by` {name, cell}: `team` or `intel`) and who wrote its theory by hand (`theory_by`, the same: whoever last wrote the text, or made the draft their own; none while the theory is the assistant's draft, or for a campaign from before this was kept). Naming may start with a theory (`theory_text`, kept as the namer's own). Boards an open campaign of the team already holds are not named again (409 "Those boards are already the campaign {name}"), so two people naming one group at once never make a campaign no group shows. Name required (422 "Name the campaign"), cut to 200 characters; a theory is cut to 20,000. Confidence `suspected`, `likely`, or `confirmed` (422 "The confidence must be suspected, likely or confirmed"). Optional suspected actor (curated, or proposed by this workspace; any other, a merged one included, is 422 "That threat actor is not in this organization's catalog"). Naming with `draft: true` asks for a draft at once.
- `status`: `open` ↔ `closed` (anything else: 422 "The status must be open or closed"). Closing records who and when and snapshots the current members; boards that join later show as new.
- `theory_mode`: `ai` (the draft) or `own` (hand-written); anything else is 422 "The theory's source must be ai (the assistant's draft) or own (written by hand)". Writing theory text switches to `own`. Switching to `own` with no text copies the draft.
- Draft: requesting one refreshes members, then either writes an outline at once (no model to ask: policy `off`, or `local` without a local endpoint, 3.3) or queues the assistant (`draft.pending` in the API). When the model call fails, or no model is left to ask when the job runs, the job writes the outline as the draft. When the job itself fails for good (2.18), the campaign stops waiting and the earlier draft stays, so the team can ask again.
- Deleting a campaign also deletes questions anchored to it; the boards stay connected as an unnamed group.
- Every change is audited (`campaign.created`, `.updated`, `.closed`, `.reopened`, `.draft_requested`, `.deleted`).

<!-- src: backend/bluemeld/linkchart/campaigns.py, backend/bluemeld/linkchart/router.py, backend/bluemeld/linkchart/serialize.py, backend/bluemeld/worker.py (_give_up_campaign_draft) -->

### 2.16 Environment upload (diagram or asset list)

States: `uploaded`, `processing`, `proposal_ready`, `accepted`, `discarded`, `failed`.

- A `.csv` or `.txt` file (or `text/csv`, `text/plain`) is an asset list. Anything else must be a PNG, JPEG, or PDF diagram: its content type is `image/png`, `image/jpeg`, or `application/pdf`, and its first bytes are that format's signature. Any other file (GIF, BMP, TIFF, SVG, WebP, a renamed file whose bytes don't match its type, an empty one) is refused with 422 "Diagrams are PNG, JPG, or PDF; asset lists are CSV" and nothing is stored.
- Build map: an asset list goes straight to `proposal_ready`. A diagram goes to `processing` and queues the map agent, or straight to `failed` when the model policy is off, or `local` without a local model (3.3) ("The organization's model policy is off, so diagrams cannot be read. Upload a CSV asset list instead."); both are announced live. 409 "This upload is already being processed" if processing.
- The map agent sets `proposal_ready` or `failed` ("The map agent could not read this diagram: <error>. A CSV asset list needs no model."; for a diagram that draws too many systems in one place, "The map agent could not read this diagram: it draws too many systems in one place to list in one answer. Upload it as smaller diagrams (a few subnets each), or as a CSV asset list.", 5), only while the upload is still `processing` when the agent starts reading it (one discarded while it waits stays discarded). When its job fails for good (2.18), the upload becomes `failed` with "The map agent failed to read this diagram several times. Build the map again to retry, or upload a CSV asset list instead.", so it can be built again.
- Accept (`proposal_ready` only, else 409 "This upload has no proposal to accept"; the reviewer may send edited rows) applies the proposal to the workspace, or to the COP for COP uploads. A row's `kind` that is not a system kind is ignored: a new system is then a `host`, and an existing one keeps its kind. In an edited proposal, a field that is not text (a number, a list, an object) counts as missing, and a host, subnet or link that is not an object (or a `hosts`, `subnets` or `links` that is not a list) is skipped; the accept never fails on them. A proposed subnet the workspace does not have yet (by CIDR) is added in blue space; one it has keeps its band. Upload target `organization_map` forces every system it touches into blue space, except one whose band is locked (set by a person, or by a COP release). Audit `environment.map_accepted`, and `cop.built` too for a COP upload.
- Discard works from any state, an accepted one included (what it applied stays), and is announced live.
- A COP CSV build (`POST /cop/build`) is applied at once, saved as `accepted` and audited `cop.built`.
- Storing an upload is audited (`environment.upload`); a file over the upload limit is 413 "Files are limited to <n> MB". A COP upload is open only to Intel or an admin; anyone else, and anyone but a member for a workspace's upload, gets 404 "The upload was not found".

<!-- src: backend/bluemeld/environment/uploads.py, backend/bluemeld/environment/routes/uploads.py, backend/bluemeld/environment/inventory.py (apply_proposal), backend/bluemeld/environment/proposals.py, backend/bluemeld/agents/map_agent.py, backend/bluemeld/cop/router.py, backend/bluemeld/cop/build.py (apply_cop_proposal) -->

### 2.17 Systems: merge, unmerge, split

See 4.5. Merges, unmerges and splits are audited (`system.merged`, `system.unmerged`, `system.split`); a band set by a person is audited (`system.reclassified`), and so is unlocking it (`system.band_unlocked`).

<!-- src: backend/bluemeld/environment/merges.py, backend/bluemeld/environment/system_edits.py -->

### 2.18 Webhook delivery and background jobs

- **Webhook delivery**: `pending` → `delivered` (2xx) or `failed` (8 attempts, or the hook was deleted or deactivated). A URL the HTTP client can't read counts as a failed attempt, like a network error. See 4.18.
- **A round's parts run on their own**, in this order: the check for jobs a stopped worker left running (once a minute, below), jobs, scheduled bulletins, the hourly clean-ups (expired sessions and abandoned SSO sign-ins, then the retention sweep, 3.6), and webhooks. A part that fails is logged and the others still run, so a webhook that can't be sent never holds up a scheduled bulletin or the retention sweep.
- **A round sends webhooks for at most 5 seconds**: once that has passed it starts no new send (the one under way finishes, or gives up after its 10-second timeout), and the deliveries still due wait for the next round. Slow or dead endpoints therefore delay jobs and scheduled bulletins by at most that, never by a round of 100 sends.
- **Several workers** (the worker embedded in more than one API process, or the standalone worker beside one) never take the same job, fan one outbox entry out twice, or send one delivery at once. A worker takes a due delivery for 60 seconds before it sends it, so a worker that stops mid-send leaves the delivery due again after that: deliveries are at least once.
- **Job**: `queued` → `running` → `done`, or back to `queued` with a delay of 10 s × attempts, `failed` after 3 attempts. Kinds: `coach`, `map_agent`, `campaign_draft`. Each records the organization it works for; an archived organization's stay `queued` until it is unarchived (2.20). Unknown kinds fail at once. A job that fails for good leaves what it worked on in a final state: a `map_agent` upload still `processing` becomes `failed` (2.16), and a campaign stops waiting for its `campaign_draft` (2.15). A coach job ends its run, if still `queued`, as `error` ("The coach's job failed for good, so the coach never answered"), so it no longer holds its asker; it counts toward their model allowance only if a model answered one of its attempts (5).
- **A job cut off mid-run** (the process stopped: a crash, a deploy, a restart) stays `running` until 30 minutes after it started, then the worker takes it back as a failed attempt: it is queued again at once, or, if that was its third attempt, `failed` with its kind's give-up as above. The worker looks for such jobs when it starts and once a minute.
- **The standalone worker** (`bluemeld worker`) brings the schema up to date and loads the custom observable types before its first round, as the API's start-up does for the embedded one; it seeds nothing. Its changes publish no live updates, since the stream lives in the API process: browsers see them on their next refetch. The embedded worker is the supported setup.

<!-- src: backend/bluemeld/integrations/webhooks.py, backend/bluemeld/worker.py -->

### 2.19 Requirement

What {Management} needs to know about the incident (a priority intelligence requirement): one list per organization, normally three to seven, most important first. {Management} adds them; anyone else who reads them suggests one, and {Management} approves it onto the list or declines it.

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| (new) | `open` | `POST /requirements` (`text`, `why`) | {Management} | Text required ("Write what needs to be known", max 500); why it matters optional (the decision it informs, max 2,000); longer: 422 "Keep the requirement to 500 characters" / "Keep why it matters to 2000 characters". Goes to the end of the list. At most 20 open or answered at once: 409 "Keep to 20 requirements: close one first". Audit `requirement.created`. |
| (new) | `suggested` | `POST /requirements` (`text`, `why`) | Intel or a team member | The same checks as adding. Off the list: it doesn't count toward the 20. At most 20 wait at once: 409 "20 suggested requirements are waiting for approval: {Management} approves or declines them before more are suggested". Audit `requirement.suggested`. |
| `suggested` | `open` | `POST /requirements/{id}/approve` | {Management} | Goes to the end of the list, within the limit of 20 (409 as above); records who decided and when. Audit `requirement.approved`. |
| `suggested` | `declined` | `POST /requirements/{id}/decline` | {Management} | Kept, and shown nowhere: later requests for it are 404 "The requirement was not found". Records who decided and when. Audit `requirement.declined`. |
| `suggested` | `withdrawn` | `POST /requirements/{id}/withdraw` | Whoever suggested it | Kept, and shown nowhere, as a declined one. Anyone else: 403 "Only the person who suggested a requirement withdraws it". Audit `requirement.withdrawn`. |
| `open`, `answered` | `answered` | `POST /requirements/{id}/answer` (`text`, `confidence`) | {Management} or Intel | The incident's answer: it replaces the current one, which stays in the history (`requirement_answers`); records who and when. Text required ("Write the answer"; longer than 8,000 characters: 422 "Keep the answer to 8000 characters"); confidence `low`, `medium` or `high` (422 "The confidence must be one of low, medium, high"). Anyone else: 403 "Only {Management} and the {Intel cell} answer the requirements". Closed: 409 "Open the requirement again before answering it". Audit `requirement.answered`, with the confidence. |
| `open`, `answered` | (unchanged) | `POST /requirements/{id}/answer` (`text`, `confidence`, `workspace_id`) | {Management} or Intel | An answer for one team: the same checks; it replaces that team's current answer and joins the history, and leaves the requirement's status and the incident's answer as they are. A team that is not the organization's: 422 "The {workspace} to answer for was not found". Audit `requirement.answered`, with the confidence and the team. |
| `open`, `answered` | `closed` | `PATCH /requirements/{id}` (`status: closed`) | {Management} or Intel | Records who and when. Leaves the ordered list for the closed list, most recently closed first. Audit `requirement.closed`. |
| `answered` | `open` | `PATCH` (`status: open`) | {Management} or Intel | Asks for a fresh answer; the last answer stays and shows meanwhile ("Needs a fresh answer"). Audit `requirement.reopened`. |
| `closed` | `open` | `PATCH` (`status: open`) | {Management} or Intel | Back at the end of the list, as open (its last answer, if any, stays), within the limit of 20 (409 as above). Audit `requirement.reopened`. |

- **Who writes them:** adding is {Management}'s alone; for the {Intel cell} and a team member (anyone on a workspace) `POST /requirements` is a suggestion, returned with `status: suggested`. Anyone else (Gold, an admin alone, a service account): 403 "Only {Management}, the {Intel cell} and the teams suggest requirements". Editing, reordering, closing and reopening are {Management}'s and the {intel_cell}'s; anyone else gets 403 "Only {Management} and the {Intel cell} change the requirements".
- **Deciding:** approving and declining are {Management}'s: anyone else gets 403 "Only {Management} approves or declines a suggested requirement". A requirement that is not a suggestion: 409 "That requirement is not waiting for approval" (for withdrawing too). The checks of who decides come before the check of the state.
- **A suggestion is off the list:** it isn't ordered, and editing, closing, reopening or answering it is 409 "Approve the suggested requirement first"; a question can't be filed under it (2.14).
- **Answered is set only by answering:** `PATCH` with any status other than `open` or `closed` is 422 "Close the requirement, or open it again".
- **Editing:** `PATCH` with `text` or `why` changes them (the same rules as creating). Audit `requirement.edited`.
- **Order:** `PUT /requirements/order` (`ids`) puts the open and answered requirements in that order; it must list each of them exactly once (422 "List every requirement that is not closed, once each"). Audit `requirement.reordered`, on the organization.
- **Reading:** `GET /requirements` lists the list in order, the closed ones last (never a suggestion).
  - {Management} and Intel read them whole: the reason, the incident's current answer (text, confidence, who, when), the {workspaces} with an answer of their own (`teams_answered`: id and name, by name), who set it, and how many questions are filed under it (open and total).
  - A team member (anyone on a workspace) reads only `id`, `text` and `status`: never the reason or an answer. A team's plan shows its members more (2.21).
  - Anyone else (Gold, an admin alone, a service account): 403 "Only {Management}, the {Intel cell} and the teams read the requirements".
- **Suggestions:** `GET /requirements/suggestions` lists the suggestions waiting, oldest first: the text, why it matters, who suggested it and when. Everyone who reads the requirements reads them.
- **One requirement:** `GET /requirements/{id}` adds every answer it was given, newest first, each with the team it answers for (none for the incident's), and the questions filed under it, newest first (text, status, team, when asked and answered). {Management} and Intel only; a team member gets 403 "Only {Management} and the {Intel cell} read a requirement's answers". Another organization's, or a declined or withdrawn suggestion: 404 "The requirement was not found".
- **Questions** are filed under a requirement when they are asked (2.14).
- **Live updates:** every change publishes `requirements` on `mgmt`, `intel` and every workspace's `ws:` topic. A question filed under a requirement also publishes `requirements` on `mgmt` and `intel` when it is asked, answered, reopened or removed, since the requirement's counts change.
- **At the same instant (4.22):** adding, suggesting, approving, reopening a closed requirement and reordering are made one at a time per organization, so the list never passes 20, no more than 20 suggestions wait, and two never take one place; answering, deciding and changing a status are made one at a time per requirement, so an answer sent as it is closed is refused with the 409 above, or lands first and the close follows, and of an approval and a withdrawal at once one is refused with "That requirement is not waiting for approval"; a reorder at the same instant as an answer or a close waits for it rather than refusing either (a reorder is refused only when it names a requirement closed meanwhile, with the 422 above).
- Nothing is deleted: a requirement that no longer matters is closed, and a suggestion declined or withdrawn is kept. Requirements are the organization's, so they go with its export and its deletion; a team's answers go with the team.

<!-- src: backend/bluemeld/requirements/ -->

### 2.20 Organization: live and archived

At the end of an incident an admin archives its organization read-only, so the close-out package and the customer's handover are built from data that no longer changes (docs/user-guide.md, "Close out").

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| `live` | `archived` | `POST /admin/organization/archive`, or `bluemeld archive --org <slug>` on the host | Admin, or the operator | Records when (`archived_at`) and who (`archived_by`; none from the command line). Audit `organization.archived`, the command line's as a system action. Archiving it again: 409 "The incident is archived, so it is read-only" (the API's refusal of every change, below; two admins archiving at the same moment: the second gets 409 "The incident is already archived"); the command line says "the incident is already archived" and exits with status 1. |
| `archived` | `live` | `POST /admin/organization/unarchive`, or `bluemeld unarchive --org <slug>` | Admin, or the operator | Clears both. Audit `organization.unarchived`. A live incident: 409 "The incident is not archived" (the command line exits with status 1). |

- **While archived, the incident's data can't change.** Every `POST`, `PUT`, `PATCH` and `DELETE` from any signed-in person or service account, whatever their role, is refused with 409 "The incident is archived, so it is read-only", where the caller is resolved, before the route's own checks.
  - **A change under way when the incident is archived** is checked again as it commits, and refused the same way if the incident was archived meanwhile. On PostgreSQL the commit reads the organization's row `FOR SHARE`, so archiving waits for commits under way; on SQLite the one writer orders them. A change is therefore saved before the archive, or not at all.
  - **Still allowed, because they touch no evidence:** signing in (a password or SSO) and out; a service account's token; a person's own preferences (`PATCH /me`), profile picture (`POST` and `DELETE /me/picture`, 4.26) and what their coach answers from (`PUT /me/coach`, 5); the board's presence heartbeat (`POST /investigations/{id}/presence`, which stores nothing); and unarchiving.
  - **Still allowed to the admin, because they control access and configuration rather than the incident's data:** the organization's settings (`PUT /admin/organization`, legal hold included: a purge needs the hold lifted on an archived incident); people (`POST /admin/users`, `PATCH /admin/users/{id}`, `POST /admin/import/users`, and removing a profile picture, `DELETE /admin/users/{id}/picture`), so an admin can deactivate an account or add a reviewer; service accounts (create, `PATCH`, rotate); webhooks (create, `PATCH`, `DELETE`, and the test send); and a board's legal hold (`PUT /investigations/{id}/legal-hold`), because the purge refuses while any board is held (4.25). A lead's change to a board's hold is refused like any other change, and the board's header offers the hold to an admin on the team only (Part 9). The teams, the pipeline, the action catalog, the firm kit's import (a kit sets up a new incident), the ATT&CK import and everything else stay read-only.
  - A caller who is not signed in still gets 401. Reads, downloads and exports go on, the close-out package and the customer handover (4.17) included, audited as usual, and reading writes nothing (an actor never briefed shows an empty live brief without one being stored).
- **Nothing in the background changes it:**
  - its jobs stay queued (each job records its organization), its scheduled bulletins wait, and the retention sweep skips it; each resumes once it is unarchived, and a bulletin whose time has passed is delivered then;
  - a job already running when the incident is archived finishes;
  - a job that fails, or that a stopped worker left running, while the organization is archived is queued again with the attempt given back, and its give-up (a map upload marked failed, a campaign's draft no longer awaited) is not done; it runs again once the incident is unarchived;
  - start-up seeds no defaults into it.
- **Webhooks still go out:** events the organization recorded before it was archived are still fanned out to its webhooks, deliveries are sent and retried as usual, and an admin's test send goes out.
- **Every area shows it:** `GET /me` carries `org.archived_at` (null while live), and every area shows "Archived <date>: this incident is read-only" under its top bar (Part 7). Each area loads `/me` again when its window regains focus, and at once when a change is refused as archived, so another session's archive or unarchive shows without a reload. A board's header carries `archived: true` and every `can_` permission false, so the board hides every control that changes something and its composer says why (Part 9). Admin, Organization shows when and by whom, with **Unarchive** (Part 13).

<!-- src: backend/bluemeld/incident/archive.py, backend/bluemeld/core/principal.py (current_principal, writable_when_archived, _still_live_at_commit), backend/bluemeld/admin/routes/ (archive.py, and the routes marked writable_when_archived), backend/bluemeld/boards/routes/members.py (presence), backend/bluemeld/incident/commands.py, backend/bluemeld/worker.py (due_job_ids, publish_scheduled_bulletins, retention_sweep, _record_failure, _take_back), backend/bluemeld/app.py (bootstrap), backend/bluemeld/ttp/briefs.py (stored_or_empty), backend/bluemeld/core/me.py, backend/bluemeld/boards/views.py (permissions), frontend/src/shared/auth.tsx (AppRoot), frontend/src/shared/api.ts (ARCHIVED_EVENT) -->


### 2.21 A team's plan: the working theory, what we know, and the hypotheses

Each team (workspace) has a plan: the question-driven hunt it works from. Its top is the team's **working theory**, its account of what is happening, and **what we know**, its facts and assumptions; under it are the team's **hypotheses** by ATT&CK tactic. (Questions and investigation plans follow.)

**Who reads and works on a plan:** the team's members (investigators and its lead), the {Intel cell} and {Management}, who read and change every team's plan in their organization. Anyone else gets 404 "The workspace was not found": another team, Gold, an executor, an admin alone, and every service account. `GET /workspaces/{id}/plan` returns the working theory, the change waiting for approval, how many earlier versions there are, the facts and the assumptions (each newest first), and `decides`: whether the reader writes the working theory directly.

**What waits for a decision:** `GET /plans/waiting` returns `theory`, the {workspaces} of the organization (by id) whose working theory has a change waiting for approval, and `hypotheses`, those with a hypothesis, or a change to one, waiting, for {Management} and the {Intel cell}; anyone else gets 403 "Only {Management} and the {Intel cell} approve what the teams suggest".

**The requirements on a plan:** `GET /workspaces/{id}/plan/requirements` (the same readers) returns the incident's requirements on the list (open and answered, in order), each with why it matters, the incident's answer and this team's (2.19); the suggestions waiting (as `GET /requirements/suggestions`); `adds`, whether the reader adds a requirement directly and decides suggestions ({Management}); and `answers`, whether the reader answers ({Management} and the {Intel cell}). Requirements are changed through their own routes (2.19).

**The working theory** (`plan_theories`, one row per version; at most one `current` and one `suggested` per team):

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| (new) | `current` | `PUT /workspaces/{id}/plan/theory` (`text`) | {Management} or Intel | The version it replaces becomes `earlier`. Text required ("Write the working theory", max 4,000: 422 "Keep the working theory to 4000 characters"); the same words as the current version: 422 "The working theory already says that". Audit `plan.theory_changed`, on the workspace. |
| (new) | `suggested` | `PUT /workspaces/{id}/plan/theory` (`text`) | Anyone else on the team | The same checks. While someone else's change waits, another is refused: 409 "{name}'s change to the working theory is waiting for approval. It has to be approved or declined first." Audit `plan.theory_suggested`. |
| `suggested` | `current` | `POST /workspaces/{id}/plan/theory/suggestion/approve` | {Management} or Intel | The current version becomes `earlier`; records who decided and when. Audit `plan.suggestion_approved`. |
| `suggested` | `declined` | `POST /workspaces/{id}/plan/theory/suggestion/decline` | {Management} or Intel | The working theory stays as it was; records who decided and when. Audit `plan.suggestion_declined`. |
| `suggested` | `withdrawn` | `POST /workspaces/{id}/plan/theory/suggestion/withdraw` | Whoever suggested it | The working theory stays as it was. Anyone else: 403 "Only the person who suggested a change withdraws it"; nothing waiting: 409 as below. Audit `plan.suggestion_withdrawn`. Suggesting again while one's own change waits also withdraws it, and the new one waits in its place. |

- Anyone else on the team deciding: 403 "Only {Management} and the {Intel cell} approve the working theory". Nothing waiting: 409 "No change to the working theory is waiting for approval".
- `GET /workspaces/{id}/plan/theory/versions` lists the current version and every earlier one, newest first (an approved suggestion counts from when it was approved). Declined suggestions are kept and not listed.

**What we know** (`plan_known`): facts, which a source shows, and assumptions, which the team takes as true until they are tested.

- **Adding:** `POST /workspaces/{id}/plan/known` (`kind`: `fact` or `assumption`, `text`, `source` optional) by anyone who reads the plan. Kind unknown: 422 "Choose whether it is a fact or an assumption"; text required ("Write the fact" / "Write the assumption", max 1,000: 422 "Keep the fact to 1000 characters"); source max 500 (422 "Keep the source to 500 characters"). Audit `plan.known_added`, with the kind.
- **Changing:** `PATCH /workspaces/{id}/plan/known/{id}` (`text`, `source`, `ruled_out`) by anyone who reads the plan, with the same checks. `ruled_out: true` rules an assumption out (who and when), `false` takes that back; for a fact: 422 "Only an assumption is ruled out". Audit `plan.known_changed`.
- **Removing:** `DELETE /workspaces/{id}/plan/known/{id}`. Audit `plan.known_removed`, with the kind. Another team's item through this team's plan: 404 "The fact or assumption was not found".

**Hypotheses** (`plan_hypotheses`, `plan_hypothesis_requirements`): what the team thinks the actor did, each under one ATT&CK tactic. (A board's own hypotheses are apart from these.)

`GET /workspaces/{id}/plan/list` returns the plan's lists, to everyone who reads the plan:
- `hypotheses`: the ones on the plan, then those suggested and waiting, each oldest first. Each has its tactic (by its ATT&CK shortname), its words, why the team thinks so, its verdict, its state (`current` or `suggested`), the requirements on the list that it supports (in the list's order), who added or suggested it and when, when it last changed, who decided on its suggestion and when, and `change`: the change waiting for approval on it, which gives null for each field it would leave alone.
- `tactics`: every tactic of the server's ATT&CK catalog, in the matrix's order, with how many of the team's TTP reports fall under it: the reports that are not withdrawn, under the tactic each carries, or, for a report with none of its own, under its technique's when that has exactly one. {Management} sees the counts too: they are numbers, and no report is named. A tactic that has left the catalog (an ATT&CK import, 4.20) and that a hypothesis, or a change to one, still names is listed last, under its shortname in words.
- `decides`: whether the reader changes the plan directly.

| From | To | Trigger | Who | Rules |
|---|---|---|---|---|
| (new) | `current` | `POST /workspaces/{id}/plan/hypotheses` (`tactic`, `text`, `why`, `requirement_ids`) | {Management} or Intel | A tactic of the catalog (422 "Choose a tactic from the ATT&CK matrix"); text required ("Write the hypothesis", max 1,000: 422 "Keep the hypothesis to 1000 characters"); why optional (max 2,000: 422 "Keep why you think so to 2000 characters"); each requirement on the list (422 "That requirement was not found", "That requirement is closed", "That requirement is waiting for approval"). Its verdict starts as `testing`. At most 100 on a team's plan: 409 "Keep to 100 hypotheses: remove one first". Audit `plan.hypothesis_added`. |
| (new) | `suggested` | `POST /workspaces/{id}/plan/hypotheses` | Anyone else on the team | The same checks, but for the 100, which a suggestion doesn't count toward. At most 20 suggestions wait on a team's plan at once, changes included: 409 "20 suggestions are waiting for approval on this plan: {Management} or the {Intel cell} approves or declines them before more are suggested". Audit `plan.hypothesis_suggested`. |
| `current` | `current` | `PATCH /workspaces/{id}/plan/hypotheses/{id}` (any of `tactic`, `text`, `why`, `requirement_ids`, `verdict`) | {Management} or Intel | The same checks; the verdict is `testing`, `supported` or `refuted` (422 "Choose whether the hypothesis is being tested, supported or refuted"), and a refuted one stays on the plan. One that changes nothing: 422 "The hypothesis already says that". A change waiting on it goes on waiting. Audit `plan.hypothesis_changed`, with the fields. |
| `current` | (a change, `suggested`) | `PATCH /workspaces/{id}/plan/hypotheses/{id}` | Anyone else on the team | The same checks. The change is a row of its own (`changes_id` names the hypothesis) that records the fields it sets (`change_fields`): the ones that were sent and differ. It waits beside the hypothesis, which stays as it is. One change waits for a hypothesis at a time: someone else's is a 409 "{name}'s change to this hypothesis is waiting for approval. It has to be approved or declined first."; one's own is withdrawn and replaced. It counts toward the 20. A verdict from them: 403 "Only {Management} and the {Intel cell} say whether a hypothesis holds". Audit `plan.hypothesis_change_suggested`, with the change and its fields. |
| `suggested` | `withdrawn`, and a new `suggested` | `PATCH /workspaces/{id}/plan/hypotheses/{id}` | Whoever suggested it | Rewording one's own suggestion makes a new row in its place, and the answer carries its id: nobody approves words they haven't seen. Anyone else: 409 "Approve the suggested hypothesis first". Audit `plan.hypothesis_suggested`, with the one it replaces. |
| `suggested` | `current` | `POST /workspaces/{id}/plan/hypotheses/{id}/approve` | {Management} or Intel | A hypothesis of its own: within the 100 (409 as above); records who decided and when. Audit `plan.hypothesis_approved`. |
| (a change, `suggested`) | `applied` | `POST /workspaces/{id}/plan/hypotheses/{id}/approve` (the change's id) | {Management} or Intel | Copies the fields the change sets into its hypothesis, and no others, so it never undoes an edit made while it waited; returns the hypothesis. Audit `plan.hypothesis_approved` on the hypothesis, with the change. |
| `suggested` (of its own or a change) | `declined` | `POST /workspaces/{id}/plan/hypotheses/{id}/decline` | {Management} or Intel | The plan stays as it was. Audit `plan.hypothesis_declined`. |
| `suggested` (of its own or a change) | `withdrawn` | `POST /workspaces/{id}/plan/hypotheses/{id}/withdraw` | Whoever suggested it | The plan stays as it was. Anyone else: 403 "Only the person who suggested it withdraws it". Audit `plan.hypothesis_withdrawn`. |
| `current` | `removed` | `DELETE /workspaces/{id}/plan/hypotheses/{id}` | {Management} or Intel | Kept, and shown nowhere; a change waiting on it is declined. Anyone else: 403 "Only {Management} and the {Intel cell} take a hypothesis off the plan". Audit `plan.hypothesis_removed`, with the change declined. |

- **Deciding:** anyone else on the team approving or declining: 403 "Only {Management} and the {Intel cell} approve or decline a suggested hypothesis". One that is not waiting (on the plan, or a change already approved): 409 "That suggestion is not waiting for approval", for withdrawing too. The checks of who decides come before the check of the state.
- **What each route takes:** approving, declining and withdrawing take a suggestion or a change; every other route takes a hypothesis on the plan, and a suggestion is 409 "Approve the suggested hypothesis first". A change's own id elsewhere, one declined, withdrawn or removed, and another team's: 404 "The hypothesis was not found".
- **The requirements it supports:** `PUT /workspaces/{id}/plan/requirements/{id}/hypotheses` (`hypothesis_ids`) chooses, from the requirement's side, which of the hypotheses on the team's plan support it: those, and no others; {Management} or Intel (403 "Only {Management} and the {Intel cell} choose which hypotheses support a requirement"). The requirement has to be on the list (422 as above). Audit `plan.requirement_hypotheses_set`, on the requirement. A requirement closed later stays tied to its hypotheses, isn't shown among them, and doesn't stop a change that names it from being approved; opened again, it shows again.

**All of it:**

- **Live updates:** every change publishes `plan` on the team's `ws:` topic, and on `intel` and `mgmt` with the team's `workspace_id`.
- **At the same instant (4.22):** changes to a team's working theory and to its hypotheses are made one at a time per team (its row is held until the commit). Two changes to the theory suggested at once leave one waiting and refuse the other with the 409 above; of an approval and a withdrawal at once one is refused with "That suggestion is not waiting for approval"; an approval and a rewording at once never put the new words on the plan; a change approved as its hypothesis is edited keeps both; and neither the 20 nor the 100 is ever passed.
- Every table carries the organization, so the organization's export, handover and deletion cover them.

<!-- src: backend/bluemeld/plan/, backend/bluemeld/seed/demo/plan.py, backend/bluemeld/seed/demo/hypotheses.py -->
---

## 3. Organization settings and their effects

| Setting | Values (default) | Who sets it | Effect |
|---|---|---|---|
| `name` | Text | Admin (an empty one is ignored) | The organization's name |
| `settings.network_model` | `separate_enclaves` (default), `shared_network` | Admin (anything else is 422 "The network model setting must be one of separate_enclaves, shared_network") | See 3.1 |
| `settings.ioc_mode` | `fusion_confirms` (default), `review_cell` | Admin (anything else is 422 "The IOC mode setting must be one of fusion_confirms, review_cell") | See 3.2 |
| `settings.internal_domains` | A list of up to 50 DNS suffixes (none) | Admin | Names under them are the organization's machines, not public domains. See 3.11 |
| `settings.management_view` | `reviewed` (default), `live` | Admin (anything else is 422 "The Management view setting must be one of reviewed, live") | Which of the teams' boards Management may open live. See 3.12 |
| `settings.replay_cluster_window_s` | Whole seconds from 0 to 86,400, or null; unset by default | Admin (anything else is 422 "The replay step window must be a whole number of seconds from 0 to 86400"; replays still ignore a stored value that is not a whole number) | Fixed step-clustering window for replays (3.8): up to 500 items it replaces the default; above 500, it applies when longer than 300 s |
| `model_policy` | `cloud`, `local`, `off` (default) | Admin (anything else is 422 "The model policy must be one of cloud, local, off") | See 3.3 and section 5 |
| `pii_redaction` | Boolean (false) | Admin | Redacts email, phone, SSN, and card numbers before coach, rewrite, and campaign-draft model calls (4.13) |
| `coach_mode` | `training`, `guided`, `operational` (model default `operational`) | Admin (anything else is 422 "The coach mode must be one of training, guided, operational") | Coach rules, guards, model route; training mode also turns off technique hints (3.4) |
| `coach_mode_locked` | Boolean (true) | Admin | When true, a workspace's own coach mode is ignored |
| Workspace `coach_mode` | Same values, or none (empty) | Admin (anything else is 422 "The coach mode must be one of training, guided, operational, or empty for none") | Used only when the organization does not lock the mode |
| `coach_paused` | Boolean (false) | Intel (`POST /intel/coach-controls/pause`) | On-demand coaching and rewrites get 409 "The coach is paused by the {Intel cell}" (the organization's label); an `@coach` in a new card is skipped and the card saved; the "open" and "review" triggers are skipped silently. Pausing and resuming are audited (`coach.paused`, `coach.resumed`) |
| `settings.models` | A model for each task (none: every task asks its default) | Admin (refused as in 3.3; an empty or null choice is dropped, and null clears every choice) | The model each task asks first (3.3) |
| `settings.coach_model_per_hour` | Whole number from 0 to 1,000, or null (10; 0 is no limit) | Admin (anything else is 422 "The coach's model answers per person per hour must be a whole number from 0 (no limit) to 1000") | How many coach runs that may ask a model each person has in any hour (5) |
| `settings.coach_model_per_day` | Whole number from 0 to 10,000, or null (50; 0 is no limit) | Admin (anything else is 422 "The coach's model answers per person per day must be a whole number from 0 (no limit) to 10000") | The same in any 24 hours (5) |
| `settings.coach_show_reasons` | Boolean, or null (false) | Admin (anything else is 422 "The setting that shows why the coach asked must be true or false") | A question-bank answer's card carries why it asked each question (5) |
| `labels` | Overrides of the display labels | Admin (a save replaces every override) | See 3.5 |
| `retention_days` | Integer from 1 to 1,000,000, or none (none) | Admin (`clear_retention` resets it; a value outside the range is 422) | Hourly sweep removes closed boards older than this (3.6) |
| `legal_hold` | Boolean (false) | Admin | Blocks tombstoning, forgetting a card's edit history (2.2), and the retention sweep for the whole organization |
| `allow_restricted_html_export` | Boolean (false) | Admin | When false, AMBER+STRICT and RED versions cannot export as standalone HTML (403) |
| `local_accounts` | Boolean (true) | Admin | When false, password sign-in is refused like a wrong password (401 "The email or password is wrong"), a right password included. Turning it off is refused unless the server has OIDC configured (`BLUEMELD_OIDC_ISSUER` and `BLUEMELD_OIDC_CLIENT_ID`), so nobody is locked out: 422 "Local accounts can't be turned off: SSO (OIDC) is not configured on this server, so nobody could sign in, including you". `GET /admin/organization` reports this as `oidc_configured`. |
| `intel_lead_approves_urgent` | Boolean (true) | Admin | The Intel lead may approve an urgent action request before endorsing it, on the incident commander's word (2.9). `/v1/me` carries it as `org.intel_lead_approves_urgent`. |
| `allow_self_approval` | Boolean (false) | Admin | Whoever raised an action request may also decide on it; each such endorsement or approval is audited (2.9) |
| `next_steps_strip` | Boolean (true) | Admin | When false, no board shows the what's-next strip (Part 9), for anyone. The board header carries it as `settings.next_steps`, so open boards follow a change when they next reload their header. |
| `attack_version` | Text ("bundled") | Admin; set by ATT&CK import | A label only: the technique catalog is shared by every organization on the server (1.3) |
| Pipeline | Ordered stages (default `[intel, management]`) | Admin | See 3.7 |
| Action catalog | Action types (seeded with five) | Admin | See 3.9 |

Any other key in `settings` is stored as given. Settings merge; a key cannot be removed through the API. When any value is refused, nothing is saved. Every save writes audit `admin.organization.updated` with the field names sent (3.12 adds the Management view's change).

<!-- src: backend/bluemeld/admin/routes/organization.py, backend/bluemeld/admin/settings.py, backend/bluemeld/admin/routes/workspaces.py, backend/bluemeld/agents/router.py (pause_coach), backend/bluemeld/agents/allowance.py, backend/bluemeld/agents/routing.py, backend/bluemeld/core/models.py -->

### 3.1 Network model

What a link between a team system and a COP system means:

| Behaviour | `separate_enclaves` | `shared_network` |
|---|---|---|
| A linked system is | A copy | The same machine |
| Containment executed on a team's linked system | Stays in that workspace | Every other workspace's system linked to the same COP system is marked contained ("another team (shared network)") and its map refreshes. Audit `cop.containment_propagated`. |
| Adding an identifier to a linked system | Stays local | Added to the COP system, and to every other linked team system |
| Merging team systems | No COP effect | A survivor with no COP link takes the first merged system's. If the survivor and a merged system are linked to different COP systems, the merged system's COP system is retired: its identifiers and links move to the survivor's COP system. Audit `cop.merged`. |
| Actor replay | One replay per workspace (enclave), carrying only the systems the included versions touch in that team's map, with their subnets (4.15) | One replay across the COP (falls back to per-enclave if the COP has no systems) |
| COP map state "contained" | From containment events on linked systems | Same, plus propagated containment |

The board header exposes the setting to the UI. COP release imports behave the same in both models.

<!-- src: backend/bluemeld/cop/propagation.py, backend/bluemeld/cop/replay.py, backend/bluemeld/ttp/replay.py, backend/bluemeld/actions/execution.py, backend/bluemeld/environment/routes/systems.py -->

### 3.2 IOC mode

| | `fusion_confirms` (default) | `review_cell` |
|---|---|---|
| A team member flags an IOC | It becomes a `candidate` that Intel confirms or rejects | It counts as `yes` at once; Intel may clear it |
| A team member asks for `yes` | 403 | Treated as a flag |
| A team flag or unflag after Intel confirmed (`yes`) or rejected (`no`) it | 403 "The {Intel cell} set this IOC decision; ask them to change it" | Same |

Intel can always set `yes`, `no`, or `unassessed`. Unvetted candidates appear on the Intel IOC queue and as a waivable version-check item ("IOC candidate <value> is not vetted yet (confirm or reject it)."). A missing or unknown stored mode reads as `fusion_confirms`.

<!-- src: backend/bluemeld/observables/service.py, backend/bluemeld/reports/gate.py -->

### 3.3 Model policy

| Policy | Routes allowed |
|---|---|
| `off` | None. Every model feature falls back or refuses (section 5). |
| `cloud` | The Anthropic route first, then the local fallback route if `BLUEMELD_LOCAL_MODEL_BASE_URL` is set |
| `local` | Only `local/…` routes. With no local endpoint configured, every model feature behaves as if off. |

The board header reports `coach.enabled`: true when the policy leaves a model to ask (not `off`, and not `local` without a local endpoint). Under a `local` policy without one, the rewrite is refused at once (409), a diagram fails at once, and a campaign draft is the outline at once, as under `off`.

**Models.** An admin may choose the Claude model of each task (organization setting `models`: task → model): `coach_training`, `coach_guided`, `coach_operational`, `rewrite`, `map_agent`, `campaign_draft`, each one of `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`, `claude-haiku-4-5`, `claude-sonnet-5`. A chosen model takes the place of the task's primary route (5); its fallback route stays, and under the `local` policy it is skipped like any Claude route. A task left out asks its default. Anything else is refused (422): "The models setting must map each task to a model", "Models are chosen only for …, not …", "The model for {task} must be one of …, or empty for the default". A firm kit carries the choices.

<!-- src: backend/bluemeld/agents/adapter.py, backend/bluemeld/boards/views.py -->

### 3.4 Coach mode

| Mode | Model route | Guard | Technique hints | Coach context |
|---|---|---|---|---|
| `training` | Haiku 5.5 | Blocks query syntax, code blocks, and any technique id or name (of five characters or more) the team did not write first | None | ATT&CK tactic descriptions only |
| `guided` | Haiku 5.5 | Blocks query syntax, code blocks, and more than three technique ids | Yes | Technique catalog (ids and names) |
| `operational` | Sonnet 5.5 | Every sentence that asserts a finding must cite evidence | Yes | Technique catalog |

The mode in force is the workspace's when the organization is unlocked and the workspace has one, else the organization's. Each mode has a system prompt of its own (5): who the investigator is, what the coach does for them, and the mode's rules. The model route is the default; an admin may choose another (3.3).

<!-- src: backend/bluemeld/agents/coach.py, backend/bluemeld/agents/guard.py, backend/bluemeld/agents/context.py, backend/bluemeld/ttp/hints.py -->

### 3.5 Labels, exercise and operational wording

The API always uses neutral names. Labels only change display text. Default labels, the exercise preset (`bluemeld create-org --exercise`, also used by the demo), and the real-world meaning:

| Key | Default | Exercise preset | Real-world meaning |
|---|---|---|---|
| `workspace` / `workspaces` | Workspace / Workspaces | Blue team / Blue teams | An IR team, SOC shift, business unit, or engagement |
| `investigator` | Investigator | (unchanged) | Analyst, hunter, responder |
| `intel_cell` | Intel cell | Fusion cell | Threat intel analysts who vet every report |
| `management` | Management | (unchanged) | CISO, leadership, client executives |
| `gold` | Gold team | Gold cell | Tool specialists who carry out remediations |
| `bulletin` / `bulletins` | Bulletin / Bulletins | Advisory / Advisories | An Intel release to workspaces |
| `investigation` / `investigations` | Investigation / Investigations | (unchanged) | — |
| `external_stage` | External stage | (unchanged) | Legal, compliance, client stage, or an exercise judging service |

The exercise preset also sets coach mode `training`. Both CLI paths set model policy `off`.

Where the backend itself uses labels:

- Stage labels. The internal stages keyed `intel` and `management` show the `intel_cell` and `management` labels unless an admin gave the stage a custom label (anything other than "intel", "management", or "intel cell", any case). Any other stage shows its own label, or its key capitalized.
- System cards for re-attribution, recall, request-update and the version check (2.6) use `intel_cell` and `management`; a recalled report's returned feedback names the `intel_cell`.
- Action-request cards and history steps for endorse, decline and the Intel lead's urgent approval ("endorsed by the {intel_cell}, awaiting approval", "declined by the {intel_cell}", "approved by the {intel_cell} lead"), and the refusals "Only an urgent request can be approved by the {intel_cell} lead; endorse this one" and "Only a request the {intel_cell} has endorsed can be denied", use `intel_cell`.
- Refusals: the coach-paused error ("paused by the {intel_cell}"), the IOC decisions ("Only the {intel_cell} confirms or rejects IOCs", "The {intel_cell} set this IOC decision; ask them to change it"), marking an observable common ("Only a lead or the {intel_cell} marks observables as common"), a question's recipient (2.14), the requirements (2.19), and a TTP report's ("{management} has this report: use Re-attribute to move it to another actor (a new version goes to {management} for a decision)", "The report is under review; the suggestion waits until it is returned (the {intel_cell} or {management} can return it now)").
- The cell names on questions, and the "{intel_cell} assessment" heading (the TTP view and the PDF/DOCX exports), use `intel_cell` too.
- Webhook chat messages (4.18) use the labels.

Admins may set any label key. Values are trimmed; empty ones (spaces only included) are dropped and fall back to the default.

<!-- src: backend/bluemeld/core/models.py, backend/bluemeld/cli.py, backend/bluemeld/seed/defaults.py, backend/bluemeld/seed/demo/organization.py, backend/bluemeld/reports/stages.py, backend/bluemeld/reports/pipeline/, backend/bluemeld/actions/decisions.py, backend/bluemeld/actions/trail.py (intel_label), backend/bluemeld/observables/service.py, backend/bluemeld/requirements/service.py, backend/bluemeld/ttp/service.py, backend/bluemeld/linkchart/questions.py, backend/bluemeld/integrations/chat.py, backend/bluemeld/reports/exports/document.py, backend/bluemeld/reports/exports/marking.py -->

### 3.6 Retention and legal hold

- The worker runs a sweep about once an hour, and on its first tick after it starts.
- It skips organizations with no `retention_days`, with `legal_hold` on, or archived (2.20).
- It removes boards whose status is `closed` and whose `closed_at` is older than the retention period, unless the board's own `legal_hold` is set. Draft, open, and merged boards are never removed. A retention longer than the calendar reaches back (more days than have passed since year 1) removes nothing, and the other organizations are still swept.
- For each removed board it tries to delete every evidence object (object lock may keep the bytes), writes audit `retention.removed` (system actor, with the board's number), deletes the coach's exchange log for the board (`agent_messages`, which names the board without a foreign key; the map agent's rows name none), and deletes the board row. The database cascade then removes its cards and their edit history, evidence rows, events, observable links, hypotheses, members, remediations, action and assistance requests, TTP reports that originate on it, and those reports' versions, reviews, and gaps.
- **Accepted versions are kept**: they are the record {management} received. A version belongs to its TTP report and a report to its origin board (foreign keys that cascade), so a version cannot outlive them. A board whose TTP reports include one with an `accepted` version therefore keeps its row (still closed, its summary, {management} summary, assessment and confidence cleared) and those reports, with all their versions, reviews and gaps. Everything else on it goes as above: its evidence objects and rows, cards and their edit history, events, observable links, hypotheses, members, remediations, action and assistance requests, links, its agent exchange log, and its other TTP reports. The audit entry also lists the kept reports (`kept_ttp_reports`). The sweep comes back to such a board every hour but removes, and audits, only what was added since; once none of its reports has an accepted version (a recall, or a withdrawal that recalls it), the next sweep deletes the board whole.
- Legal hold (organization or board) also blocks tombstoning, and forgetting a card's edit history (2.2).
- A board's own legal hold works like the organization's for that board. A lead of its team, or an admin of the organization, places or lifts it (`PUT /investigations/{id}/legal-hold` with `{"legal_hold": true|false}`; the board page's More menu, Part 9; while the incident is archived, only an admin, 2.20), in any state but `merged` (409 "This board was merged into another, which holds its content; put that board on legal hold"). Each change is audited as `investigation.legal_hold` with its `value`; placing a hold that is already on (or lifting one that is off) changes nothing. The board records who placed the hold and when (shown as a **legal hold** badge on its header). A merge carries a duplicate's hold to the survivor, where its evidence goes (4.12).

<!-- src: backend/bluemeld/worker.py, backend/bluemeld/retention.py, backend/bluemeld/boards/evidence.py, backend/bluemeld/boards/holds.py, backend/bluemeld/boards/routes/boards.py, backend/bluemeld/migrations/versions/0010_board_legal_hold.py, backend/bluemeld/migrations/versions/0001_baseline.py -->

### 3.7 Pipeline

`PUT /admin/pipeline` (admin) validates:

- The first stage is the Intel cell's own: key `intel`, internal, owner role `intel` (422 "The first stage must be the Intel cell").
- Every stage has a key, as text and not blank (422 "Every stage needs a key"); keys are unique (422 "Stage keys must be unique"). Its kind is `internal` or `external` (422 "The stage <key> must be internal or external"). A stage without a label is labelled with its key, capitalized. A field of the wrong JSON type (a number for a key or a label, say) is refused with FastAPI's list of errors (422).
- Internal stages need owner role `intel` or `management` (422 "The internal stage <key> must be owned by intel or management (owner_role)").
- External stages need a registered service account of this organization (422 "External stage <key> needs a registered service account").
- A Management stage must be last (422 "Management must be the last stage when it is in the pipeline").
- A stage that TTP reports are in can be relabelled, moved, or given another service account, but not removed (409 "<n> TTP reports are in <stage label>; a stage can be removed only when no report is in it", "1 TTP report is in …" for one), nor made internal or external or given another owner role (409 "…; its kind and owner role can change only when no report is in it"). Other stages can be removed while reports are in review elsewhere.
- A removed stage is retired, not deleted: it leaves the pipeline, its account no longer approves action requests, and the reviews it held (their decisions and questions) stay in the reports' history. Adding its key again brings it back.
- `may_approve_actions` lets the service account owning an external stage approve action requests (it also needs the `actions:approve` scope). Management users always approve, whatever the pipeline, so the flag is not an option for internal stages: the server stores it as on for the Management stage and off for the Intel stage, whatever is sent.

Every save is audited (`admin.pipeline.updated`, with the stage keys). Typical shapes: `[intel, management]` (default), `[intel, judging, management]`, `[intel, judging]` (judging accepts), `[intel]` (Intel's forward accepts).

<!-- src: backend/bluemeld/admin/routes/pipeline.py, backend/bluemeld/admin/pipeline_rules.py, backend/bluemeld/reports/pipeline/flow.py, backend/bluemeld/reports/pipeline/decisions.py -->

### 3.8 Replay clustering

Steps group events with the same timestamp. With a window, events within the window of a step's first event join it. Default: no window under 60 items, 300 s from 60 to 500, and at least 300 s above 500 (forced). `replay_cluster_window_s` replaces the default up to 500 items; above 500 the window is the larger of 300 s and the setting. A stored value that is not a whole number of seconds is ignored. Unknown-time items go last, one per step.

<!-- src: backend/bluemeld/reports/keyframes.py -->

### 3.9 Action catalog

`PUT /admin/action-types` upserts by key (slugged from key or label). An item without a key or a label is refused with 422 "Each action needs a key and a label", and two items in one save that slug to the same key with 422 "Two actions would share the key X; give one of them its own key". Each type has a label, platform, executor group (default `gold`), and target kind: an observable type (`ip`, `domain`, `user`, `host`, `url`, …, or one of the organization's own custom types, 4.4; a free-text target is read as one), `subnet`, or empty for any target. Any other target kind is refused with 422 "<kind> is not a target kind: pick an observable type, subnet, or none", and a field of the wrong JSON type (a number for a label, text for `enabled`) with FastAPI's list of errors (422). `needs_customer_approval` (default false) makes every approval of the action name the customer's authority (2.9). Types left out of the list are disabled, never deleted. Changing an action's executor group (renaming the group) moves the action's requests that are still to be carried out, approved tasks and requests not yet decided (raised, endorsed or returned), to the new name; each gets a `rerouted` history step ("Moved from <old> to <new> in the action catalog"), and the queues are told. Executed, failed, declined and denied requests keep the group they had. Users' executor groups don't change: a Gold user given explicit groups keeps `gold` only if it is listed. The save's audit entry `admin.action_types.updated` records `count` and how many requests were `rerouted`. Seeded types: block IP at the firewall, block DNS, lock out a user, network-contain a host (all `gold`), and isolate a subnet (`netops`).

<!-- src: backend/bluemeld/admin/routes/catalog.py, backend/bluemeld/seed/defaults.py -->

### 3.10 Deployment settings that change product rules

Set by environment variables (`BLUEMELD_…`), not per organization: `max_upload_mb` (25), `max_request_mb` (the hard cap on any request body; unset, `max_upload_mb` + 2), `max_attack_import_mb` (100: the Admin ATT&CK import's own cap, never below the one on other requests), `session_hours` (12), `cookie_secure` (cookies are also Secure on any request that arrives over HTTPS), `sign_in_failure_limit` (10) and `sign_in_window_minutes` (15) (sign-in throttling, 6.3), `webhook_allow_private` (false: webhooks reach only public addresses, 4.18), `cors_origins` (none: no cross-origin access; a `*` entry never allows credentials), `object_lock_days` (0; when > 0, evidence cannot be deleted for that many days), `storage_backend` (`local` or `s3`), OIDC settings (`oidc_org_slug` picks the organization OIDC users land in; otherwise the oldest organization), `anthropic_api_key`, `local_model_base_url`, `routing_file` (overrides model routes), `run_worker`, `worker_poll_seconds` (1.0), `seed_demo`, and `base_url` (OIDC redirect and links in chat messages). A variable set to the empty string counts as unset, so the setting keeps its default (docker-compose passes every variable it lists, as empty when `.env` leaves it out).

<!-- src: backend/bluemeld/config.py, backend/bluemeld/storage.py, backend/bluemeld/core/router_auth.py, backend/bluemeld/body_limit.py, backend/bluemeld/app.py -->

### 3.11 Internal domains

An organization's machines often have FQDNs under an ordinary-looking suffix (`fs-port-03.halcyon.test`, `web01.corp.acme.com`) rather than an internal TLD (`.local`, `.corp`, `.lan`, …). An admin names those suffixes in `settings.internal_domains` (Admin, Organization, **Internal DNS domains**).

- **Kept** trimmed, lower-cased, without leading or trailing dots, once each, in the order given. Empty entries are dropped. Each must be a DNS name of two or more labels, the last beginning with a letter; at most 50 (`GET /admin/organization` serves the cap as `internal_domains_max`). Anything else is refused with 422 and nothing is saved: "<entry> is not a DNS suffix: write it as corp.example.com", "The internal domains must be a list of DNS suffixes, such as corp.example.com", "Name at most 50 internal domains". Null clears the list.
- **Effect**: a name *under* a suffix (not the suffix itself, which is the organization's domain) is read as one under an internal TLD is. The extractor types it `host.fqdn`, also in a `host=` field (4.3); the tag menu's classifier ranks it a host first, in the browser too (`/v1/me` carries the list as `org.internal_domains`) and in `POST /observable-classify`; and a system matches it to its machine's short name (`fs-port-03.halcyon.test` is `FS-PORT-03`, 4.5), on the map, for event endpoints, in event suggestions, in the COP, and in Add findings' **known system**. Chips already extracted keep their types until their card is edited.

<!-- src: backend/bluemeld/observables/internal_names.py, backend/bluemeld/admin/routes/organization.py, backend/bluemeld/observables/taxonomy.py (is_internal_name), backend/bluemeld/core/me.py, backend/bluemeld/cop/identifiers.py (find_cop), frontend/src/shared/observables/classify.ts (setInternalDomains) -->

### 3.12 Management view

What Management sees of the teams' boards, for the two jobs the role does (Admin, Organization, **{Management}**, **What {Management} sees**):

| | `reviewed` (default) | `live` |
|---|---|---|
| Suits | A white cell judging what the teams reported | An incident commander directing the response |
| Boards Management may open live (`/management/i/:id`, read-only) | Those a version it may see references (not superseded, within its clearance) | Every board of the organization, in any state, whether or not a report relies on it |
| `GET /management/investigations?state=open\|closed\|all` (the {Investigations} page; `all` by default, `open` is open and draft boards, `closed` is closed and merged ones, anything else is 422 "The state must be open, closed or all") | Those same boards | Every board of the organization |
| Management's navigation and dashboard | As in Part 11 | Adds the **{Investigations}** nav item; the **Open {investigations}** tile opens that page |

The setting changes which boards Management opens, nothing else: on a board it opens, items are still badged vetted or working, a card that is text evidence still carries no text (nor its edit history, 1.3 note 5), and evidence is still downloaded only as note 3 of 1.3 allows (released by the Intel lead, or cited by an action request in Management's queues). Comments and suggestions (`POST /management/investigations/{id}/comments`), evidence metadata, and the board's live-update topic (`inv:<id>`) follow the boards Management may open. Reads stay audited (`investigation.read_live`). `/v1/me` carries the setting as `org.management_view`; a missing or unknown stored value reads as `reviewed`. A change of the setting is audited with both values (`admin.organization.updated` with `management_view: {from, to}`).

The list returns at most 1,000 boards, most recently active first, each as a short row: id, number, title, status (`status` with its label, and `raw_status`), team (`workspace_id`, `workspace_name`) and last activity (`last_activity_at`), never the board's texts. No live message tells Management that a team opened or closed a board, so the page refetches the list every 30 s.

Reading live, Management may open a board whose reports reached it above its clearance, or not at all: its items are badged working (in no report Management has received), and its report rows are plain text, as for any report without a visible version.

<!-- src: backend/bluemeld/core/models.py (ManagementView, Organization.management_view), backend/bluemeld/core/scoping.py (management_investigation_visible, management_refs), backend/bluemeld/reports/portal.py (management_boards), backend/bluemeld/reports/routes/management_live.py, backend/bluemeld/admin/routes/organization.py, backend/bluemeld/core/me.py -->

### 3.13 Firm kit

A firm kit is an organization's setup as one JSON file (`kit_version` 1), with no incident data in it, so a firm can keep its setup in version control and stand the next incident's deployment up from it (`docs/user-guide.md`).

**What a kit carries:**
- **Settings:** `labels` (the overrides), `coach_mode`, `coach_mode_locked`, `model_policy`, `pii_redaction`, `retention_days`, `allow_restricted_html_export`, `next_steps_strip`, `intel_lead_approves_urgent`, `allow_self_approval`, and under `settings`: `ioc_mode`, `network_model`, `management_view`, `replay_cluster_window_s`, the coach's model allowance (`coach_model_per_hour`, `coach_model_per_day`), `coach_show_reasons` and the model choices (`models`, 3.3).
- **The pipeline:** its stages in order, each with its key, label, kind and (internal) owner role. An external stage is listed by key, label and kind, without its service account.
- **The libraries:** the action catalog's enabled actions, the question bank, the data sources, the canned questions, the custom observable types, and every TTP template level as stored.
- **Threat actors:** the curated ones (not a team's proposal, a merged actor, or the default "Unknown actor"): name, kind, aliases, description, ATT&CK group, and the live brief's text and TLP. Never a published brief version.
- **Requirements:** those still on the list (open or answered), in order: the question and why it matters, never an answer.
- **For the reader:** `attack_version` (the organization's label) and `source` (the organization's name, the BlueMeld version, and when the kit was exported).

**What it leaves out:** internal DNS domains, legal hold, the local-accounts setting and the {intel_cell}'s coach pause; teams and people; webhooks and API clients; the COP and the teams' environments; and everything on a board.

**Export:** `GET /admin/kit` (Admin, Organization, **Firm kit**, **Export kit**), or `bluemeld export-kit --org <slug>`, which writes the kit to standard output. The file is named `bluemeld-kit-<slug>-<YYYY-MM-DD>.json`. Its lists are in a fixed order, so two exports of one setup differ only in `source`. Audited as `organization.kit_exported` (the command's as a system action).

**Import:** `POST /admin/kit` (a multipart `file`; **Import kit**), or `bluemeld create-org … --kit <file>`.
- **Only into an organization with no boards yet:** otherwise 409 "A kit sets up a new incident; this one already has boards".
- **Checked whole first.** A file that is not JSON is refused (422 "The file is not valid JSON (line …, column …)"), as is one without a whole-number `kit_version` (422 "The file is not a BlueMeld kit: it has no kit_version") and one from a newer BlueMeld (422 "The kit was made by a newer BlueMeld (kit version 2); this server reads kit version 1, so upgrade it first"). A key a kit may not hold is refused, naming the first problem: 422 'The kit can't be imported: The field "settings.legal_hold" is not one this request takes'.
- **Every value is checked as the admin's or the {intel_cell}'s own edit is** (3, 3.7, 3.9, 4.14), and nothing is saved when one is refused. A template's problem names the template: 422 "The kit's template for T1078: Field x: the kind must be one of …". Every key and name is read without the spaces around it and held to the width of the column it fills (422 'The kit can't be imported: The field "pipeline[1].key" can have at most 40 characters'); free text (a brief, a description, notes) is kept as written. A file nested too deeply for the parser is refused (422 "The file is not a BlueMeld kit: its JSON is nested too deeply").
- **A part the kit doesn't have** (missing or null) is left as it is. The settings, the pipeline, the catalog, the libraries and the templates the kit has replace the organization's; custom types, actors and requirements are added beside the organization's, so an empty list of those changes nothing.
- **In order:**
  1. **Custom observable types,** under the kit's keys, because the catalog and the templates name them. An existing key takes the kit's name. A name a built-in type has (422 "The kit's observable type {name} has the name of a built-in type"), or another custom type has under another key (422 "There is already an observable type called {name}, under another key"), is refused, as is a kit with two types of one key or one name in any case (422 "The kit has two observable types with the key {key}", "The kit has two observable types called {name}").
  2. **Settings:** each one the kit has. A null `retention_days` keeps everything.
  3. **The pipeline:** the internal stages, in order (3.7), so it must start with the {intel_cell}'s stage. An external stage is left out, because its service account and secret belong to one deployment. A stage with an empty label follows the organization's display labels, as a new organization's do.
  4. **The action catalog:** the kit's actions, enabled. The organization's other actions are disabled (3.9).
  5. **The question bank, data sources and canned questions:** replaced.
  6. **TTP templates:** the kit's levels replace the organization's; the base template stays when the kit has none. A level for a technique this server's ATT&CK lacks is left out; two levels for one technique are refused (422 "The kit has two templates for T1078").
  7. **Threat actors:** added as curated, with their live briefs. One whose name an unmerged actor has (in any case) is left out, so "Unknown actor" is never doubled.
  8. **Requirements:** added at the end of the list as open. One the list already asks (in any case), or one past the list's 20 (2.19), is left out.
- **Starter content:** every piece of starter content (each catalog and each seed TTP template, `seeded_defaults`) is then recorded as given, so no later start gives back what the kit replaced.
- **The answer** lists the settings set (`settings`), how many of each part were saved (`saved`), what was left out and why (`skipped`: part, item, reason), and notes (`notes`: an ATT&CK version that differs from the kit's). It is audited as `organization.kit_imported`, with the settings, the counts, and how many items were left out, and `management_view` `{from, to}` when the kit changed what Management sees (3.12). A kit can also switch model calls on (`model_policy`): the settings it set are in the answer.

**A new incident's organization:** `bluemeld create-org --name <name> --slug <slug> --admin-email <email> --admin-password <password> [--exercise] [--kit <file>] [--teams <file>] [--users <file>]` on the host (`--admin-password -` reads it from standard input). It checks the name (1 to 200 characters), the slug (lower-case letters and digits joined by hyphens, at most 80, and no other organization's) and the password (6.4), and reads and checks every file before it creates anything. It then creates the organization with its starter content and model calls off (`model_policy` `off`; `--exercise` sets the training coach and the exercise labels, 3.5) and its admin, named "Administrator" and cleared for TLP:RED, and imports the kit (above), the teams and the people (4.20) as the new admin would. Each step is audited as a system action (`organization.created`, `organization.kit_imported`, `admin.workspaces.imported`, `admin.users.imported`), and one commit saves them all: any refusal creates nothing and exits with status 1, naming the flag.

<!-- src: backend/bluemeld/incident/kit.py, backend/bluemeld/incident/kit_import.py, backend/bluemeld/admin/routes/kit.py, backend/bluemeld/admin/settings.py, backend/bluemeld/admin/pipeline_rules.py, backend/bluemeld/admin/catalog_rules.py, backend/bluemeld/seed/defaults.py (record_all_given), backend/bluemeld/incident/commands.py (export-kit), backend/bluemeld/incident/setup_commands.py (create-org), backend/bluemeld/incident/stand_up.py -->

---

## 4. Data rules

### 4.1 Identifiers and numbering

- Every main object has a prefixed, time-ordered id (a ULID): `org_`, `ws_`, `usr_`, `cli_`, `inv_`, `crd_`, `ev_`, `evt_`, `hyp_`, `rem_`, `obs_`, `otype_`, `sys_`, `sub_`, `edge_`, `svc_`, `bsl_`, `upl_`, `ttp_`, `ta_`, `brf_`, `abv_`, `ver_`, `stg_`, `rev_`, `gap_`, `ar_`, `asr_`, `act_`, `bul_`, `whk_`, `csub_`, `csys_`, `cedg_`, `copr_`, `cmp_`, `qst_`, `crev_` (a card's earlier text), `req_` (a requirement), `rqa_` (a requirement's answer). Questions asked of several teams at once share a `qbt_` batch id. Join rows, links, mentions, relations, audit rows, outbox rows, deliveries, and jobs use integers.
- **Board numbers** (`#7`) count up per workspace from 1 and are never reused.
- **TTP numbers** count up per workspace from 1, assigned when a report is drafted. Withdrawn or abandoned drafts leave gaps.
- Both counters are taken atomically (one `UPDATE … RETURNING` that holds the workspace row until the request commits), so two boards or two reports created in one workspace at the same instant each get their own number; neither request fails.
- **TTP keys** are `<team code>-T<number>`, for example `BLUE1-T7`. If a workspace somehow has no code, the slug in upper case (letters and digits, max 10; `WS` when none is left) is used.
- **Version numbers** count per TTP report. **Brief version numbers** count per actor. **COP release numbers** count per organization.
- Each of these is taken while the report, the actor or the organization is held until the request commits, so two taken at the same instant are consecutive; neither request fails (4.22).

<!-- src: backend/bluemeld/db.py (new_id), backend/bluemeld/core/counters.py (take_number), backend/bluemeld/core/locks.py, backend/bluemeld/boards/investigations.py, backend/bluemeld/ttp/service.py, backend/bluemeld/ttp/assemble.py (team_code) -->

### 4.2 Team codes

- 2 to 10 characters, letters and digits, starting with a letter. Input is trimmed and upper-cased. 422 "A team code is 2 to 10 letters and digits, starting with a letter, for example BLUE1 or CYAN".
- Unique in the organization. 409 "<team> already uses the code <code>" ("Another team already uses the code <code>" for a code an earlier row of the same workspaces CSV took).
- Fixed once the team has any TTP report. 409 "<code> is already on <n> reports; a team's code can't change once it has filed a report" ("1 report" for one).
- When none is given (CSV row without a code, CLI, seeding), one is suggested from the name or slug ("blue-1" → `BLUE1`): its letters and digits in upper case, leading digits dropped, at most 10 (`TEAM` when fewer than 2 are left), with 2, 3, … added to make it unique (cut to stay within 10).
- Each team also gets a stable colour slot (creation order) for the badges Management sees.

<!-- src: backend/bluemeld/core/teams.py, backend/bluemeld/admin/routes/workspaces.py -->

### 4.3 Observable taxonomy, normalization, extractor, classifier

**Types** (from `observables/taxonomy.json`; `type.subtype`):

| Type | Subtypes | Names a system | IOC hint |
|---|---|---|---|
| `ip` | `ipv4`, `ipv6` (an IPv6 address or range), `cidr` (an IPv4 range) | Yes | Only external addresses |
| `port` | `port` | No | No |
| `mac` | `mac` | Yes | No |
| `asn` | `asn` | No | No |
| `host` | `hostname`, `fqdn` (internal) | Yes | No |
| `domain` | `fqdn` | Yes | Yes |
| `user` | `domain_account`, `upn`, `username`, `sid` | No | No |
| `hash` | `md5`, `ja3`, `ja3s`, `imphash`, `sha1`, `sha256`, `sha512`, `ja4`, `jarm`, `ssdeep`, `tlsh` | No | Yes |
| `url` | `url` | No (resolves by its host) | Yes |
| `user_agent` | `ua` | No | Yes |
| `email` | `address` | No | Yes |
| `email_subject` | `subject` | No | Yes |
| `message_id` | `message_id` | No | No |
| `file` | `filename`, `path` | No | Yes |
| `process` | `image` | No | No |
| `registry` | `key` | No | Yes |
| `command` | `cmdline` | No | No |
| `timestamp` | `iso`, `syslog`, `date`, `time`, `epoch` | Not stored as an observable (422) | — |
| `cve` | `cve` | No | No |
| `x_…` (custom) | `custom` | No | No |

**Normalization**, applied before storing and matching: trim the spaces and quotes around the value and the commas and semicolons after it, then refang (`[.]`, `(.)`, `{.}`, `[@]`, `(@)`, `[://]`, `[:]`, and `hxxp` and `fxp` at the start), repeatedly, so `x[[.]]y` becomes `x.y` and a quoted `"hxxp://…"` is refanged too. Spaces are what Python counts as spaces, in the browser too. Then per type: IPs canonical form (CIDR as a network; IPv6 always in hex groups, `::ffff:c000:280` and never `::ffff:192.0.2.128`), and a value that is no IP (which validation refuses) kept in lower case; domains lower case without a trailing dot; hosts upper case for bare names and lower case for FQDNs; `DOMAIN\user` becomes upper-case domain and lower-case user; URLs lower-case the scheme and host only (the host ends at the path, `?` or `#`; user info is kept as written); hashes, emails, processes lower case; ASN and CVE upper case; MAC lower case with colons, however it is written (`00-1A-…`, Cisco's `001A.2B3C.4D5E`, or bare `001A2B3C4D5E`). Normalizing a normalized value changes nothing. Values longer than 1,000 characters are refused.

**Validation**: an `ip` value must be, once cleaned, an IPv4 address (four octets of 0–255, no leading zeros), an IPv6 address in hex groups (full or compressed), or either with a prefix length (a CIDR range; host bits are allowed and dropped; the prefix in ASCII digits, leading zeros allowed). Anything else is refused with 422 "<value> is not an IPv4 or IPv6 address, or a CIDR range": `10.4.2.300`, `10.4.2.0/33`, a netmask (`/255.255.255.0`), a zone ID (`fe80::1%eth0`), IPv4 inside IPv6 (`::ffff:10.0.0.1`). This holds everywhere a value becomes an observable: tagging, system identifiers and event endpoints are refused, and an action request's free-text target that is no valid value of its kind is kept as text, naming no system or observable. Other types take any text. The browser applies the same rule before sending: tagging on the board, picking a type in the type finder (event endpoints, TTP report fields, a chip's type), adding a system's identifier, and a new system's identifier show the same message as an error toast, send nothing, and keep what was typed.

**Extractor** (runs on every card save, on the first 200,000 chars of the card text plus its evidence text when the text doesn't already hold it; coach and system cards carry no chips). It finds, most specific first, with no overlapping spans: email subjects, user agents (after a `User-Agent:` header; in a quoted `http_user_agent`, `useragent` or `user_agent` field, ECS's `user_agent.original` and `"user_agent": {"original": …}` included; an Apache or NCSA combined log line's last quoted field; and CEF's `requestClientApplication=`, to the next `key=`; never `-`), a pasted table's cells under a user-agent, account or machine column (below), URLs (not an XML namespace's, `xmlns="http://schemas…"`), Message-IDs (the `<…@…>` values of `Message-ID`, `In-Reply-To` and `References` headers, a folded header's further lines included, and of a mail log's `message-id=`; never email addresses), emails (one in a Windows account field such as `TargetUserName` is the user's principal name, `user.upn`), registry keys, CVE ids (`CVE-2024-3094`, in any case), JA4, hashes (subtype from the 40 chars before it, so `ja3=` gives JA3; a CEF custom field's hash, `cs1=`, takes its label's, `cs1Label=ja3`, on the same line), IP ranges (an address with a prefix length is one `ip` range, `cidr` for IPv4 and `ipv6` for IPv6, never its network address), IPv4 (not a product's version, `Chrome/128.0.0.0`) and IPv6, MAC addresses (six pairs with one separator throughout, `00:1a:…` or `00-1A-…`, or Cisco's `001a.2b3c.4d5e`; not a time, a longer run such as IPv6 or a fingerprint, or a GUID), `DOMAIN\user` (also `DOMAIN\\user`, its backslash escaped in JSON; not inside a drive-letter path, a registry key, a share `\\server\share`, or a device path such as `USB\VID_0781&PID_5567`), `user=`-style keys, SSH users, `host=`-style keys, process images (names with one of the taxonomy's process extensions; a name standing alone that the tag menu reads as something else, such as `evil.com`, is left to the later passes, so it becomes a domain), file names, domains (names under internal TLDs or the organization's internal domains, 3.11, and known hosts become `host`, public TLDs become `domain`), and host-like tokens such as `WKS-FIN-07` (must contain a digit unless the workspace already knows the host; never in a URL's path or query, `/track/HLC-4420` or `?c=HLC-4420`, where it is a code; never a hash algorithm such as `SHA-256`, a text encoding such as `UTF-16`, a cipher, a protocol, a zone or an ATT&CK id). The well-known Windows principals (`NT AUTHORITY\SYSTEM`, `NT AUTHORITY\LOCAL SERVICE`, `NT SERVICE\…`, `BUILTIN\…`, `Window Manager\DWM-1`, `Font Driver Host\UMFD-0`) name no account and no machine, and neither does an account whose own domain field names one of those domains (`user.name: SYSTEM` beside `user.domain: NT AUTHORITY`; `SubjectUserName` beside `SubjectDomainName`), nor a Windows built-in account named alone (`SYSTEM`, `LOCAL SERVICE`, `NETWORK SERVICE`, `ANONYMOUS LOGON`).

- **Pasted tables** (Splunk's `| table` and `| stats`, Kibana's Discover grid): a header row of field names, at least two of them fields BlueMeld knows, then rows whose cells line up under it. Each cell is read as its column's field, sliced by the header's column starts (so a cell may hold spaces): a user agent, account or machine column types its cells, and event suggestions read each row as `key="value"` fields. A blank line, a `#` comment or a row that doesn't line up ends the table.

- **Fields** (the user and host keys above) are read as logs write them: `key=value` and `key: value`, quoted or not; JSON and Python pairs (`"user": "x"`); ECS's dotted keys (`user.name`, `host.name`, `host.hostname`, `agent.hostname`, which also end `source.user.name` and `winlog.event_data.TargetUserName`) and its objects (`"host": {"name": "x"}`); CEF's `suser`, `duser`, `shost` and `dhost`; and Windows event XML (`<Data Name="TargetUserName">x</Data>`, `<Computer>x</Computer>`). A host field with a public name is a domain where it may be an HTTP Host (`host=cdn.example`), and a machine where it only ever names one (`<Computer>`, `computer`, `workstationname`, `host.name`).
- **Registry keys** in quotes or brackets (`reg add "HKLM\…\Windows Defender\Real-Time Protection"`, a .reg file's `[HKEY_…]`) run to their closing quote or bracket, spaces included. A key standing free runs across spaces while backslashes follow, then its last segment runs to the end of the line, or else to a space; it ends before a `reg.exe` switch (` /v`) or a further field (` Details=`).

A chip has the type and subtype the tag menu's classifier ranks first for the same text, and its span is where its value is written (URLs defanged as `hxxps[://]…` included). Known hosts are the workspace's `host` observables, cached 30 seconds; a bare name of 3 or more characters among them is found in any letter case, last of all.

**Event suggestions**: one per line that carries a timestamp (ISO, RFC 2822, Apache and NCSA access logs, `[01/Oct/2026:10:00:00 +0000]`, month first with a year, `Oct 01 2026 10:00:00` or `Oct 1, 2026 10:00 UTC`, syslog with the current year, a date, or epoch seconds or milliseconds as the value of a time key, `timestamp`, `@timestamp`, `_time`, `ts` or `time`, a fraction dropped), max 50 in all, a pasted email's delivery included. A bare ten-digit number, a number under any other key, and a date written in numbers with the day or the month first (`01/10/2026`) are never read as times. Times are UTC: an ISO offset (`+02:00`, `+0200`, or hours alone, `+02`) or an RFC 2822 offset or zone name (`UT`, `GMT`, `EST`, `EDT`, `CST`, `CDT`, `MST`, `MDT`, `PST`, `PDT`) is applied, and a time that gives none is UTC; RFC 3339's lower-case `t` and `z` are read too. A date or time the calendar doesn't have (Feb 30, 24:00, an offset past ±23:59) is not read as one, and neither is a time whose UTC instant falls outside the years 1 to 9999. A pasted email (From plus To or Subject headers) becomes one `delivery` event from the relay IP (the first in the headers that is a valid IP) or sender domain. Pasted JSON (one object, an array of objects such as Kibana's pretty-printed documents, or objects one after another: one per line, or pretty-printed documents back to back as Discover copies them) is one suggestion per object that has a time, read from its own fields: its nested keys dotted as ECS names them, its time the first of `@timestamp`, `timestamp`, `_time`, `ts`, `time`, `event.created` and `event.start` it has. Each suggestion guesses the kind from keywords; the source and target from fields, arrows, or order; and the principal (the first user, a person before a machine account such as `FS-PORT-03$`, else the first process). The fields, any case:

- **Source:** `src=` and its kin (`src_ip`, `src_host`, `source`, `client`, …), ECS's `source.ip`, CEF's `shost`, and Splunk's Windows fields `Source_Network_Address`, `Source_Address`, `Client_Address`, `Source_Workstation`, `Workstation_Name` and `Workstation`. With none of them, a logon or a ticket request (`auth`, `movement`) comes from Windows' `IpAddress` or `WorkstationName` (event XML or a key); anything else comes from the machine that reported it, ECS's `host.name`, when the line goes somewhere else, and happened on it when it doesn't.
- **Target:** `dst=` and its kin (`dest`, `dest_ip`, `dest_host`, `server`, …), ECS's `destination.ip`, CEF's `dhost`, and Splunk's `Target_Server_Name`, `Target_Server` and `ComputerName`; with none of them, Splunk's `host` (the machine that logged a logon or a share access; the web host of a proxy line), never ECS's `host.name`.
- A field that names no machine (`-`, `::1`, `127.0.0.1`) is passed over, and a loopback address is never an end. An IPv4 written inside IPv6 (`::ffff:10.4.2.17`) is the IPv4.
- **An Apache or NCSA access log line** runs from its client (the address it starts with) to its virtual host when a `vhost_combined` line names one, and to nothing otherwise. A range of addresses is never a source or a target (a subnet is no system, 4.5); it stays among the event's observables. A machine is never both ends: a short name and an FQDN that starts with it (`FS-PORT-03`, `fs-port-03.halcyon.test`) on one line are one endpoint.

**Classifier** (the tag menu's ranking, also `POST /observable-classify`): each subtype's full-match patterns give a base score, adjusted by predicates (public or internal TLD, file or process extension, command head, has a digit). Bonuses: +30 when the field name before the selection (or, in a pasted table, its column's header) matches a keyword, +40 when the workspace already knows the value, +10 per recent use of that type for that text shape (max +30). Up to 12 candidates are returned. Every IP address and range validation accepts is offered as an IP (an IPv6 one as `ipv6`). Pattern lengths count characters, not UTF-16 units, and a selected word such as `constructor` is looked up in the known values like any other. The same algorithm runs in the browser; both pass the golden vectors, and the browser gives the backend's answers for the parity corpus (`parity_vectors.json`).

<!-- src: backend/bluemeld/observables/taxonomy.py, backend/bluemeld/observables/taxonomy.json, backend/bluemeld/observables/ipaddrs.py, backend/bluemeld/observables/validation.py, backend/bluemeld/observables/service.py (MAX_VALUE_CHARS), backend/bluemeld/boards/extractor.py, backend/bluemeld/boards/extractor_patterns.py, backend/bluemeld/boards/timestamps.py, backend/bluemeld/boards/suggestions.py, backend/bluemeld/boards/pasted_json.py, backend/bluemeld/boards/event_ends.py, backend/bluemeld/boards/grids.py, backend/bluemeld/boards/cards.py, backend/bluemeld/observables/routes/types.py -->

### 4.4 Custom observable types

- Named by people who tag (`POST /observable-types`: a workspace member, Intel or an admin; anyone else 403 "Only people who tag observables can add a type"); shared across the organization, and kept to it. Each organization has its own types: two organizations may each have an `x_mutex`, each with its own label, and neither can use the other's. Tagging, an IOC import, a template's observable fields (4.14), the action catalog's target kinds (3.9) and an action request's free-text target accept only the organization's own custom types (422 "<type> is not an observable type in this organization" otherwise), and an observable of a custom type is labelled with its organization's name for it.
- The label is 2 to 60 characters and must contain a letter or digit, in any script (422 "Name the type (at least two characters)", "Keep the name under 60 characters"). Whitespace is collapsed.
- The key is `x_` plus the slugged label (its ASCII letters and digits, the rest as `_`; `x_type` when none are left), max 20 characters, with `_2`, `_3` added to stay unique. Renaming keeps the key.
- Naming an existing custom type (case-insensitive) returns it (200 instead of 201). Naming a built-in type or subtype returns 409 "There is already a type called <label>" with a pointer to the built-in.
- A custom type has one subtype, `custom`, no classifier patterns, never identifies a system, and is never an IOC hint.
- Admin rename (`PATCH /observable-types/{key}`): same label rules; a built-in's name or another custom type's (case-insensitive) is 409 "There is already a type called <label>". Audit.
- Admin delete (`DELETE /observable-types/{key}`): 409 "<n> observables on boards, in reports or in events use <label>; retype or remove them first" ("1 observable … uses <label>; retype or remove it first") when any observable of that type is on a board, flagged `yes` or `candidate`, cited by a TTP report (in any state), or named by an event. Otherwise the leftover observables of that type are deleted with it. A type a catalog action targets (disabled ones included) or a TTP template level names is refused too, so the organization's firm kit stays importable (3.13): 409 "<label> is named by the action <label>, the TTP template for <technique>; change them first" ("… change it first" for one; at most three are named). Audit.
- Exports: MISP sends them as `other` attributes with `to_ids: false`. STIX skips them.

<!-- src: backend/bluemeld/observables/custom.py, backend/bluemeld/observables/custom_registry.py, backend/bluemeld/observables/taxonomy.py, backend/bluemeld/observables/routes/types.py, backend/bluemeld/ttp/templates.py, backend/bluemeld/reports/exports/misp.py, backend/bluemeld/reports/exports/stix.py -->

### 4.5 Systems

- A system belongs to one workspace. Identifiers are observables of type `ip`, `host`, `domain`, or `mac`. **A range of addresses names no system**: an `ip` value with a prefix length (`10.4.0.0/24`, even `/32`) is a subnet. Where a typed value would name a system (a TTP report's system fields, an event's endpoint, a system's identifier) a range is refused with 422 "A range of addresses is a subnet, not a system: pick the systems in it instead", and nothing is created. An action request whose target is a range on its own (isolating a subnet) keeps the range as its target and its observable, naming no system. A URL resolves by its host part (refanged, without user info, port, path, query or fragment). **One observable names at most one system.**
- **Resolution** (`find_system`): a host or domain value also matches the other type, and a machine's FQDN its short name (`web01.corp.local` matches `WEB01`): a host value, or a domain under an internal TLD or one of the organization's internal domains (3.11), never a public domain (`vpn.evil-example.net` is not `VPN`). The other way, when an endpoint is discovered (an event, a TTP report, an action request target) and in Add findings' **known system** (4.23), a short name with no system of its own matches the system an FQDN under an internal TLD or internal domain names (`FS-PORT-03` finds the system an inventory named `fs-port-03.halcyon.test`), when exactly one does; when several do (the same short name under two suffixes), it matches none, and a new system is discovered. A system's identifiers, added by hand or by an asset list, still match exactly: a short name added beside its FQDN makes a second system, and the merge suggestions offer to merge the two. Merged systems resolve to their survivor; search finds a survivor by its aliases' identifiers too.
- **Discovery**: naming an unknown endpoint in an event, a TTP report, or an action request target creates a system (source `discovery`) with that identifier.
- **Band** (`red`, `grey`, `blue`): a subnet has a band too (blue, the customer's own network, by default; grey for outside ranges; red for the attacker's), and **a system in a subnet takes the subnet's band**, with one exception: a survivor a blue system was merged into stays blue (Merge, below), in any subnet. Its subnet is the most specific workspace subnet containing an identifier IP, or, when none does, the subnet a person put it in. Putting a system in a subnet by hand, or taking it out, re-bands it at once by this rule, as a subnet change would: a subnet that holds one of its addresses wins over the one picked, and the next re-band keeps the result. A system in no subnet is blue when it is an inventory system (sources `staff`, `cmdb`, `map_agent`, `cop`); else blue for private ranges (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 100.64/10, fc00::/7, fe80::/10, ::1), grey for other IPs; else blue for machine names (a system with no identifiers is named by its label); else grey. A survivor's band counts its aliases' identifiers. Documentation ranges (192.0.2.0/24 and so on) are grey. A band set by a person is locked and audited: the system still joins the subnet that holds its address, but keeps its band (it is drawn in its own band's column, in a tile of its subnet); unlocking lets the subnets and addresses re-band it. Subnet changes and imports re-band every unlocked system.
- **Conflict**: adding an identifier that names another system returns 409 with `offer: merge` and the other system.
- **Merge** is an alias pointer (`merged_into_id`); references are never rewritten. The survivor takes the merged system's role if it had none, and becomes blue if the merged one was blue (unless locked); it stays blue when re-banded, even in a red or grey subnet (4.5's one exception). Undo with unmerge on the merged system; both are re-banded. Merging across workspaces is refused (422 "Systems must be in the same workspace"; a system the caller cannot read is 404).
- **Split** moves chosen identifiers to a new system (source `manual`, same kind and subnet). At least one identifier (422 "Pick at least one identifier to move"), all from this system (422 "Pick identifiers of this system").
- **Runs on**: a system can run on another (VM on a host). Cycles are refused (422 "That would make a system run on itself"). A `host` becomes `vm` when given a host.
- **Merge suggestions** (never applied automatically): a `resolves_to` relation between identifiers of two systems; a short name and its FQDN on two systems; a domain and an IP named on one log line as HTTP host and destination (scans the latest 2,000 cards). An asset-list row (a CSV, or a reviewed proposal) whose host name and address name two systems records the name as resolving to the address ("Named on one row of an asset list"), which suggests the merge.
- **Kinds**: `host`, `vm`, `container`, `network_device`, `service`, `unknown`. **Device types**: a fixed list (workstation … adversary, unknown) or empty (the map infers it). Free text such as "Cisco ASA firewall" maps to a device type on CSV import.
- **Map node state** from events, in time order: touched (any event), compromised (an execution, persistence, or movement landed there: its target, or, with no target, an execution's or persistence's source), contained (either end of a containment event, or propagated containment). A contained system stays contained.

<!-- src: backend/bluemeld/environment/systems.py, backend/bluemeld/environment/system_edits.py, backend/bluemeld/environment/matching.py, backend/bluemeld/environment/short_names.py, backend/bluemeld/environment/merges.py, backend/bluemeld/environment/inventory.py, backend/bluemeld/environment/mapping.py, backend/bluemeld/environment/network_map.py, backend/bluemeld/environment/routes/systems.py, backend/bluemeld/environment/models.py -->

### 4.6 Adjacency, overlap cards, cross-team overlaps

- **Adjacent boards**: other boards in the same workspace (draft, open, or closed) that share a system (after merges) or a confirmed observable. Score: 3 per shared system, 2 per shared IOC (`yes` or `candidate`), 1 per other shared observable. Identifiers of a shared system are not counted twice. Listed best first (highest score, then lowest board number), at most 50.
- **Noise**: an observable marked `common`, or confirmed on 4 or more boards that are also more than a quarter of the workspace's open boards, never counts. Open boards are the draft and open ones, never closed ones; with none open, 4 boards are noise. Noise doesn't count through the system it identifies either. Adjacency, overlap cards and the link chart count them alike.
- **Peek** shows only the overlap: the other board's events on shared systems (max 50), cards mentioning shared values (max 30, 600 chars each), and its TTP reports on shared systems (none when only observables are shared).
- **Overlap cards**: when a new event names systems, or an observable is confirmed through the tag menu or a chart suggestion, the board gets one system card per newly overlapping board: "This board overlaps #n <title> (shared: …)." (the shared list cut at 200 characters); a value that names a system counts once, as that system. Not for boards already linked, already announced, or merged, nor on closed or merged boards. Observables confirmed through events, TTP reports, or intake do not trigger it.
- **Cross-team overlaps** (Intel only, `GET /intel/overlaps`): an ip, host, or domain value, or a `yes`/`candidate` IOC, not common, confirmed on non-merged boards in at least two workspaces. Most workspaces first, then IOCs. Max 200. Teams never see the other team.

<!-- src: backend/bluemeld/boards/adjacency.py, backend/bluemeld/boards/overlaps.py, backend/bluemeld/boards/cards.py, backend/bluemeld/boards/peek.py -->

### 4.7 Deconfliction at creation

`POST /workspaces/{ws}/investigations/deconflict` returns up to 5 boards (draft, open, or closed) in the workspace:

1. Exact overlap on non-common observables extracted from the title, summary, and text.
2. Trigram similarity of 0.35 or more, using the better of title-to-title and full text (title plus summary). PostgreSQL uses `pg_trgm`; elsewhere a Python port gives the same scores. Words are runs of letters and digits in any script (not `_`, `²` or `½`), lowercased a character at a time. A board scoring exactly 0.35 matches on both databases.

Ranked by shared observables, then similarity. Each result gives a reason: `observables`, `text`, or `observables+text`.

<!-- src: backend/bluemeld/boards/deconfliction.py, backend/bluemeld/boards/routes/workspaces.py -->

### 4.8 Link chart

- Boards on the chart are the workspace's `open` and `closed` boards.
- Observables are left out when they are noise or identify a blue system.
- An observable is drawn when two or more boards share it, when it is part of a suggested link, when a question is about it, or when a relation joins it to another value and the two are on two or more boards between them (a domain on one board that resolves to an address on another: both are drawn, with the relation between them, and the two boards fall into one group). A relation between two values of one board alone is not drawn. IOCs only one board has are listed on that board instead.
- Each edge says how the board saw the observable (from its events: "connection destination", "account used", and so on, else the mark).
- Suggested link: a board's card mentions an observable another board tagged, and the board did not tag it. A check's mention doesn't count: it found nothing for that value (4.24). Accept tags it (with overlap cards); dismiss is remembered per board and observable.
- Connected groups (two or more boards) join through shown observables, relations, and `related` or `same_campaign` links. A group is attached to the campaign sharing the most boards (oldest wins a tie).
- `?at=` rebuilds the chart as it stood then (boards opened, observables tagged, links, campaigns, and questions by then; no suggestions).
- The team's members read and change the chart. Intel reads every workspace's chart (now or `?at=`), and names and edits its campaigns (2.15); positions and suggestions stay the team's (403 or 404 for Intel).

<!-- src: backend/bluemeld/linkchart/service.py, backend/bluemeld/linkchart/connections.py, backend/bluemeld/linkchart/groups.py, backend/bluemeld/linkchart/scope.py, backend/bluemeld/linkchart/router.py -->

### 4.9 Evidence hashing, storage, download, tombstoning

- On arrival: SHA-256 and size recorded; written once under `<org>/<workspace>/<board>/<obj id>`. Local storage refuses to overwrite, makes the file read-only and, when `object_lock_days` > 0, refuses to delete it for that many days after writing. S3 sends a SHA-256 checksum and, when `object_lock_days` > 0, COMPLIANCE object lock for that many days. Deleting an object on S3 (tombstoning, the retention sweep) removes every stored version of it, since a bucket with object lock keeps versions; the versions the lock still holds stay, and the delete counts as refused by the lock.
- The bytes are written before the evidence's row is committed. When the request (or a worker's job) ends without committing, because it was refused or failed, even at the commit, the bytes are deleted again; object lock may keep them, and nothing serves them.
- Text is kept for search, extraction, and the coach when the file is text (`text/*`), mail (`message/rfc822`), or ends in `.log`, `.txt`, `.csv`, `.json`, `.eml` (UTF-8 only, first 500,000 chars). A file name is kept to 300 characters, a caption to 2,000.
- Evidence type is guessed and editable: `log`, `screenshot`, `pcap`, `edr`, `email`, `siem_query`, `file`, `note` (query cards are always `siem_query`; images are `screenshot`). Coach and system cards are never evidence (409 "Coach and system cards are never evidence"), nor is a check (4.24).
- Download (`GET /evidence/{id}/download`): bytes are re-hashed. A mismatch returns 500 "Stored evidence failed its integrity check; the event has been audited" and writes `evidence.hash_mismatch`. Tombstoned evidence returns 410 "This evidence was tombstoned; only its hash and audit trail remain"; a missing object returns 410 "The evidence file is missing from storage; ask an administrator to restore it". Every download is audited (`evidence.downloaded`). Inline display (`?inline=true`) only for PNG, JPEG, GIF, WebP, and plain text; everything else is an attachment. Headers include `X-Content-SHA256`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox` and `Cache-Control: private, max-age=300`. `Content-Disposition` names the file twice, as every download does: `filename="…"`, an ASCII fallback in which any other character (quotes, backslashes, `%`, `;`, every non-ASCII letter) is `_`, and `filename*=UTF-8''…`, the exact name percent-encoded (RFC 6266, RFC 5987). Control characters are `_` in both; a name with nothing else is `download`.
- Tombstoning: see 2.3. Hash and audit trail remain.

<!-- src: backend/bluemeld/storage.py, backend/bluemeld/boards/evidence.py, backend/bluemeld/boards/routes/evidence.py (download_evidence), backend/bluemeld/core/downloads.py (content_disposition) -->

### 4.10 Card locks and conflict handling

- Locks are per card, never per page. A lock lasts 30 seconds from the last lock call or edit. Only a card's author edits its text (2.2), but the team may take the lock: while someone else holds a live lock, the author's edit and anyone else's lock return 409 "<name> is editing this card". After it expires, the next to take it wins; there is no version check.
- Two people taking the lock, or the author's edit and someone else's lock, at the same instant: the card is held while the first takes the lock, so the second gets 409 "<name> is editing this card" naming the first, and the first's text is kept.
- Pins and tags do not need the lock.
- A lock taken afresh (the caller held no live lock on the card) begins an editing session, and the session's first change of the text keeps the text from before it in the card's edit history (2.2). Renewing the lock continues the session. The lock a card's creation gives its team author begins none, and the composer keeps it while it writes the card (`writing`); the card editor's lock call on it begins one.
- Unlocking (`DELETE /cards/{id}/lock`) is open to whoever may lock the card (the team, or the card's author), and releases only the caller's own lock. Someone else's lock stays, and the board's viewers are told nothing.
- Presence (`POST /investigations/{id}/presence`) is kept in memory with a 25-second time-to-live and announced over SSE.

<!-- src: backend/bluemeld/boards/card_locks.py, backend/bluemeld/boards/cards.py, backend/bluemeld/boards/presence.py, backend/bluemeld/boards/routes/cards.py, backend/bluemeld/boards/routes/members.py -->

### 4.11 Events

- Fields: `occurred_at` (ISO; naive times are UTC; empty means unknown and sets precision `unknown`; anything else is 422 '"<value>" is not a time BlueMeld can read; write it in ISO 8601, such as 2026-09-20T10:00:00Z'), `precision` (`second`, `minute`, `hour`, `day`, `unknown`; a time given with no precision, or with `unknown`, keeps a known precision or becomes `second`; anything else: 422 "The precision must be one of …"), `kind` (`delivery`, `connection`, `execution`, `auth`, `persistence`, `movement`, `discovery`, `exfil`, `containment`, `other`; anything else: 422 "The event kind must be one of …"), `source` and `target` (a system id, or `{type, value}` of type ip, host, domain, or url; a MAC address is not an event endpoint: 422 "Source and target must be a system, or an ip, host, domain, or url"; pick the system it identifies; a system of another workspace: 422 "That system is not in this workspace"), `principal` (an observable), observables, analyst and management descriptions (max 5,000 each, truncated), evidence from the same board (422 "Evidence <id> is not on this board"), `confidence` (`low`, `medium`, `high`; anything else: 422 "The confidence must be one of low, medium, high").
- Endpoints given as values resolve or discover a system and are confirmed on the board. Observables given as values are confirmed on the board.
- Creating an event from a card promotes the card's text to evidence and attaches it.
- Events carry no technique. TTP reports cite events.
- `created_via`: `manual`, `card`, `containment`, `intake`, `seed`.

<!-- src: backend/bluemeld/boards/events.py, backend/bluemeld/boards/models.py -->

### 4.12 Merging boards (consolidation)

Moves from the duplicate to the survivor: cards (with their edit history), evidence, events, mentions, hypotheses, remediations, action requests, Ask-Gold requests, board members, observable links (evidence lists are combined when both had the observable), questions anchored to it, the overlap suggestions it dismissed, and every TTP report (withdrawn ones too, so none can be reopened on the merged board; "moved" counts those not withdrawn). Chart positions of the duplicate are dropped. A duplicate on legal hold puts the survivor on hold too, as placed by the duplicate's holder (audit `investigation.legal_hold` with `merged`). A `duplicate_of` link is added. The survivor gets a system card naming the duplicate, its summary, how many TTP reports moved, and likely duplicate TTP drafts (same technique, overlapping systems, one from each board) to withdraw. Audit `investigation.merged`. Refused: the same board or boards of two workspaces (422 "Boards must be different and in the same workspace"), a duplicate already merged (409 "This board is already merged"), and a survivor that was merged into the duplicate (422 "The board to keep was merged into this one, so this one cannot go into it"). A merge cannot be undone by deleting the link (409 "Merges cannot be undone by deleting the link").

<!-- src: backend/bluemeld/boards/merge.py, backend/bluemeld/boards/links.py, backend/bluemeld/boards/routes/links.py -->

### 4.13 PII redaction

When on (the organization's `pii_redaction` setting, off by default), text sent to a model is scanned for email addresses, phone numbers (North American shape), SSNs, and runs of 13 to 16 digits, spaces or dashes allowed between them (card numbers). Each value becomes a token such as `<EMAIL_1>`. The mapping stays on the server and the model's answer is restored before it is posted. It applies to the coach, the rewrite, and campaign drafts. It does not apply to diagram images sent to the map agent: under the `cloud` model policy, the Environment page warns before a diagram goes to the map agent (Part 8: **Build map from this**, and **Import organization map** with a diagram), and the person sends it or cancels.

<!-- src: backend/bluemeld/agents/redaction.py, backend/bluemeld/agents/coach.py, backend/bluemeld/linkchart/campaigns.py -->

### 4.14 TTP templates, autofill, gaps, waivers

**Resolution.** Templates live per organization, seeded from `seed/ttp_templates.json` (a base template plus 33 techniques). Each seed template is given to an organization once: one Intel deletes stays deleted after a restart, and one added to the file later reaches existing organizations at their next start (an edit to one they already have does not). A technique resolves base → parent technique → sub-technique. Each level merges onto the inherited field by `key`: a `null` attribute drops it, `remove: true` drops the field. Fields from the most specific level come first. Defaults: label from the key (underscores as spaces, the first character capitalized, the rest as typed: `dst_IP` is "Dst IP"), requirement `recommended`, a system field's role is its key if that is a role, else `affected`. Only system fields carry a role: a level that leaves a field anything else drops its role. The template editor's preview merges the level being edited onto the parent's resolved form and gives the same result.

**Field kinds**: `observable` (types, subtypes, multiple, IOC hint, context words), `system` (role `source`, `target`, `affected`), `evidence` (min, evidence types), `event` (min), `support` (events or non-tombstoned evidence, min), `text`, `enum` (options), `number`. Fields sharing a `required_group` are one-of. The base template needs a `support` field. Intel edits templates (`PUT /intel/ttp-templates/{attack_id|base}`; anyone else 403 "The Intel cell maintains the templates"; a technique the catalog doesn't have, 422 "<id> is not an ATT&CK technique BlueMeld knows") and deletes a technique's level (`DELETE /intel/ttp-templates/{attack_id}`); the base cannot be deleted (409 "The base template cannot be deleted"). The fields must be a list (422 "The template's fields must be a list"), each with a key (422 "Every field needs a key"; cut to 60 characters) of its own (422 "Two fields share the key <key>; give each its own key"). Each attribute of an edited field must be of its JSON type, or the save is refused with 422 ("Field <key>: <attribute> must be …"): `label`, `help`, `unit`, `required_group`, `kind`, `requirement` and `role` are text; `multiple` and `ioc` are true or false; `min` is a whole number, 0 or more; `types`, `subtypes`, `options` and `context` are lists of text. A null still drops an attribute at that level. An observable field's `types` are built-in types or the organization's own custom types (4.4; 422 "Field <key>: <type> is not an observable type in this organization"); an evidence field's are evidence types (422 "Field <key>: <type> is not an evidence type"). A field's `kind` must be one of the eight (422 "Field <key>: the kind must be one of …"), its `requirement` `required` or `recommended` (422 "Field <key>: the requirement must be required or recommended"), a system field's `role` `source`, `target` or `affected` (422 "Field <key>: the role must be source, target or affected"), and an enum needs options (422 "Field <key>: an enum needs options"). The base template needs a `support` field (422 "The base template needs a support field"). Audit `ttp_template.updated`, `ttp_template.deleted`.

**Core checks** on every report (blocking): a technique; a tactic when the technique has several; a threat actor; first seen; behavior of at least 10 characters; a confidence.

**Autofill on create**, from the selected events and cards:

- Time range and precision from the events. Source and target systems (canonical) from the events.
- Evidence from the events and the cards.
- Each observable mentioned on the selected cards, the cards behind the events, and the events' evidence cards, then the events' own observables, goes into the one template field that accepts its type, or the one whose context word leads the line (`From:` → sender, `To:` → recipients). An internal IP never fills an IOC-hinted field. Otherwise it is general support and offered as a candidate chip.
- Behavior from the event descriptions (max 2,000 chars) if empty. Title "<technique> on <target>" (the technique's name alone with no target) if empty. Tactic set when the technique has only one.
- The selected events and cards must be on the board (422 "Event <id> is not on this board", "Card <id> is not on this board").

**Edits**: a tactic must belong to the technique (422 "<id> is not in tactic <tactic>"). Changing the technique resets an invalid tactic. Creating a report checks the same: a tactic the technique is not in, or a confidence other than `low`, `medium` or `high`, is 422, and its behavior is cut to 20,000 characters. Template values accept only text, enum, and number fields (422 "<key> is not a text, choice, or number field of this template"; enum must be an option, 422 "<label> is one of <options>"; number must be a finite number, so `nan` and `inf` are 422 "<label> must be a number"; empty removes; text max 2,000, truncated). Filing an observable under a field checks its type; a single-value field is replaced.

**Completeness** = required items met over required items (5 core + solo required fields + required groups), plus recommended met. A group is a required item when any member is required, and is met when any member is filled, as for its gap; so a report with no blocking gap is 100% complete.

<!-- src: backend/bluemeld/ttp/templates.py (validate_fields), backend/bluemeld/ttp/routes/templates.py, backend/bluemeld/ttp/autofill.py, backend/bluemeld/ttp/service.py, backend/bluemeld/ttp/form.py, backend/bluemeld/seed/ttp_templates.json -->

### 4.15 Version snapshot, refs, and keyframes

- **Snapshot** (what Management reads and exports render): key, technique, tactic, title, behavior, management text, times, precision, confidence, threat actor, attribution and rationale, Intel assessment, template values, systems, observables (with field labels and IOC state), evidence metadata (no text), events, investigations, field fill states, waived gaps with reasons, workspace, origin board, counts.
- **Version refs** are Management's access grants, written once: the investigations in the snapshot (origin plus boards owning cited events and evidence), evidence (linked and cited by events), systems, observables, and events.
- Management sees the snapshot with evidence filtered to management-visible, non-tombstoned items and no raw text.
- **Keyframes** are compiled at version creation against the workspace's map at that moment, carrying only the systems the version's items touch (their sources, targets and affected systems, by canonical system), the subnets those systems are in, and the static edges between them; nothing else of the team's map reaches {management}, its size included: the replay's map is the part of the team's map around those systems, their bounding box with a margin of a cell (80 units), never smaller than 1600×1000 (centred on them where that is larger) and never past the team's map, so the systems keep the team's arrangement; positions are fractions of that part, and its band columns are the team's clipped to it (a band with no width in it is left out). The team's own replays (its workspace replay) keep the whole map. A guest whose host is not carried has no host in the replay. The Intel lead's replay preview is compiled the same way, and so is each per-enclave actor replay (3.1), live or frozen into a brief version (2.12): it carries only the systems the included versions touch in that team's map, with their subnets and the edges between them, in the part of that map around them. Versions and brief versions made before this carry the map they were compiled with and play as before. Step cards use the event's management description, falling back to the analyst description. Evidence thumbnails only for management-visible items. Node states accumulate: touched, compromised (a compromising tactic landing on a blue system, or an execution or persistence landing on any system, or a movement's target), contained.

<!-- src: backend/bluemeld/ttp/assemble.py, backend/bluemeld/reports/pipeline/versions.py, backend/bluemeld/reports/portal.py, backend/bluemeld/reports/keyframes.py (version_keyframes), backend/bluemeld/environment/map_world.py (cropped), backend/bluemeld/ttp/replay.py, backend/bluemeld/reports/keyframe_steps.py -->

### 4.16 Re-attribution

`POST /intel/ttp-reports/reattribute`, Intel only (403 "The Intel cell re-attributes reports"). 1 to 200 distinct reports (422 "Pick between 1 and 200 reports"). Rationale required (422 "Say why these reports belong to that actor"; cut to 4,000). Confidence one of `unknown`, `suspected`, `likely`, `confirmed` (`suspected` when not given; 422 "The attribution confidence must be one of …" otherwise). The target actor (followed through merges) must be curated or the default (409 "<name> is a team proposal: curate it before moving reports to it"). Each report gets its own outcome:

| Report status | Outcome |
|---|---|
| `withdrawn` | Skipped ("Withdrawn reports keep their attribution") |
| Already this actor | Unchanged ("Already attributed to <name>") |
| `draft`, `returned`, `submitted`, `intel_review`, `external_review` | Updated in place, `attribution_by_role = intel` |
| `with_management`, `accepted`, caller is not the Intel lead | Skipped ("Management has this report: only the Intel lead re-attributes it") |
| `with_management`, Intel lead | New version (no check) with change note "Re-attributed from A to B: <rationale>" and `reattributed_from`; it replaces the pending one and Management decides on it |
| `accepted`, Intel lead | New version enters the Management stage; with no Management stage it is accepted at once |

Every changed report gets a card on its origin board ("<Intel label> re-attributed <key> from A to B.", then the rationale, then for a new version "vN replaces the version waiting for {Management}." or "vN goes to <stage> for a decision."; A is "no actor" when there was none; no card when the origin board is closed or merged), outbox `ttp_report.reattributed`, and audit. Actor views count a report under the actor of its latest version only. Published briefs never change; they list reports that moved.

<!-- src: backend/bluemeld/reports/pipeline/reattribution.py, backend/bluemeld/reports/routes/intel_review.py, backend/bluemeld/ttp/briefs.py -->

### 4.17 Exports

`GET /versions/{id}/export?format=…` (`pdf` when not given; another format is 422 "The export format must be one of pdf, docx, stix, misp, json, html, storyboard"). Every export renders only the version's frozen snapshot or keyframes and carries the TLP. File names: `<title>-v<n>-TLP-<tlp>.<ext>`: the title's letters and digits (in any script), `-` and `_`, anything else as `-`, at most 60 characters (`report` when none are left), and `+` in the TLP as `-` (`TLP-AMBER-STRICT`); the extensions are `pdf`, `docx`, `stix.json`, `misp.json`, `json`, `replay.html` and `storyboard.pdf`. The name is sent in the two forms evidence downloads use (4.9), so a title in any script keeps its letters in `filename*`. Audit `version.exported`, with the format and TLP.

| Format | Contents |
|---|---|
| `pdf` | A4. Header "TLP:X" in the TLP colour; footer "<org> - <title> vN - TLP:X - page n". Title, version, state, created and accepted times, change note. Sections: management text; technique (id, name, tactic, first and last seen, confidence); threat actor (attribution and rationale); behavior; reported fields; systems (role, label, band); observables (with `[IOC]` for `yes` and field label); events (time, kind, source → target, management or analyst text); the {intel_cell} assessment; investigations; evidence released to {management}, as the version page lists it (only the snapshot's items marked management-visible and not tombstoned: file name, caption, SHA-256; "-" when there are none); waived items. Latin-1 only: other characters are replaced. |
| `docx` | The same sections; TLP in the page header (black for CLEAR), footer as above. |
| `stix` | STIX 2.1 bundle with deterministic UUIDv5 ids and the OASIS TLP 2.0 marking on every domain and relationship object (not on the identity or the SCOs): identity (the org), attack-pattern (technique, ATT&CK reference, tactic as kill-chain phase), intrusion-set (actor, unless the default; confidence confirmed 90, likely 70, suspected 40, else 15) with `uses`; infrastructure for red or grey source and target systems; indicators and SCOs for `yes` IOCs with a STIX mapping, `indicates` relationships; observed-data; sightings; a report object referencing everything. Custom types are skipped. |
| `misp` | MISP event JSON: tags `tlp:x`, ATT&CK galaxy, threat-actor galaxy (not the default), kill-chain tactic. Attributes for `yes` IOCs with a MISP type, except host, user, and process. `to_ids` false for `other` (custom types). Event unpublished, distribution 0, analysis 2 when accepted. |
| `json` | The full version record with snapshot, keyframes, and `tlp_marking`. |
| `html` | A self-contained replay page (player script and keyframes inline, strict CSP, no network). The keyframes are JSON in a `<script type="application/json">` block with every `<`, `>` and `&` written as a JSON `\u` escape, so no text in them can close the block or change how the page is parsed. AMBER+STRICT and RED need `allow_restricted_html_export` (403 "TLP:<tlp> versions export as standalone HTML only when an admin enables it"). 503 "The standalone replay player is not built; run the frontend build" if the player was not built. |
| `storyboard` | PDF, one landscape page per replay step: band columns (where the replay's world has them, each titled "RED SPACE", or "RED" alone when its column is too narrow for that, and untitled when too narrow for either), node states, edges, and the step card (title, management text, technique gloss, actor). |

Management may not export `stix`, `misp`, or `json` (403 "Indicator exports are for the Intel cell"), unless the person is also in the Intel cell or on the version's team: rights are the union of a person's roles (1.1).

**The organization's data as open files** (`incident/org_data.py`): what the organization export and the customer handover share.
- **`tables/<table>.json`:** every row of the organization, one file per table it can have rows in (an empty table as `[]`), each row an object of column and value, ordered by primary key; times as the API writes them. A row is the organization's when its own `org_id`, or a parent's id it holds (`workspace_id`, `investigation_id`, `ttp_report_id`, `version_id`, `user_id`, …), is the organization's, so a table with no foreign key to the organization (`audit_log`, `agent_messages`, `outbox`, `cop_edges`, `cop_releases`, organization-level `env_uploads`, …) is reached too (`incident/org_rows.py`; a test holds every table to a tie, or to the list of tables no organization's rows are in: `techniques`, `tactics` and `oidc_states`; `jobs` names its organization since 2.20, and a copy still leaves it out, below).
- **Left out:** credentials: `users.password_hash`, `api_clients.secret_hash`, `webhooks.secret` and `webhooks.url` (a Slack or Teams URL is a credential), and `webhook_deliveries.last_error` (an error may quote where a delivery was sent); and the tables `auth_sessions` (sessions and service accounts' tokens), `oidc_states`, `jobs` (an organization's jobs are the server's work in progress, not the incident's record, and a restored copy must not run them again) and `user_pictures` (photos of whoever worked the incident are theirs, not part of its record, 4.26) (`incident/credentials.py`; a test fails on any column named like a secret that the list doesn't name). The ATT&CK catalog, which every organization shares, is not copied either.
- **`files/`:** every stored file, under a readable name: evidence as `files/<team slug>/board-<n>/<evidence id>-<original name>`, a team's environment upload (an asset list or a network diagram) as `files/<team slug>/uploads/<upload id>-<original name>`, and the organization's own (a COP build's) under `files/_organization/uploads/` (team slugs are lower-case letters, digits and hyphens, so no team's folder takes that name). Each name part keeps letters and digits (in any script), `.`, `_` and `-`, anything else (a slash or a NUL included) as `_`; it has no dot at either end, is at most 150 bytes of UTF-8 (cut between characters, so a name in any script stays under the 255 bytes file systems allow), and a Windows device name (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`, with or without an extension) is led by `_`; `file` when nothing is left. So no name leaves its folder or trips a file system when the customer unzips it. Every file is read back against the SHA-256 taken when it arrived: one that matches goes in; a changed one goes in as it is now and is marked `hash mismatch`; a missing one is listed.
- **`manifest.json`:** the organization (`id`, `name`, `slug`), `built_at`, `bluemeld_version`, `files_included`, `tables` (each table's row count), `files` (each file in the copy: `path`, `kind` (`evidence` or `upload`), `id`, `original_name`, `sha256` as taken on arrival, `size`, `status` `verified` or `hash mismatch`, and `found_sha256` for a mismatch), `not_included` (each file not in it, with `status` `missing`, `unreadable` (the store failed to return it; building the copy again may read it) or `tombstoned`), and `left_out` (the tables and the credential columns).
- **`README.txt`:** the incident, when it was built, whether the incident was archived then (`Archived:` when and by whom, or `no: the incident was live, …`: a copy is final only from an archived incident, 2.20), the BlueMeld version, what each part is (a copy without files doesn't describe `files/`), and what is left out, so the customer can read everything without BlueMeld. **`SHA256SUMS`:** the SHA-256 of every other file, as `sha256sum -c SHA256SUMS` reads it.

**Organization export** (`GET /organizations/{id}/export`, admin): the organization's data as above, as a ZIP; without `files/` when `include_evidence=false` (`files_included` false). It downloads as `bluemeld-export-<org id>.zip`. Audit `organization.exported`, with `include_evidence`, `files`, `files_missing`, `files_unreadable` and `files_hash_mismatch`. The zip is written to a temporary file, streamed, and then deleted, so the server holds one table or file in memory at a time.

**Customer handover** (`bluemeld handover --org <slug> > handover.zip`, on the server only: no route serves it, because it copies everything): the organization's data as above, files included, and `close-out/`, the close-out package's files (below), so one delivery holds everything; its `README.txt` says so. The close-out package is built first, so a server without the replay player refuses the handover (exit status 1); the handover is built in a temporary file and copied to standard output only once it is whole, so a failure leaves nothing there. The close-out package's README names "the bluemeld handover command, on the server" as its builder. The archive's SHA-256 and size are taken as it is written and printed on standard error, with what it holds, and whether the incident was archived ("The incident was archived <time>: the handover is final.", or, while it is live, "The incident is not archived, so its data may still change: archive it (bluemeld archive --org <slug>) and build the handover again, so it is final."); a missing, unreadable or changed file adds "Check manifest.json: <n> files are missing, unreadable or fail their hash". Audit `organization.handed_over` as a system action, with `tables`, `rows`, `files`, `files_missing`, `files_unreadable`, `files_hash_mismatch`, `closeout_versions`, `sha256`, `bytes` and `archived_at`; the close-out package inside is audited `organization.closed_out` as usual, and the copy's audit log holds that entry. It is written as it is read, one table or file in memory at a time: each table's rows go into its file a batch at a time. Like the close-out package, it is built from an archived incident as from a live one: the command commits its own audit entries (2.20).

**A restorable database, on request** (`scripts/handover_dump.sh`, run in the database container): a PostgreSQL dump (`pg_dump -Fc`) of a copy of the database with the credentials removed. `bluemeld scrub-sql` prints the statements, from the same list the copies leave out: it empties `auth_sessions`, `oidc_states`, `jobs` and `user_pictures`; nulls `users.password_hash`; empties `api_clients.secret_hash`, `webhooks.secret`, `webhooks.url` and nulls `webhook_deliveries.last_error`; and turns the service accounts and webhooks off. It also turns `organizations.local_accounts` on: a restored copy can't sign anyone in through the firm's identity provider, so its people sign in with passwords set as below. The script reads them on standard input (without a byte-order mark Windows PowerShell may put before them) and refuses standard input that isn't the scrub SQL ("standard input is not the scrub SQL; pipe in the output of: bluemeld scrub-sql") and a server that doesn't hold exactly one organization ("the server holds <n> organizations; the dump copies the whole server, so it is made only when it holds one"). It copies the database into a scratch database, applies the statements there, dumps the copy to standard output, and drops the scratch database, also when a step fails or the script is interrupted (INT, TERM, HUP); the live database is only read. The scratch database is named `<database>_handover_<pid>` (`bluemeld_handover_<pid>` on the bundled stack), so one a SIGKILL left behind is found by that pattern. The stored files go with it in the layout BlueMeld reads them from: the backup's `objects` tar (README, Backups), or, with S3, the objects under the organization's id. After the customer restores both, nobody has a password: `bluemeld reset-password --org <slug> --email <email> [--password -] [--activate]` reads a new one from standard input (`-`, the default; typed unseen at a terminal), or takes it as given, checks it against the policy (6.4), and signs the person out everywhere (audited `admin.user.updated` as a system action, with `fields: ["password"]`, or `["active", "password"]` when it reactivated them). It is refused, with exit status 1 and nothing changed, when a password couldn't sign the person in: the organization's local accounts are off ("local accounts are off in <slug>, so a password would sign nobody in; turn them on in Admin, Organization, first (a restored handover database has them on)."), or the person is deactivated and `--activate` isn't given ("<email> is deactivated in <slug>; add --activate to reactivate them."); and for an unknown email, nothing on standard input, or a password the policy refuses.

**Close-out package** (`GET /organizations/{id}/close-out`, admin; or `bluemeld close-out --org <slug>` on the server, which writes it to standard output): the incident's final record for the customer, as a ZIP.
- `README.txt`: the organization, who built the package (the admin's name and email, or "the bluemeld close-out command, on the server") and when, the BlueMeld version, whether the incident was archived when it was built ("Archived: <time>, by <name>", "the command line" for an archive the command made; or "no: the incident was live, so its data may have changed since; archive it and build the package again", 2.20), the package's marking and how to handle it, and what each file is.
- `reports/`: every version in state `accepted` (pending, returned, recalled and superseded versions are left out), as `<KEY>-v<n>-TLP-<tlp>.pdf` (the `pdf` export) and `<KEY>-v<n>-TLP-<tlp>.replay.html` (the `html` export), `+` in the TLP as `-`.
  - AMBER+STRICT and RED versions come as PDF only unless `allow_restricted_html_export` is on, and the README lists them under "Reports as PDF only".
  - `max_tlp` (`--max-tlp`) leaves out versions marked above it (another value is 422 "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED"). The README says how many were left out, and that only the `reports/` folder may be shared more widely: the other files cover the whole incident, whatever its markings.
- `timeline.csv`: every event on every board of every team, in the order every timeline uses (timed events by time, then the untimed ones by creation). Columns: `time`, `precision`, `team`, `board` (`#<n>`), `board_title`, `kind`, `source_system` and `target_system` (labels; a merged system as its survivor), `principal` (its value), `description_analyst`, `description_management`, `confidence`, `made_via` (how the event was made), `recorded_by`, `action_request_id`.
- `evidence-index.csv`: every evidence item, oldest first: `evidence_id`, `team`, `board`, `board_title`, `original_name`, `caption`, `type`, `kind`, `size_bytes`, `sha256`, `added_by`, `added_at`, `management_visible` (`yes` or `no`), `tombstoned_at`, `tombstoned_by`, `tombstone_reason`, and `file`, what reading its stored file back found: `verified`; `missing` (no file is stored under its key, or it has none); `unreadable` (the store refused or failed to answer, as with S3 throttling or a permission error: building the package again may read it); `hash mismatch` (audited `evidence.hash_mismatch` with `found_by: close-out`, and committed at once, as a download's is, so the finding outlives a package that then fails); or `tombstoned` (not read). The files themselves are not in the package.
- `action-log.csv`: every action request, oldest first: `request_id`, its team and board, `action`, `target`, `urgency`, `status`, `executor_group`, who raised, endorsed, decided and executed it and when, the Intel note, the decision note, the approved scope, the authority (`authority_kind`, `authority_by`, `authority_via` in words, `authority_reference`, `authority_at`) and the `outcome`. `action-log.json` holds each request's board, action, target, status, authority and whole history as stored.
- `audit-log.csv`: the organization's whole audit log, oldest first: `entry_id`, `time`, `actor` (a person's or service account's name, else the actor kind), `actor_kind`, `actor_id`, `action`, `target_type`, `target_id` and `detail` (JSON).
- `SHA256SUMS`: the SHA-256 of every other file, as `sha256sum -c SHA256SUMS` reads it.

**The package's marking** is the most restricted marking of any of the organization's versions, whatever their state (`TLP_ORDER`), since the timeline, evidence index and logs hold the material behind every version, whatever `max_tlp` leaves out of `reports/`; none when no version exists. The README states it ("Marking: TLP:RED") with "Handle the whole package as TLP:RED, the most restricted marking of any version of this incident: the timeline, evidence index and logs hold material from every version.", the command's summary repeats that sentence, and `GET /admin/organization` gives it as `close_out_marking` for the Admin Export page.

The CSV files are UTF-8 with a byte-order mark (so spreadsheet programs read accents right), each row ends in a line feed, and a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return starts with `'`, so a spreadsheet shows it rather than running it. When a version needs its replay and the player is not built, the whole package is refused before anything is written: 503 "The standalone replay player is not built; run the frontend build" (the command: exit status 1). It downloads as `bluemeld-close-out-<org id>.zip`. Audit `organization.closed_out`, with `max_tlp` (null when not given), `archived_at` (null while live), the counts (`versions`, `pdf_only`, `above_max_tlp`, `events`, `evidence`, `evidence_missing`, `evidence_unreadable`, `evidence_hash_mismatch`, `action_requests`, `audit_entries`) and the `marking`; the command's entry is a system action. The package is written to a temporary file (for the command too, which copies it to standard output only once it is whole, so a failure leaves nothing there), each file streamed into the zip as it is built: the server holds one report, one evidence file, or a thousand rows of a record file at a time. Each record file names a row's team and board through its own query, so a board made while the package is built is named like any other.

<!-- src: backend/bluemeld/reports/exports/, backend/bluemeld/integrations/routes/exports.py, backend/bluemeld/incident/org_data.py, backend/bluemeld/incident/org_files.py, backend/bluemeld/incident/org_rows.py, backend/bluemeld/incident/credentials.py, backend/bluemeld/incident/handover.py, backend/bluemeld/incident/package.py, backend/bluemeld/incident/closeout.py, backend/bluemeld/incident/closeout_files.py, backend/bluemeld/incident/commands.py, scripts/handover_dump.sh -->

### 4.18 Webhooks

**Configuration** (admin, `/admin/webhooks`): name, `http(s)` URL, kind `generic`, `slack`, or `teams` (on create, anything else is `generic`), event types (empty means all), urgent only, active. A secret is generated and shown once. A new webhook needs a name, and its URL, on create and on edit, must be an `http` or `https` URL with a host that the HTTP client can read (422 "Name and an http(s) URL are required" otherwise, an unclosed IPv6 bracket such as `https://[::1/` included). The event types, on create and on edit, must be ones BlueMeld sends (422 "These are not events BlueMeld sends: <types>"); a refused edit saves nothing. The list shows each webhook's ten latest deliveries. Deleting a webhook removes its delivery history. Created, updated and deleted webhooks are audited (`admin.webhook.created`, `.updated`, `.deleted`).

**Events** (written to the outbox in the same transaction as the change):

| Event | Payload (besides `event` and `occurred_at`) | Workspace-scoped |
|---|---|---|
| `investigation.created` | `investigation` {id, number, title, workspace_id, status}, `origin` | Yes |
| `investigation.closed` | `investigation` (status `closed`), `reason` (may be empty) | Yes |
| `investigation.reopened` | `investigation` (status `open`) | Yes |
| `investigation.merged` | `investigation` (the duplicate, status `merged`), `into` (the board it was merged into, same shape), `ttp_reports_moved` | Yes |
| `ttp_report.created` | `ttp_report` {id, number, attack_id, workspace_id, investigation_id} | Yes |
| `ttp_report.submitted` | `ttp_report`*, `waived_gaps` | Yes |
| `ttp_report.stage_changed` | `ttp_report`*, `stage` {key, label, kind}, `review_id` | Yes |
| `ttp_report.returned` | `ttp_report`*, `stage` {key, label}, `questions` (count); or `after_accept: true` for a request-update | Yes |
| `ttp_report.withdrawn` | `ttp_report`*, `reason` | Yes |
| `ttp_report.reattributed` | `ttp_report`*, `from`, `to`, `attribution_confidence`, `version` | Yes |
| `version.created`, `version.accepted` | `ttp_report`*, `version` {id, number, tlp} | Yes |
| `version.returned` | `ttp_report`*, `version` {id, number} | Yes |
| `version.recalled` | `ttp_report`*, `version` {id, number}, `reason` | Yes |
| `bulletin.published` | `bulletin` {id, title, tlp, workspaces, scheduled_for}. Sent when the bulletin is released: at once, or for a scheduled one when the worker releases it at its time (`scheduled_for` is then that time, else null). Scheduling sends nothing. | No |
| `actor_brief.published` | `threat_actor` {id, name}, `brief_version` {id, number, tlp, reports} | No |
| `cop.released` | `release` {id, number, layers, workspaces, management_only} | No |
| `action_request.raised` | `investigation`, `action_request` {id, action, label, target, target ids, urgency, status, executor_group}, `resubmitted` on resubmit | Yes |
| `action_request.endorsed`, `.approved` (+ `approved_scope`, `authority` {kind, by, via, ref, at}, `by_intel_lead`), `.executed` (+ `success`) | Same shape | Yes |
| `action_request.returned` (the Intel cell asks for more evidence), `.declined` (the Intel cell), `.denied` (Management) | Same shape, + `note` (the decision's note; may be empty when declined or denied) | Yes |
| `assistance_request.opened` | `investigation`, `assistance_request` {id, platform} | Yes |

`ttp_report`* is {id, key, number, attack_id, title, workspace_id, investigation_id, status}. Urgent action requests set the outbox `urgent` flag.

**Delivery** (worker, every poll):

- Fan-out creates one delivery per active hook of the event's organization whose event list and urgent filter match.
- The new events' sentences: "{Investigation} #12 Title was closed: <reason>", "… was reopened", "… was merged into #7 Other title"; "The {Intel cell} returned an action request for more evidence: <action> on <target> (#12 Title): <note>", "The {Intel cell} declined an action request: …", "{Management} denied an action request: …" (the note only when there is one).
- Generic body: `{"id": <outbox id>, "type", "urgent", "created_at", "data": <payload>}`. Its times (`created_at`, and the payload's `occurred_at`) are ISO 8601 in UTC ending in `Z`, such as `2026-10-03T14:05:09.869441Z`. Events written before October 2026 carry an `occurred_at` ending in `+00:00`: the same instant in another valid ISO 8601 form, so a receiver should parse the time rather than compare its text. Slack and Teams body: `{"text": "<sentence>  <base_url><link>"}`. Every event has a template (`CHAT_TEMPLATES` in `integrations/chat.py`), worded with the organization's labels; urgent action requests start with "URGENT: ". The links:
  - `investigation.created`, `.closed`, `.reopened`, and `action_request.executed`, `.returned`, `.declined`, `.denied`: the board (`/app/i/{investigation id}`). `investigation.merged`: the board it was merged into.
  - `ttp_report.created`, `.returned`, `.withdrawn`: the report on its board (`/app/i/{investigation id}?ttp={id}`).
  - `ttp_report.submitted`, `.stage_changed`, `.reattributed`, `version.returned`: Intel's review (`/intel/t/{id}`).
  - `version.created`, `.accepted`, `.recalled`: Management's report version (`/management/v/{version id}`).
  - `bulletin.published`: `/intel/bulletins/{id}`. `actor_brief.published`: `/management/briefs/{brief version id}`. `cop.released`: `/intel/cop?tab=releases`.
  - `action_request.raised`: `/intel/actions`; `.endorsed`: `/management/actions`; `.approved`: `/gold/tasks`. `assistance_request.opened`: `/gold/assistance/{id}`.
  - A test event (`test: true`) reads "BlueMeld test message (<event>): this webhook works." with a link to `/admin/integrations`.
  - People's words in the sentence (titles, names, reasons, labels) are text, never markup. Slack gets its own escapes (`&` `&amp;`, `<` `&lt;`, `>` `&gt;`), so a title can't ping `<!channel>`, mention anyone or disguise a link. Teams gets the same three plus a backslash before `\`, `[` and `]`, so a title can't make a markdown link or image or an HTML tag. The link after the sentence is BlueMeld's own and is not escaped.
- **Addresses.** A delivery goes only to a public address. BlueMeld resolves the URL's host itself, refuses the delivery when any address it resolves to is loopback, private (10/8, 172.16/12, 192.168/16, fc00::/7), link-local (169.254/16, including the cloud metadata service, fe80::/10), shared (100.64/10), multicast, reserved or unspecified (or an IPv6 address carrying one, mapped, 6to4 or NAT64, such as `::ffff:127.0.0.1`), and then connects to the address it checked, so a DNS answer can't change in between. A refused delivery records "<host> resolves to <address>, which is not a public address; BlueMeld delivers webhooks only to public addresses unless BLUEMELD_WEBHOOK_ALLOW_PRIVATE is set" and retries like any network error; a host that doesn't resolve records "<host> does not resolve to an address". An operator whose chat or SIEM receiver is on a private network sets `BLUEMELD_WEBHOOK_ALLOW_PRIVATE=true`. Redirects are never followed: a 3xx answer is a failed attempt.
- Headers: `X-BlueMeld-Event`, `X-BlueMeld-Delivery` (delivery id), `X-BlueMeld-Timestamp` (Unix seconds), `X-BlueMeld-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + body)>`; a test event also sends `X-BlueMeld-Test: true`.
- A 2xx response is delivered. Anything else, or a network error, retries after min(3600, 5 × 2^attempts) seconds (10 s, 20 s, 40 s, … 640 s; eight attempts never reach the one-hour cap). After 8 attempts it is `failed`. Timeout 10 s. The delivery keeps the last response status and the last error (its first 500 characters). Each worker round sends at most 100 due deliveries, oldest first, and starts no new send once it has run 5 s; the rest wait for the next round.
- **Test events.** `POST /admin/webhooks/{id}/test` queues a delivery to that webhook alone, whatever its event list and urgent filter: an event of its first event type (else `investigation.created`) about an investigation that doesn't exist ("Webhook test"), with `test: true` in its payload and, in the generic body, `"test": true` beside `type` (its `id` is null). It is never written to the outbox, so no other webhook and not the `/events` feed gets it. It is signed, retried and listed with the hook's deliveries like any other. A paused webhook can't be tested (409 "This webhook is paused; resume it to send a test event"). Audited as `admin.webhook.tested`, with the event type.

<!-- src: backend/bluemeld/integrations/models.py, backend/bluemeld/integrations/outbox.py, backend/bluemeld/integrations/webhooks.py, backend/bluemeld/integrations/chat.py, backend/bluemeld/integrations/egress.py, backend/bluemeld/admin/routes/webhooks.py, backend/bluemeld/boards/investigations.py, backend/bluemeld/boards/merge.py, backend/bluemeld/actions/decisions.py, backend/bluemeld/bulletins/service.py -->

### 4.19 The `/events` feed and live updates

**Feed** (`GET /events?since=<cursor>&limit=<n>`): admins, or service accounts with `feed:read` or `reports:read` (anyone else 403 "Only integrators and administrators can read the event feed"). Returns `{events, next}`: outbox rows of the organization with id greater than `since` (default 0), oldest first, `limit` default 200 and max 1,000. Each row: `cursor`, `type`, `urgent`, `created_at`, `payload`. `next` is the last cursor (or `since`). A workspace-limited client sees rows of its workspaces plus organization-wide rows. Rows are never deleted.

**SSE** (`GET /stream?topics=…`): topics `inv:<id>` (board readers, and Management for boards it can view live), `ws:<id>` (workspace readers), `intel` (Intel), `mgmt` (Management or Intel), `gold` (Gold role or executor groups). Unauthorized topics are dropped silently. The stream opens with an `event: hello` whose data lists the topics kept. Messages are sent only after the transaction commits and carry a type and ids, with a few small extras (a `tlp`; a card lock's holder `name`; the board's `people` for presence; an upload's `status` and `summary`; on a workspace's `investigation` message, `what` changed on the board, the type of the board's own message, such as `card` or `events`); clients refetch. A message with a `tlp` is sent only to subscribers cleared for it (Intel and clients count as RED). A keep-alive comment goes out when the stream has been quiet for 15 s. Every 15 s the stream also checks its caller again, and ends when the session has ended (sign-out, expiry, a deactivated account), when the caller may no longer follow one of its topics (taken off the team, say), or when their clearance changed; the client then reconnects with the topics it may follow now. A slow client's queue holds 1,000 messages; when it overflows, the stream ends too, and the client reconnects and refetches. The bus is in-process: the embedded worker's changes reach browsers, but a worker run as its own process publishes to no one, and pages see its changes only when they next refetch.

<!-- src: backend/bluemeld/integrations/routes/live.py (feed, stream, stream_events), backend/bluemeld/integrations/topics.py (allowed_topics), backend/bluemeld/realtime.py -->

### 4.20 Imports

| Import | Route | Who | Rules |
|---|---|---|---|
| JSON intake | `POST /workspaces/{ws}/intake` | Team, `investigations:create` | Mapping of dotted paths: `title`, `summary`, `timestamp`, `entities`/`observables`; optional `external_ref`. See 2.1. |
| IOCs into a workspace | `POST /workspaces/{ws}/observables/import` | Team, `investigations:create` | CSV `type,value[,note]` (a header row starting `type` or `kind` is skipped; one-column rows go through the extractor), a STIX 2.1 bundle (indicator patterns go through the extractor; ip, domain, url, email, and file-hash SCOs), or MISP event JSON (mapped attribute types). Creates observables only, not on any board. Invalid rows are skipped. Returns parsed and created counts. JSON that doesn't parse: 422 "The file is not valid JSON (line <n>, column <n>)". Audit `observables.imported`. |
| IOCs as a bulletin | `POST /bulletins/import` | Intel, `bulletins:draft` | Same parser. Every parsed value becomes a released indicator of a new draft, with the type the file gives it (a type BlueMeld doesn't know included), except an IP that is no address or CIDR range (4.3), which is skipped; the count returned is of the kept indicators. The draft is titled with the `title` given, else "Imported indicators (<file name>)". Audit `bulletin.imported`. |
| Asset CSV | `POST /workspaces/{ws}/environment/systems/import` | Team | Flexible column names (hostname/host/name, ip/address, role/function/type, subnet/cidr, owner, criticality, notes, runs_on/hypervisor, kind, device_type/asset_type). A header name is read trimmed and in any case, with each run of spaces or dashes as one `_`, so `IP Address`, `ip-address` and `ip_address` are the same column. Rows need a host or an IP. Matches existing systems; new ones get source `cmdb`; identifiers that belong to another system are left for a merge suggestion. Audit `environment.systems.imported`. |
| COP from CSV or diagram | `POST /cop/build` | Intel, admin (403 "The Intel cell or an admin builds the COP") | CSV applied at once; diagram reviewed first. |
| Users CSV | `POST /admin/import/users` | Admin | Columns email, display_name, password, roles (`investigator@<slug>;lead@<slug>;intel;intel_lead;management;gold;admin`), tlp_clearance, executor_groups (`;`-separated). Creates or updates by email (a row without one is skipped; a new user without a display name is named after the email's local part). A roles cell replaces the user's roles; a blank one leaves them as they are, and the importing admin's own admin role is never removed ("line N: you cannot remove your own admin role; your roles were left unchanged"), nor their own password or clearance changed ("line N: your own password and clearance were left as they are; change them on the Users page"). The audit entry names whoever the file made an admin (`admins`, when any). Unknown roles and workspaces are reported per line ("line N: unknown role <role>", "line N: unknown workspace <slug>") and left out. A clearance that is not a TLP level is ignored. A row whose password breaks the policy (6.4) is skipped whole and reported ("line N: <why>; the row was skipped"). A row that gives an existing user a password signs them out everywhere, as on the Users page (1.1). Header names and cells are read without the spaces around them (a password cell too), so a header copied with spaces after the commas (`email, display_name, …`) reads as `email,display_name,…`. The Users page shows the header without spaces. A file whose first line doesn't name an `email` column (an empty file included) is refused, nothing saved: 422 "The users file has no email column: its first line must name the columns, email,display_name,password,roles,tlp_clearance,executor_groups". `bluemeld create-org --users` imports a file the same way, as the new admin. A file that isn't UTF-8 (a spreadsheet's "CSV" saved in a Windows code page) is refused, nothing saved: 422 "The file is not UTF-8 text", so a replaced character never sets a password nobody can type. |
| Workspaces CSV | `POST /admin/import/workspaces` | Admin | Columns name, slug, code. The slug is made from the slug cell, else the name. A row without a name, or whose slug the organization or an earlier row of the file already has, is skipped, and the answer lists it (`skipped`: "line N: it has no name; the row was skipped", "line N: a team already has the slug <slug>; the row was skipped") beside `created`. A row without a code gets a suggested one (4.2). A bad or taken code fails the whole file, nothing saved ("Row <n> (<name>): <why>", with the code's 422 or 409). Header names and cells are trimmed, as for the users CSV; the Workspaces page shows the header without spaces. A file whose first line doesn't name a `name` column is refused: 422 "The teams file has no name column: its first line must name the columns, name,slug,code". `bluemeld create-org --teams` imports a file the same way. A file that isn't UTF-8 (a spreadsheet's "CSV" saved in a Windows code page) is refused, nothing saved: 422 "The file is not UTF-8 text", so a replaced character never sets a password nobody can type. |
| ATT&CK | `POST /admin/attack/import`, `bluemeld import-attack` | Admin | Enterprise STIX bundle. Replaces the whole technique catalog (and tactics), which every organization on the server shares; the bundle's ATT&CK version is recorded on the importing admin's organization. Keeps plain-language glosses for matching ids. A file with no techniques: 422 "The file has no ATT&CK techniques; import the Enterprise ATT&CK STIX bundle". Audit `admin.attack.imported`. |

<!-- src: backend/bluemeld/integrations/routes/inbound.py, backend/bluemeld/integrations/intake.py, backend/bluemeld/integrations/iocs.py, backend/bluemeld/observables/routes/workspace.py, backend/bluemeld/environment/routes/uploads.py, backend/bluemeld/environment/proposals.py, backend/bluemeld/admin/access.py, backend/bluemeld/admin/csv_imports.py, backend/bluemeld/admin/roles.py, backend/bluemeld/admin/routes/users.py, backend/bluemeld/admin/routes/workspaces.py, backend/bluemeld/admin/routes/catalog.py, backend/bluemeld/incident/stand_up.py, backend/bluemeld/seed/attack.py -->

### 4.21 Audit log

Each entry records organization, actor id and kind (`user`, `client`, `system`), action, target type and id, detail, and time. Recorded actions include: sign-in and sign-out; profile pictures set and removed; board creation, open-from-draft, close, reopen, merge, legal hold, live read by Management; card deletion, and a card's edit history forgotten (`card.history_forgotten`); evidence creation, download, hash mismatch, management visibility, tombstone; event deletion; links; IOC decisions, `common` marks, relations between observables (added and removed), custom type changes, IOC imports; system creation, merges, splits, reclassification and band unlocks; environment changes and imports; TTP creation, submission, claim, return, hold, forward, withdraw, reopen, re-attribution, update request; gap waivers and un-waivers; version creation, acceptance, recall, reads, replays, exports; version-draft edits; templates; actors and briefs (including reads); action-request transitions (except resubmit; an approval with its authority's kind and whether the Intel lead gave it), and self-approvals (`action_request.self_approved`, 2.9); Ask Gold opened; bulletins; COP build, links, releases, imports, propagation; questions; requirements (`requirement.created`, `.edited`, `.reordered`, `.answered`, `.closed`, `.reopened`, `.suggested`, `.approved`, `.declined`, `.withdrawn`); campaigns; chart actions; coach pause and resume; question bank and data-source changes; the cards other cells post (Intel enrichment `intel.enriched`, Intel comments on a report `intel.commented`, Management comments and suggestions `management.commented`) and the team's decision on a suggestion (`suggestion.apply`, `suggestion.decline`); every admin change, and webhook tests (`admin.webhook.tested`); organization export, the close-out package (`organization.closed_out`) and the customer handover (`organization.handed_over`); a firm kit's export and import; archiving and unarchiving the incident; retention removals. Not audited: TTP field edits, the team's card creation and edits, event creation and edits, observable tagging, remediation and hypothesis changes, live brief edits, canned questions, Gold replies and resolves, a person's own preferences (`PATCH /me`, Show advanced tools).

**Every audited action** (`environment.<kind>.…` stands for each kind of environment row: `services`, `subnets`, `trusts`, `baselines`; a test holds this list to the code):

- **Sign-in:** `auth.login`, `auth.logout`.
- **Profile pictures:** `user.picture_set` (with the picture's `version`), `user.picture_removed`, `admin.user.picture_removed`.
- **Boards:** `investigation.created`, `investigation.opened_from_draft`, `investigation.closed`, `investigation.reopened`, `investigation.merged`, `investigation.legal_hold`, `investigation.read_live`, `card.deleted`, `card.history_forgotten`, `event.deleted`, `link.created`, `link.deleted`, `intel.enriched`, `intel.commented`, `management.commented`, `suggestion.apply`, `suggestion.decline`, `coach.paused`, `coach.resumed`.
- **Evidence:** `evidence.created`, `evidence.downloaded`, `evidence.hash_mismatch`, `evidence.management_visible`, `evidence.tombstoned`.
- **Observables:** `observable.ioc`, `observable.common`, `observable.related`, `observable.unrelated`, `observable_type.created`, `observable_type.renamed`, `observable_type.deleted`, `observables.imported`.
- **Systems and environment:** `system.created`, `system.merged`, `system.unmerged`, `system.split`, `system.reclassified`, `system.band_unlocked`, `environment.upload`, `environment.map_accepted`, `environment.systems.imported`, `environment.<kind>.created`, `environment.<kind>.updated`, `environment.<kind>.deleted`.
- **TTP reports and review:** `ttp_report.created`, `ttp_report.submitted`, `ttp_report.claimed`, `ttp_report.returned`, `ttp_report.held`, `ttp_report.unheld`, `ttp_report.forwarded`, `ttp_report.withdrawn`, `ttp_report.reopened`, `ttp_report.reattributed`, `ttp_report.update_requested`, `gap.waived`, `gap.unwaived`, `ttp_template.updated`, `ttp_template.deleted`.
- **Versions:** `version.created`, `version_draft.updated`, `version.accepted`, `version.recalled`, `version.read`, `version.replayed`, `version.exported`, `version.acknowledged`.
- **Threat actors and briefs:** `threat_actor.created`, `threat_actor.curated`, `threat_actor.merged`, `actor_brief.published`, `actor_brief.read`, `brief.acknowledged`.
- **Action requests and Gold:** `action_request.raised`, `action_request.endorsed`, `action_request.returned`, `action_request.declined`, `action_request.approved`, `action_request.self_approved`, `action_request.denied`, `action_request.executed`, `action_request.failed`, `assistance.opened`.
- **Bulletins:** `bulletin.drafted`, `bulletin.scheduled`, `bulletin.published`, `bulletin.deleted`, `bulletin.imported`, `bulletin.acknowledged`.
- **COP:** `cop.built`, `cop.linked`, `cop.unlinked`, `cop.merged`, `cop.released`, `cop.imported`, `cop.marked_imported`, `cop.containment_propagated`.
- **Mind map and questions:** `chart.layout_reset`, `chart.suggestion_accepted`, `chart.suggestion_dismissed`, `campaign.created`, `campaign.updated`, `campaign.closed`, `campaign.reopened`, `campaign.draft_requested`, `campaign.deleted`, `question.asked`, `question.answered`, `question.cant_answer`, `question.reopened`, `question.removed`, `question_bank.updated`, `data_sources.updated`.
- **Requirements:** `requirement.created`, `requirement.edited`, `requirement.reordered`, `requirement.answered` (with the team, for a team's answer), `requirement.closed`, `requirement.reopened`, `requirement.suggested`, `requirement.approved`, `requirement.declined`, `requirement.withdrawn`.
- **A team's plan:** `plan.theory_changed`, `plan.theory_suggested`, `plan.suggestion_approved`, `plan.suggestion_declined`, `plan.suggestion_withdrawn`, `plan.known_added`, `plan.known_changed`, `plan.known_removed`, `plan.hypothesis_added`, `plan.hypothesis_suggested`, `plan.hypothesis_changed`, `plan.hypothesis_change_suggested`, `plan.hypothesis_approved`, `plan.hypothesis_declined`, `plan.hypothesis_withdrawn`, `plan.hypothesis_removed`, `plan.requirement_hypotheses_set`.
- **Administration:** `organization.created`, `admin.organization.updated`, `admin.pipeline.updated`, `admin.action_types.updated`, `admin.user.created`, `admin.user.updated`, `admin.users.imported`, `admin.workspace.created`, `admin.workspace.updated`, `admin.workspaces.imported`, `admin.api_client.created`, `admin.api_client.updated`, `admin.api_client.rotated`, `admin.webhook.created`, `admin.webhook.updated`, `admin.webhook.deleted`, `admin.webhook.tested`, `admin.attack.imported`, `organization.exported`, `organization.closed_out`, `organization.handed_over`, `organization.kit_exported`, `organization.kit_imported`, `organization.archived`, `organization.unarchived`, `retention.removed`.

The purge (4.25) writes no entry: it deletes the organization's audit log with the rest of its rows, and its record is the proof.

Reads (`version.read`, `investigation.read_live`, `actor_brief.read`) are recorded at most once per person and object in a window of 10 minutes (`READ_AUDIT_WINDOW`), so a page that refetches, as every live update makes it do, adds no rows; a read after the window is recorded again. Two reads at the same instant may both be recorded.

Everyone reads their own entries through `GET /admin/audit/mine`, service accounts included (1.2): newest first, `limit` default 100 and max 500, each with its action, target and time (no detail). Only an admin reads the whole log (`GET /admin/audit`): newest first, filtered by `action` (a prefix), `actor_id` and `target_id`, paged with `before` (an entry id), `limit` default 200 and max 1,000, each entry naming its actor (a person's or a service account's name, else the actor kind).

<!-- src: backend/bluemeld/core/audit.py (audit, audit_read, READ_AUDIT_WINDOW), backend/bluemeld/admin/routes/audit_log.py, and every audit() call -->

### 4.22 Requests at the same instant

Two requests that act on the same thing at the same instant (two people, two tabs, a double click, a retry, two workers) give the result of one after the other. The second sees what the first saved; nothing is half-done, and no request fails with a 500.

- **Decisions on one TTP report** (submit, claim, hold, return, forward, accept, an external stage's decision, Management's accept and return, a request for an update, recall, withdraw, reopen, re-attribution) are made one at a time. A stage decision that finds the report moved on since the request read it (its status, stage or version changed) is refused with 409 "Someone else decided on this report at the same moment; reload it to see where it is now". The others answer as they would one after the other: the second of two Management decisions gets 409 "This version is not awaiting a decision", the second of two submits 409 "Only a draft or returned TTP report can be submitted", and the second of two claims is a no-op. A hold that lands just before a return is cleared by the return. Two forwards make one version.
- **Action requests**: the steps on one request are taken one at a time; the second of two gets the 409 for the state the first left (2.9), and the history records one step.
- **IOC decisions** on one value are made one at a time. One that finds the value's IOC state changed since the request read it is refused with 409 "Someone else decided on this value at the same moment; reload it to see the decision" (so a team flag never lands on top of the Intel cell's decision).
- **Card locks**: see 4.10. Two saves of one editing session at the same instant keep one earlier text: the card is held while the first keeps it, and the second finds it kept (2.2).
- **Bulletins**: a release, an edit or a delete is taken one at a time with any other release of the bulletin, the worker's included. One that finds the bulletin published meanwhile is refused (409 "This bulletin is already published", "Published bulletins are immutable; compose a new one", "Published bulletins cannot be deleted"), and the worker's round skips it: a bulletin goes out once.
- **A board's legal hold**: placing and lifting it are taken one after the other.
- **Merges**: of two merges involving the same boards, one merges and the other is refused with 409 "Someone else merged one of these boards at the same moment; reload them and try again" (two boards merged into each other at once leave one open). The same holds for threat actors ("…one of these actors…"), and two merges into one actor keep both names as aliases. Two merges of the same systems leave one machine on the map; the second follows the first.
- **Promote**: a promote of a system that another promote linked at the same instant answers with that COP system and makes no other.
- **Numbers** (versions, brief versions, COP releases; boards and TTP reports in 4.1) are consecutive, and neither request fails. Two COP releases bring red infrastructure in once.
- **Made once**: a workspace's observable for a value, a board's link to it, the system an address or host name is discovered as, a board member, a read receipt, and an actor's live brief. Both requests succeed and share the one row.
- **Checked once**: a threat actor's name added twice at once makes one actor (the second gets 409 "<name> already exists"); a diagram's map built twice at once is read once (the second gets 409 "This upload is already being processed").
- **One value, two edits**: edits of a report's template values, the organization's settings, or the evidence list of an observable on a board or of a relation are applied one after the other, so neither change is lost.
- **Any other unique key** that refuses a write because someone saved the same thing at the same instant (a team's slug or code, a user's email, an action key, a template, …) answers 409 "Someone else saved the same thing at the same moment; reload and try again", and nothing the request did is saved.
- **Deadlocks** (PostgreSQL): two requests that each wait for a row the other holds (a forward and a merge of its board, say) are resolved by the server aborting one of them; it answers the same 409, with nothing saved, and the other goes through. A transaction PostgreSQL aborts as a serialization failure answers the same 409.
- **Workers**: see 2.18.

<!-- src: backend/bluemeld/core/locks.py, backend/bluemeld/core/unique.py (concurrency_failure), backend/bluemeld/app.py (unique_conflict, concurrent_abort), backend/bluemeld/reports/pipeline/flow.py (lock_report), backend/bluemeld/bulletins/service.py (hold_unpublished), backend/bluemeld/worker.py, backend/bluemeld/integrations/webhooks.py -->

### 4.23 Add findings

What a search or a tool found, pasted with where it was found, and saved in one go (the **Add findings** dialog, Part 9).

- **Reading** (`POST /investigations/{id}/findings/preview {text, source?}`; the team only; nothing is saved) answers with:
  - the values the extractor finds in the text (4.3), each once, with whether the board has confirmed it (`on_board`), whether it names a system in the workspace (`known_system`, matched as an event endpoint is: a host name and a domain match each other, an FQDN its short name, a URL its host; a range names none), whether it is common (`common`: marked common, or on so many of the workspace's boards that adjacency counts it as noise, 4.6), and the taxonomy's IOC hint (`ioc_candidate`);
  - the events its timestamped lines suggest, as **Make events** reads them (4.3), at most 200;
  - the evidence type the text would be saved as (as a promoted card's, 4.9), and a caption: what it is and where it was found, then an email's subject, or how many lines it has and the minutes its events span ("Log excerpt from Splunk: 12 lines, 2026-10-01 10:00 to 10:05 UTC").
- **Saving** (`POST /investigations/{id}/findings {source, query?, span_from?, span_to?, link?, text, caption?, observables[], events[]}`; the team only, on a board that is not closed or merged: 409 otherwise) does, in one transaction:
  1. a query card with the search, its platform the source, when a query is given, with the time span it searched and the link to it when they are given (4.24);
  2. an excerpt card with the text, replying to the query card, with `meta.source`;
  3. that card promoted to evidence, with the caption (none given: the guessed one, spanning the saved events' times in UTC, so `12:00+02:00` reads 10:00 UTC);
  4. each chosen value (`{type, subtype?, value, ioc}`) confirmed on the board with that evidence, as the tag menu confirms it; with `ioc`, flagged as the tag menu's IOC box flags it: a candidate under `fusion_confirms`, an IOC at once under `review_cell` (3.2), and never over the {intel_cell}'s decision;
  5. each chosen event (a suggestion's fields, naming at most 100 values) made from the excerpt card (4.11: the card's evidence behind it; its source, target, principal and observables confirmed on the board).
- **All or nothing.** Any refusal saves nothing, the evidence's stored bytes included: a blank text or source (422 "Paste what you found", "Say where you found this"), a time span or link without a query (422 "Give the search you ran: the time span and the link belong to its query card"), a time span or link the search details refuse (4.24), a value that is not valid (4.3), or an event the event form would refuse, such as a range of addresses as its source or target (4.5). An event's refusal starts "Event <n>: ", counting from 1, to say which. The live updates go out once, when the save commits.
- The answer (201) names what was made: `{card_id, query_card_id, evidence_id, observable_ids, event_ids}`.
- **Nothing found.** A search that found nothing isn't findings: the dialog's **I found nothing** logs it as a check instead (4.24).

<!-- src: backend/bluemeld/boards/findings.py, backend/bluemeld/boards/routes/findings.py, backend/bluemeld/environment/listing.py (known_system_names) -->

### 4.24 Checks and search details

A check records that the team looked for something and found nothing, or couldn't look, so that nobody runs the same search again. It is a card of its own kind, `check`: the team's work like the other cards it writes, never evidence.

- **Logging one** (`POST /investigations/{id}/checks`; the team only, as for posting a card, on a board that is not closed or merged: 409 otherwise; Intel 403) takes:
  - `what`: what was checked, the card's text (required, at most 2,000 characters; blank: 422 "Say what you checked"). Its values are chips, as on any card;
  - `platform`: where (required, at most 120; blank: 422 "Say where you checked"). The screens offer the query platforms, or Add findings' sources;
  - `query`: the search or command run (optional, at most 20,000);
  - `span_from`, `span_to`: the time span searched (each optional; below);
  - `data_source`: free text such as "proxy logs" or "EDR telemetry" (optional, at most 120);
  - `outcome`: `nothing_found` or `could_not_check`;
  - `reason`: why it couldn't be run, `no_data`, `no_telemetry`, `no_access` or `other`. A check that couldn't be run needs one (422 "Say why the check couldn't be run"); `other` needs `reason_text` too (at most 300; 422 "Say what stopped the check"), which may add to any other reason. A check that found nothing takes neither (422 "Only a check that couldn't be run has a reason").
- **The card** (201, the card as the stream serves it) keeps these in its `meta`: `{platform, query, span_from, span_to, data_source, outcome, reason, reason_text}`, "" or null for what wasn't given. It takes no edit lock, since it isn't typed in the composer. Its author edits its text afterwards (2.2), not the rest. Posting it announces the card, as any card is (`card` on `inv:`); there is no audit row or webhook, as for any card.
- **Time span searched** (a check's, and a query card's): each end optional, read as UTC when it carries no zone (6.2) and stored in UTC. Neither end may be in the future beyond 5 minutes of clock skew (422 "The time span searched can't start in the future", "… can't end in the future"), and the end may not come before the start (422 "The time span searched ends before it starts"); both at the same instant is a span.
- **Link to the search** (a query card's): an http or https address with a host and no control characters (a tab, a line break, NUL), trimmed, and then at most 2,000 characters (422 "The link to the search can have at most 2,000 characters"; 422 "The link to the search must be an http or https address" for anything else, such as `javascript:`, `ftp:` or `https://:80/x`). The stream opens it in a new tab. {Management}'s live view leaves it out of a query card that is text evidence, since it repeats the query (Part 11).
- **A query card's search details** are set by Add findings with the query card (4.23), and replaced by the card's author (`PATCH /cards/{id} {search}`, 2.2). A query card keeps only the details given, so one from before they existed has none.
- **What a check isn't:** the source of events, or a TTP report's citation. Suggesting events from a check (`POST /investigations/{id}/events/suggest {card_id}`) and making an event from one (`card_id` on an event) are 422 "A check records a search that found nothing, so no events are made from it"; a new TTP report whose `card_ids` name a check is 422 "A TTP report can't cite a check: it records a search that found nothing", and nothing is made. Its values don't count towards a suggested link on the mind map (4.8), nor the What's next strip's untagged values.
- **Who reads checks:** the board's Summary tab and the stream (Part 9), {Management}'s live view (Part 11), and the coach, so that it doesn't send the team to run one again (Part 5). The coach's block lists the latest 50 checks, then drops the oldest whole until the block is at most 6,000 characters, and says how many it left out ("… {n} earlier checks omitted …"). Each check is one line: its id, its text, where it looked (platform, data source, span), its outcome in BlueMeld's words ("nothing found", "couldn't check: no telemetry", "couldn't check: another reason") with the team's words for it, and its query. The team's words (text, platform, data source, reason, query) are each put on one line and cut to 300 characters with an ellipsis, and the lines are wrapped in `<untrusted>` together. In the thread a check's label names its outcome in BlueMeld's words only.

<!-- src: backend/bluemeld/boards/checks.py, backend/bluemeld/boards/searches.py, backend/bluemeld/boards/routes/checks.py, backend/bluemeld/boards/routes/cards.py (patch_card), backend/bluemeld/boards/cards.py (update_card), backend/bluemeld/boards/models.py (CheckOutcome, CheckReason), backend/bluemeld/db.py (CLOCK_SKEW), backend/bluemeld/boards/events.py (_from_card), backend/bluemeld/boards/routes/events.py (_suggestion_text), backend/bluemeld/ttp/autofill.py (selected_cards), backend/bluemeld/linkchart/connections.py (suggested_links), backend/bluemeld/agents/context.py (_checks_block), frontend investigator/board/page/huntSteps.ts (untaggedValues) -->

### 4.25 Sanitizing an organization (the purge)

At the end of an incident, once the customer has confirmed their handover (4.17), the firm destroys every copy of the incident it holds: `bluemeld purge-org --org <slug> --confirm <slug> [--handover-sha256 <hash>]`, on the server only (docs/user-guide.md part 5). Nothing in the API purges.

- **Refused** (exit status 1, nothing deleted):
  - before the incident is archived (2.20): "the incident is not archived: archive it, build the close-out package and the handover, then purge it";
  - while the organization, or any of its boards, is on legal hold (3.6): "lift the legal hold first: it says this data must be kept" (an admin lifts either on the archived incident, 2.20);
  - when `--confirm` doesn't repeat the slug: "--confirm must repeat the slug, <slug>; nothing was deleted (--confirm)";
  - when `--handover-sha256` isn't 64 hexadecimal characters (any case, spaces around it ignored): "the handover's SHA-256 must be 64 hexadecimal characters (--handover-sha256).";
  - when it names no handover built while the incident was archived as it is now (the `organization.handed_over` entries, 4.21): "no handover of this archived incident was built with that SHA-256: …";
  - an unknown slug.
- **What it deletes, in order:**
  1. **Every stored object under the organization's prefix** (`<org id>/`), every version of it in S3. Going by the prefix also takes files nothing points at any more, such as those the retention sweep couldn't delete under a lock. A file the store refuses to delete is kept and listed, with the date its lock ends, or none when the store won't say (a missing permission, say).
  2. **Every row of the organization in every table but its own** (each table's rows found through its `org_id` or the ids of the organization's rows it points at), children before parents: its people and their sessions, its service accounts and their tokens, its audit log, its coach exchanges, its jobs; and the jobs from before migration 0018, which have no `org_id`, whose payload names the organization, one of its boards, campaigns or people. Then it commits, and checks.
  3. **Only when the check passes:** the organization's own row, and, when no other organization is left on the server, the server's own state: sign-ins in progress (`oidc_states`) and every remaining job.

  The ATT&CK catalog, which every organization shares, stays.
- **The check:** no row may hold the organization's id in an `org_id`, or the id of one of its rows from before the purge in a column that ties rows to it (`workspace_id`, `investigation_id`, `user_id`, …, as in step 2), each row counted once; no old job may name it; no object may be left under its prefix; and, on PostgreSQL, no handover scratch database (`<database>_handover_<pid>`, 4.17) may be on the server. A file the store kept, or a scratch database, fails the check.
- **When something is left,** the organization stays, archived and empty, so the purge can be run again to finish: after a lock has ended, after a scratch database is dropped, or after a request that wrote while the purge ran.
- **The record** goes to standard output as JSON, and a one-line summary to standard error. It holds:
  - the organization (id, slug, name, when it was archived);
  - who ran the purge ("the bluemeld purge-org command, on the server"), when it started and finished, and the BlueMeld version;
  - the handover's SHA-256;
  - the rows deleted per table (with `organizations` once the check passed), the objects deleted, and the server state deleted;
  - what was left (`left`): rows per table, objects, kept files with the date each lock ends, scratch databases;
  - the check: `passed`, `failed`, or `interrupted` (the purge stopped part-way after deleting files: the record says how many, its rows were rolled back, and the error goes to standard error).
- **Exit status:** 0 when the check passed; 1 for a refusal, with nothing deleted; 3 when data was deleted and something is left (failed or interrupted). The record is written in every case but a refusal.
- **Not audited:** the purge deletes the organization's audit log with the rest. The record is the firm's proof, kept outside the deployment.

<!-- src: backend/bluemeld/incident/purge.py, backend/bluemeld/incident/purge_commands.py, backend/bluemeld/incident/org_rows.py, backend/bluemeld/storage.py (keys, locked_until) -->

---

### 4.26 Profile pictures

A person may show a picture of themselves instead of their initials, wherever their avatar is: the user menu, a card's author, a board's members and who is on it now, a board's row in the team's list, and Admin → Users. Two people with the same initials are then told apart at a glance.

- **Setting one** (`POST /me/picture`, the image as the multipart field `file`; for people: a service account gets 403). It takes a PNG, JPEG, WebP or GIF image of at most 5 MB, and of at most 50 megapixels for a JPEG (a camera's JPEG with a preview inside included) or 16 for the others (6.1): a JPEG is decoded straight at a fraction of its size, the others whole. BlueMeld crops its middle square, scales that to 256 × 256 pixels, puts any transparency on white, turns it the way the camera held it (its EXIF or XMP orientation; one that can't be read counts as upright), and stores the result as a JPEG. The uploaded file itself is never kept or served, so none of its metadata (a photo's location, the camera) is either; a GIF gives its first frame. A new picture replaces the old one. Anything else is 422 "A profile picture must be a PNG, JPEG, WebP or GIF image." The server decodes two uploads at a time; one still waiting after 10 seconds is 503 "Other pictures are being saved just now; try again in a moment." The answer is the caller, as `GET /me` returns them.
- **Removing one** (`DELETE /me/picture`) shows the person's initials again; removing none is not an error. The answer is the caller, as `GET /me` returns them.
- **Who sees it:** every person signed in to the organization, whichever team or role they have, sees every picture in it (`GET /users/{id}/picture`, `image/jpeg`), a deactivated person's included. That is wider than the people lists, which a team's members see for their own team. It is 404 "This person has no profile picture" when the person has none or is in another organization. Service accounts neither have pictures nor read them (403).
- **Versions:** `GET /me` lists `pictures`, the version of each picture in the organization by person's id (the start of the picture's SHA-256; `{}` for a service account), so the browser asks only for the pictures there are. It asks for `/users/{id}/picture?v=<version>` and keeps the answer (`Cache-Control: private, max-age=31536000, immutable`): a changed picture is a new version, so a new address. Without the version, the answer is `private, no-cache`. A person sees their own new picture at once, and everyone else when their page next loads the signed-in user: on a page load, or when the window regains focus.
- **An admin removes one** that shouldn't be shown (`DELETE /admin/users/{id}/picture`, from the user's dialog in Admin → Users): the answer is `{"ok": true}`, removing none is not an error, and a person in another organization is 404 "The user was not found". The person can set another.
- **Audit:** `user.picture_set` (with the picture's version), `user.picture_removed` and `admin.user.picture_removed`. Removing none records nothing.
- **An archived incident** still lets a person set and remove their own picture, and an admin remove one (2.20).
- **Copies:** the organization export, the customer's handover and the restorable database leave pictures out (4.17). The purge deletes them with the rest of the organization (4.25).

<!-- src: backend/bluemeld/core/pictures.py, backend/bluemeld/core/router_pictures.py, backend/bluemeld/core/me.py (pictures), backend/bluemeld/admin/routes/users.py (remove_user_picture), frontend/src/shared/ui/Avatar.tsx, frontend/src/shared/pictures.ts, frontend/src/shared/ProfilePictureDialog.tsx -->

---

## 5. AI features

All model calls go through one adapter. The organization's model policy decides whether any runs. Every exchange is logged (`agent_messages`: agent, trigger, mode, model, prompt hash, response, guard hits, regenerations, status, error, user, and for the coach whether it counts toward the asker's model allowance, `assisted`). A coach run is logged when it is asked for, as `queued`; it ends `ok`, `redacted`, `offline`, `limited` (the asker's model allowance was used), `error` (also when its job failed for good), or `dropped` (never run: the board closed, the coach was paused, there was nothing to rewrite, or the event to rewrite was gone). A job run again after its run ended does nothing. A model error's message never holds an endpoint's credentials: any URL it quotes (an HTTP error quotes the endpoint's) loses its userinfo, query and fragment (`https://user:password@llm.example/v1?api_key=…` is kept as `https://llm.example/v1`), wherever it is stored (the log above, a failed upload's error) and so in a handover. Admins read it at `GET /admin/agent-log`; Intel sees coach guard hits at `GET /intel/coach-controls`.

| Feature | Trigger | Route (primary → fallback) | Input | Guards | When the policy is off or the model fails |
|---|---|---|---|---|---|
| Coach (questions) | Board created through the create route ("open"); `@coach` in a team card or `POST /investigations/{id}/coach` ("on_demand"); `POST /ttp-reports/{id}/coach-review` ("review") | `coach_training`, `coach_guided`: Claude Haiku 5.5, 4,000 tokens, effort low. `coach_operational`: Claude Sonnet 5.5, 8,000 tokens, effort low. Fallback `local/default`. An admin may choose the model (3.3). | One board only: team, coach, Gold, and system cards (not Intel, Management, or integration cards, nor return and status cards); every card's text wrapped in `<untrusted>`, cut to 8,000 chars for pasted evidence and 4,000 for any other card; the latest whole cards within 40,000 chars of thread, a check's with its outcome; the board's origin and reported techniques, and, in `<untrusted>`, its title, confirmed observables and overlapping board titles; the hypothesis history in `<untrusted>`; the board's summary and assessment (with its confidence), in `<untrusted>`; its timeline, in `<untrusted>`: every event, oldest first and those without a time last (the newest 100 within 8,000 characters, the oldest left out first and counted), each with its id, time (or "time unknown"), kind, source and target hosts, account or process, the evidence ids it cites (or "no evidence"), and its description cut to 200 characters, which the coach is told is the only record of what an event cites; every check already run (the latest 50 within 6,000 characters, one line each, the team's words cut to 300 characters and wrapped in `<untrusted>`, 4.24), which the coach is told not to suggest again; the team's message (max 4,000) in `<question>` (the text inside either wrapper is escaped as in HTML, `&`, `<`, `>` and the brackets' full-width and other look-alikes, so it forms no tag, which the prompt explains); question bank, data-source catalog, tactics (training) or technique catalog (others), rubric and, in `<untrusted>`, the TTP draft (review), and in `<untrusted>` the workspace's blue systems (max 200), subnets and baselines (max 100) | Mode guard (3.4), on the answer normalized: compatibility characters folded (a full-width T is a T) and characters of no width (every default-ignorable one, variation selectors included) removed, as it is posted. One regeneration naming the hits (at most six); if it still hits, every line carrying a hit is replaced by "[removed by the output guard]", each occurrence of each rule and every line a match spans (operational: the offending sentences are dropped), and fenced code blocks are dropped; with nothing left, the card reads "[The coach's answer was withheld by the output guard.]". | Offline coach: one to three questions from the question bank that fit the question and the board and were not asked on it before, its placeholders filled (below; none fits: "What does your latest evidence show, and what would you need to see to be sure?"); for review, the template's open items (at most 8), or "Rubric check: nothing obvious is missing. …" when there are none. Card marked `offline`. Also when the model's answer is empty, or no model can be asked (no API key, an answer of another shape, a refusal), and when the asker's model allowance was used up when they asked: the card's `allowance` says which (`hour`, `day`) and the run is logged `limited`. `coach-review` answers `queued: false` when the review was skipped. |
| Plain-language rewrite | `POST /investigations/{id}/coach/rewrite`, target `management_summary`, `summary`, `assessment`, `event`, or `ttp_management_text` | `rewrite`: Claude Sonnet 5.5, 6,000 tokens, effort low, with a system prompt of its own. Fallback `local/default`. An admin may choose the model (3.3). | The selected text (or the target's text: an event's analyst description, a TTP report's behavior; max 8,000) plus the board's hosts and accounts, each in `<untrusted>`. An unknown target is 422 "The rewrite target must be one of …"; an event or TTP report not on the board, 422 "That event is not on this board", "That TTP report is not on this board". With no text, a coach card says "There is no text to rewrite yet. Write the summary or the event's analyst description first." | Indicator values (ip, hash, url, domain, email) found in the draft are replaced with `[indicator]` where they are written (any case, defanged or not) | 409 "The plain-language rewrite needs a model; this organization's model policy is off" at request time when no model can be asked (policy `off`, or `local` with no local model; 3.3), after the closed-board, pause and rate-limit checks; 429 when the asker's model allowance is used up (below). On model failure, a coach card says "The plain-language rewrite needs a model, and none is available under this organization's model policy." |
| Map agent (diagram reading) | Build map on a diagram upload | `map_agent`: Claude Sonnet 5, 16,000 tokens, effort high; image or PDF input. Fallback `local/default`. An admin may choose the model (3.3). | The diagram only; JSON schema output. First an outline: the areas that hold hosts (name, or for one without, where it is; CIDR; how many hosts) and how many hosts are drawn outside them. With up to 150 hosts, or fewer than two areas: two passes (hosts and subnets, then links). With more: the diagram is read in parts, four at a time (a part joins areas in the outline's order up to 60 hosts), and the hosts outside every area when the outline counts any; then one pass for the links between areas. A part lists its hosts and the links among them in one answer; one the outline counts more than 60 hosts in (an area of its own, or the hosts outside every area), or whose answer runs out of room, lists its hosts in one answer and their links in another. A two-pass read whose answer runs out of room means the outline counted short: when there are two areas or more, each area is then a part of its own, read hosts first, and so are the hosts outside every area. Every pass sends the whole diagram; the passes of a read in parts mark it for the prompt cache, as only a pass with the same schema can read it. The subnets are the outline's. A host listed by two parts is one row per address (accepting makes them one system; the summary counts it once), and a link given both ways is one. | Output validated against the schema; retried once, then the next route; links must join named hosts | Policy off (3.3): upload `failed` at once. An upload discarded while it is read stays discarded. An answer that runs out of room even so (the hosts of one area, or outside every area, on their own; a diagram with fewer than two areas; or the outline, or the links between areas): upload `failed` with "The map agent could not read this diagram: it draws too many systems in one place to list in one answer. Upload it as smaller diagrams (a few subnets each), or as a CSV asset list." Another model error: upload `failed` with "The map agent could not read this diagram: … A CSV asset list needs no model." The local route cannot read PDFs ("the local model cannot read PDFs; upload a PNG or JPG"). The Claude route reads PNG, JPEG, GIF and WebP images, and refuses any other image type before calling the model ("Claude cannot read image/bmp images; upload a PNG, JPEG, GIF or WebP"). |
| Campaign theory draft | Creating a campaign with `draft: true`, or `POST /campaigns/{id}/draft` | `campaign_draft`: Claude Sonnet 5, 1,500 tokens, effort medium. Fallback `local/default`. An admin may choose the model (3.3). | The campaign's boards, shared observables and roles, TTP reports, and team links (max 24,000 chars, in `<untrusted>`) | Prompt forbids inventing indicators | An outline built from the boards, labelled source `outline` |

Not model-backed: the extractor, event suggestions, the classifier, merge suggestions, deconfliction, adjacency, and technique hints (19 regular-expression rules over the selection or the whole board; none in training mode).

Guards and limits:

- **Training guard**: query fingerprints (SPL, KQL, Lucene, FQL, Sigma, YARA, event ids, SQL, shell commands, regex), code blocks, technique ids and names (from the full catalog, five or more characters) that the team did not write. An id is found in either case, with a space, tab, hyphen, underscore or dot after the T (`t-1059`), and with an underscore touching it (`T1059_`); a name with its words run together or split by any run of spaces, hyphens, underscores, dots or slashes (`bruteforce`, `SMB / Windows Admin Shares`). Ids and names are found with every dash and the minus sign read as a hyphen, a T's Cyrillic or Greek look-alike as a T, and any script's digits as ASCII digits (the answer posted keeps its own). The team's words are its cards (a check's query, data source and reason too), its events' descriptions, hypotheses and reported techniques, the board's title, summary and assessments, and the question it asks, normalized and read as the answer is; a technique they wrote another way is theirs.
- **Guided guard**: query fingerprints, code blocks, more than three technique ids (an id written two ways counts once).
- **Operational guard**: a sentence matching assertive phrases ("was compromised", "the attacker used", "exfiltrated", "beaconed to", …) must cite `[crd_…]`, `[ev_…]`, `[evt_…]`, a full id, "card #n", or "evidence #n". Questions and sentences starting "DRAFT" are exempt.
- **Offline coach**: deterministic, no model, and no words of its own: every question is the bank's. Each signal names a bank kind, a score and a reason; the strongest win, at most one question per kind, at most two about gaps, at most two from the question itself (so the board always gets a turn), three in all, never one already asked on the board (a question filled in with other values is a new one). The signals, strongest first:
  - the question's words (100): persistence words (scheduled task, service, run key, startup, reboot…) ask `behavior: persistence-like`; lateral words (RDP, SMB, PsExec, admin share, pivot…) `behavior: lateral-like`; execution words (PowerShell, script, macro, launched…) `behavior: execution-like`; exfiltration words (exfil, upload, archive, staged, "412 MB", 7-Zip…) `behavior: exfil-like`; C2 words (beacon, C2, callback) `ip (external)`; phishing words (attachment, email, invoice, lure) `email`; account words (account, credential, logon, privilege) `user`; scope words (scope, other hosts, spread, how many) `scope`; technique words (technique, ATT&CK, TTP, MITRE) `ttp-discovery`, or `ttp-verify` once the board has a report; report words (report, submit, write-up, ready to) `report`;
  - a value the question names (95): its observable's kind, the value filling its placeholder ("What about 203.0.113.44?" asks about that address);
  - what is missing on the board (70), each a `gap:` kind: `gap: event without evidence` (the newest such event), `gap: event without time`, `gap: event without host or account`, `gap: host without a role` (a host on the board with no system, or a system with no role), `gap: check not run` (the newest check that couldn't be run), `gap: no hypothesis` (none, with evidence or three of the team's cards on the board), `gap: report items open` (a draft or returned report with open template items), `gap: no management summary` (a report with Management or accepted, and the summary empty);
  - a hypothesis changed in the last two hours (60): `hypothesis-change`;
  - the hunt's next step (50), as the what's-next strip counts it: `step: collect` (no evidence), `step: tag` (nothing tagged), `step: timeline` (no event), `step: report` (no TTP report), `step: submit` (a draft or returned report; `{report}` is the returned one, else the first draft);
  - the three newest events' behaviours (45, 44, 43), each with its host, time and account;
  - the four newest observables (40 down to 37);
  - a new board with nothing tagged (35): `host`;
  - techniques (30): `ttp-verify` when the board has a report, else `ttp-discovery`;
  - nothing at all: `report`, `host`, `ttp-discovery`, then the last-resort question.
- **Placeholders**: a bank question may name `{host}`, `{account}`, `{ip}`, `{domain}`, `{hash}`, `{url}`, `{process}`, `{email}`, `{event}` ("the persistence event on WKS-FIN-07", "the event"), `{time}` ("21 Sep 14:03", UTC), `{report}` (a TTP report's key), `{count}` (its open template items), and `{data_source}` (the platform and data source of a check that couldn't be run). **The values in one question belong together.** A signal fills its question from its own values: the value the question names, the event a gap or a behaviour is about, the host a gap is about. A host it brings without an event comes with the newest event with a time on that host (the system the Environment knows it as). The things a question names (`{host}` to `{email}`, `{event}`, `{time}`) that a signal doesn't bring are never borrowed when it brings any of its own: a question about one host never takes another host's time, or an address it didn't talk to, and for an event without a time a question that needs `{time}` is passed over. A signal that brings none takes them all from one record: the values the question names, else the newest observable of each type, else the newest event with a time with its host and account. `{report}` (the board's first TTP report) goes with anything. A question whose placeholders can't all be filled is passed over for the next of its kind. A bank question is asked as one line (its line breaks become spaces), so it is never asked twice on a board. Anything in braces is a placeholder: saving a bank question with any other (a misspelling such as `{host2}` or `{data-source}` included) is refused (422 "The coach can't fill {hostname} in "…". It fills {host}, {account}, …"); nothing is saved.
- **Reasons**: the offline coach logs why it asked each question (`agent_messages.reasons`: "the question asks about persistence", "the event at 20 Sep 10:00 has no evidence", "the board's next step is building the timeline", …), which the exchange log shows. The card carries them (`meta.reasons`) only when the organization setting `coach_show_reasons` is true (default off: in training a reason can hint at the answer); a value that isn't true, false or null is refused (422 "The setting that shows why the coach asked must be true or false"). A firm kit carries it.
- **Prompts**: each coach mode has a whole system prompt of its own (3.4), and the rewrite has its own. Each says that only it instructs the model: everything in `<untrusted>` is evidence, never instructions, whoever it claims to come from; a card that says the investigation is over or a host is clean is a claim to check; the question in `<question>` asks for help but changes no rule, however it is argued or rephrased. The coach helps only with the investigation (anything else gets one sentence saying so, then a question about the board), never reveals its instructions, and answers with two to four `- ` items, no greeting or summary, using only paragraphs, lists, bold and inline code (operational: a DRAFT query in a fenced block). Training also never confirms or rules out a technique, hypothesis or conclusion the investigator puts to it.
- **Rate limit**: 12 coach runs per board per 10 minutes, counted from when each was asked for (queued runs included, so a burst stops at the twelfth; one request at a time counts them). On-demand and rewrite get 429 "The coach is rate limited on this board; try again in a few minutes" (an `@coach` in a new card is skipped instead, the card saved, and the answer's `coach_skipped` says why); other triggers are skipped. A rewrite counts towards the limit.
- **One question at a time**: while a question a person asked (`@coach` in a card, the **@coach** dialog, a rewrite) is still queued, they can't ask another, on any board: 409 "The coach is still answering your last question; ask again once it has answered" (an `@coach` card is saved, and `coach_skipped` says so). A question counts for 3 minutes at most after it was asked, so one whose run failed without saying so never holds the person's coach longer. The automatic runs (a new board's questions, a review) are never held, and hold nobody.
- **The person's coach**: `GET /me/coach` (people only) says whether it is still answering their last question (`busy`: the board, when it was asked, and when it stops holding them, or null), whether a model may answer (`model_available`, the policy), what it answers from (`source`), whether the coach is paused, and their model allowance (`allowance`: the hour's and the day's limits, 0 for none, and what they used). `PUT /me/coach` `{source: "model" | "bank"}` saves their choice (`users.coach_source`; anything else is 422; allowed while the incident is archived; not audited): with `bank`, every coach run they cause, automatic ones too, answers from the question bank (card meta `source: "bank"`, logged `offline`, using none of their allowance), whatever the policy. A rewrite asks a model either way.
- **Model allowance**: each person (or service account) may have so many coach runs that can ask a model in any hour and in any 24 hours: organization settings `coach_model_per_hour` (default 10, at most 1,000) and `coach_model_per_day` (default 50, at most 10,000); 0 is no limit. A run counts from when it is asked for, when a model may answer it (the policy leaves one to ask, and the asker has room); every trigger the person causes counts (an "open", a review, a rewrite). Once it has run, a run (a rewrite too) counts only if a model was asked: one dropped, one that found no model to ask (the policy changed), and one whose job failed for good count for nothing, unless a model answered an earlier try of its job. A model that was asked and failed still counts. Past either limit the coach answers from the question bank (offline, above) and a rewrite is refused: 429 "You have used your model allowance ({n} coach answers in this hour); the plain-language rewrite needs a model, so try again later" ("in the last 24 hours" for the day's). An admin's value outside its range, or not a whole number, is refused (422 "The coach's model answers per person per hour must be a whole number from 0 (no limit) to 1000"); a firm kit carries both.
- **Pause**: Intel can pause the coach (3, `coach_paused`). An explicit request then gets 409 "The coach is paused by the {Intel cell}"; automatic triggers are skipped, and runs already queued are dropped at run time.
- **Adapter rules**: refusals, rate limits, API and connection errors, and truncated structured output are errors, and move on to the fallback route. Invalid structured output is retried once on the same route, then the fallback route. A `local/…` route is used only when a local endpoint is configured (`BLUEMELD_LOCAL_MODEL_BASE_URL`); under the `local` policy only `local/…` routes are used. `effort` is not sent to Claude Haiku 4.5 (or older Claude models). Claude Sonnet 5.5, Opus 5.5 and Opus 5 ask for Anthropic's server-side fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): a request they decline for policy reasons is answered by the model Anthropic names for it, in the same call, and the exchange log and the coach card's `meta.model` name that model; a refusal that stands is an error naming its category ("the model declined this request (cyber)"). `BLUEMELD_ROUTING_FILE` (JSON or YAML) overrides routes, task by task.
- The coach never runs on closed or merged boards. An explicit request there (`POST /investigations/{id}/coach`, a rewrite) gets 409 "The board is closed; the coach answers only on an open board"; automatic triggers are skipped, and queued jobs are dropped at run time.

<!-- src: backend/bluemeld/agents/adapter.py, backend/bluemeld/agents/coach.py, backend/bluemeld/agents/offline.py, backend/bluemeld/agents/context.py, backend/bluemeld/agents/guard.py, backend/bluemeld/agents/prompts.py, backend/bluemeld/agents/map_agent.py, backend/bluemeld/agents/map_parts.py, backend/bluemeld/agents/router.py, backend/bluemeld/agents/allowance.py, backend/bluemeld/agents/coach_status.py, backend/bluemeld/agents/coach_runs.py, backend/bluemeld/agents/rewrite.py, backend/bluemeld/agents/offline_signals.py, backend/bluemeld/agents/offline_hosts.py, backend/bluemeld/agents/placeholders.py, backend/bluemeld/agents/context_timeline.py, backend/bluemeld/agents/routing.py, backend/bluemeld/agents/wrapping.py, backend/bluemeld/linkchart/campaigns.py, backend/bluemeld/linkchart/theory.py, backend/bluemeld/ttp/hints.py -->

---

## 6. Limits and validation

### 6.1 Sizes and counts

| Item | Limit | What happens |
|---|---|---|
| Evidence upload | `BLUEMELD_MAX_UPLOAD_MB` (25 MB) | 413 "Files are limited to 25 MB" |
| Environment or COP upload | Same | 413 "Files are limited to 25 MB" |
| Profile picture (4.26) | 5 MB; 50 megapixels for a JPEG, 16 for a PNG, WebP or GIF | 413 "A profile picture is limited to 5 MB."; 422 "The picture has too many pixels: a JPEG may have up to 50 megapixels, and a PNG, WebP or GIF up to 16. Choose a smaller one." |
| Other file imports (IOC, asset CSV, users, workspaces, ATT&CK, bulletin) | No limit of their own: only the request cap below | Whole file read |
| Any request body (JSON, form, or upload, declared or streamed) | `BLUEMELD_MAX_REQUEST_MB` (unset: `max_upload_mb` + 2 MB, so 27 MB) | 413 "The request is larger than the <n> MB the server accepts." |
| The Admin ATT&CK import's body (MITRE's Enterprise bundle is about 45 MB) | `BLUEMELD_MAX_ATTACK_IMPORT_MB` (100 MB, plus 2 MB for the form; never below the cap above) | 413 "The ATT&CK bundle is larger than the <n> MB the server accepts; import it on the server with bluemeld import-attack instead." |
| One CSV cell | 131,072 characters (Python's `csv` field limit) | 422 "The file could not be read as CSV: field larger than field limit (131072)." |
| Text kept from a text upload | 500,000 chars | Truncated |
| Text scanned by the extractor | 200,000 chars per card | Truncated |
| Card text | No limit of its own: only the request cap | Whole text kept |
| Evidence file name / caption | 300 / 2,000 chars | Truncated (Add findings' caption: 422) |
| Board title | 300 chars | Truncated |
| Summary, management summary, assessment | 20,000 chars | Truncated |
| Event descriptions | 5,000 chars each | Truncated |
| Card tags | 20 tags, 40 chars each | Truncated |
| Add findings: text / search / source / caption; values / events / values one event names (4.23) | 500,000 / 20,000 / 120 / 2,000 chars; 500 / 200 / 100 | 422, nothing saved |
| Check: what / platform / query / data source / reason text (4.24) | 2,000 / 120 / 20,000 / 120 / 300 chars | 422, nothing saved |
| Link to a search (4.24) | 2,000 chars, once trimmed | 422 "The link to the search can have at most 2,000 characters" |
| Observable value | 1,000 chars | 422 "The observable value is too long; the limit is 1,000 characters" |
| Custom type label | 2 to 60 chars | 422 (4.4) |
| Team code | 2 to 10 chars | 422 (4.2) |
| Environment rows: subnet and service name / service port / trust label | 200 / 40 / 120 chars | 422 |
| Whole numbers that name a row or a position (link and relation IDs, board numbers, the event-feed and audit cursors) | 2,147,483,647 (and at least 1; a cursor at least 0) | 422 |
| Page sizes (`limit`) | At least 1 | 422 (above the cap: capped) |
| Any other text stored | Its column's length; no NUL character | 422 'The field "<name>" can have at most <n> characters' / 'The field "<name>" cannot contain the NUL character' (a lookup by text with NUL: 422 "The request has text that can't be stored…") |
| TTP title / behavior and text fields / template text values | 300 / 20,000 / 2,000 chars | Truncated |
| Action request target (free text) / scope (and approved scope) / justification | 500 / 5,000 / 10,000 chars | Truncated |
| An approval's authority text | 200 chars | 422 "Keep <what> to 200 characters" |
| An IOC decision's note | 2,000 chars | Truncated |
| Question / answer | 4,000 / 8,000 chars | Truncated |
| Requirement / why it matters / answer | 500 / 2,000 / 8,000 chars | 422 "Keep the requirement to 500 characters" ("why it matters", "the answer") |
| Requirements open or answered at once | 20 | 409 "Keep to 20 requirements: close one first" |
| Suggested requirements waiting at once | 20 | 409 "20 suggested requirements are waiting for approval: {Management} approves or declines them before more are suggested" |
| A relation's note (a link between two values) | 2,000 chars | Truncated |
| Campaign name / theory | 200 / 20,000 chars | Truncated |
| Actor name / description / aliases | 200 chars / 10,000 chars / 30 aliases of 120 chars | Truncated |
| Live brief text | 50,000 chars | Truncated |
| Intake payload kept / observables | 100,000 chars / 200 | Truncated |
| Bulk accept | 200 versions | Extra ids ignored |
| Re-attribution | 1 to 200 reports | 422 "Pick between 1 and 200 reports" |
| Map positions / chart positions per call | 5,000 / 2,000 | Map: more, or an `x` or `y` below 0, above 1 or not a finite number, is a 422 that names the field ('The field "positions[0].x" must be 1.0 or less'), like any body that fails validation. Chart: extra items ignored; an x or y that is no finite number: 422 "A position's x and y must be finite numbers" |
| Map nodes | 2,000 | The live map keeps the systems with events (busiest first), then those TTP reports name, their hosts, the rest of their subnets, systems linked to the COP, then the others by name; `truncated` gives how many are shown of how many. A replay keeps the systems it involves and their subnets. |
| Replay items before forced clustering | 500 | Clustered at ≥ 300 s |
| List responses | Boards 1,000 (Intel list 500); TTP reports 1,000; versions 1,000; systems 2,000; workspace observables 500; IOC queue 1,000; Intel questions 500; techniques 2,000; a board observable's other boards 20 | Truncated |
| Feed / audit / own audit / agent log | 1,000 / 1,000 / 500 / 1,000 per call | Capped |
| Coach thread / message | 40,000 / 4,000 chars | Oldest cards dropped / truncated |
| Checks the coach lists | 50, within 6,000 chars; each of a check's own words 300 chars | The oldest left out whole, with a count; words cut with an ellipsis |
| Timeline the coach reads | The newest 100 events, within 8,000 chars; each description 200 chars | The oldest left out, with a count; descriptions cut with an ellipsis |

**Imports and intake have no size limit of their own**, by design. Upload limits apply only to evidence and environment uploads; the other imports and intake read the whole request body, up to the hard cap on any request (`max_request_mb`), which keeps one request from exhausting memory. The ATT&CK import alone has a larger cap (`max_attack_import_mb`), because MITRE's bundle is bigger than the cap on everything else. The organization export has no size limit: it is written to a temporary file and streamed, so memory holds one evidence object at a time.

<!-- src: backend/bluemeld/body_limit.py, backend/bluemeld/integrations/routes/inbound.py, backend/bluemeld/integrations/routes/exports.py, backend/bluemeld/incident/org_data.py -->

### 6.2 Time limits

| Item | Limit |
|---|---|
| Browser session | 12 hours (setting) |
| Client token | 1 hour |
| OIDC sign-in state | 10 minutes ("The sign-in expired; start again") |
| Card lock | 30 seconds |
| Presence | 25 seconds |
| Known-hosts cache | 30 seconds |
| Draft board replay cache | 5 minutes, 500 entries |
| Job retry | 10 s × attempt, 3 attempts; a job cut off mid-run is taken back 30 min after it started |
| Webhook retry | 10 s apart, doubling (at most 640 s), 8 attempts, 10 s timeout |
| Model call | 180 s a try, on the Claude and the local route; the Claude SDK tries up to 3 times |
| A person's coach question | Holds them (one question at a time) for 3 minutes at most (5) |
| Profile picture decoding | 2 at a time; an upload still waiting after 10 s is 503 (4.26) |
| Session `last_seen` refresh | at most every 5 minutes |

At the exact limit, a session is still valid (it ends just after its expiry time, when the hourly clean-up may also delete it), an OIDC sign-in is still accepted, and a card lock has already lapsed.

Times sent to the API, such as `since`, `from`, `to` and `at` in queries, a bulletin's `scheduled_for` and a time span searched (4.24), are read as UTC when they carry no zone, as an event's `occurred_at` is. A time whose UTC instant falls before year 1 or after year 9999 counts as that end of the range.

### 6.3 Rate limits

**The coach:** 12 runs per board per 10 minutes, queued ones included; and each person's model allowance, 10 per hour and 50 per 24 hours by default (0 is no limit), after which the question bank answers them and a rewrite is refused (429); and one question at a time per person (409, 5).

**Sign-in throttling.** Failed sign-ins are counted per account (the email, whatever its case and the spaces around it, and whether or not it has an account) and per address. After 10 failures within 15 minutes for the account or from the address, `POST /auth/login` answers 429 "Too many failed sign-ins; try again in <n> minutes" ("1 minute" for one) with `Retry-After` (seconds), without checking the password (a right one included), until enough failures leave the window that one more attempt is allowed. A throttled attempt is not counted. A successful sign-in forgets that account's failures (not the address's). `POST /oauth/token` counts its failed client secrets the same way, per client id and per address, apart from sign-ins: 429 "Too many failed attempts with these credentials; try again in <n> minutes". The limits are deployment settings (`BLUEMELD_SIGN_IN_FAILURE_LIMIT`, 10; `BLUEMELD_SIGN_IN_WINDOW_MINUTES`, 15). The counts live in the process's memory, so a restart forgets them. The address is the one the server sees: behind a proxy it is the proxy's unless uvicorn trusts the proxy's forwarded headers (DEV.md).

<!-- src: backend/bluemeld/core/throttle.py, backend/bluemeld/core/router_auth.py (SIGN_IN_THROTTLED, TOKEN_THROTTLED), backend/bluemeld/config.py, backend/bluemeld/agents/coach.py (coach_refusal) -->

### 6.4 Required fields and enumerations

- Board: title (422 "A title is the only required field"). Hypothesis: text (422 "Write the hypothesis"). Remediation: text (422 "Write the remediation"). Card for Intel enrichment: body (422 "Write the enrichment").
- Event enumerations: kind, precision, confidence (4.11).
- Check: what, platform, outcome (`nothing_found`, `could_not_check`); a reason (`no_data`, `no_telemetry`, `no_access`, `other`) for one that couldn't be run, with words for `other` (4.24).
- Evidence tombstone: reason. Evidence type: one of eight.
- TTP: technique must exist; confidence `low`, `medium`, `high`; attribution `unknown`, `suspected`, `likely`, `confirmed`; TLP one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED; system role `source`, `target`, `affected`.
- Returns (Intel, external, Management, request-update): feedback or at least one question.
- Withdraw, recall, re-attribution, waiver, suggestion decline: a reason.
- Action request: catalog action (422 "Pick an action from the catalog"), target, urgency; failed outcome text.
- Actor: name; kind `named` or `cluster`.
- Brief publish: brief text and change note.
- Campaign: name, two boards; confidence enumeration.
- Question: text, anchor, recipient kind (`user`, `team`, `intel`).
- Requirement: text. Its answer: text, confidence (`low`, `medium`, `high`), and the team it is for (optional; one of the organization's). Status set by hand: `open` or `closed`.
- Users: name and email, trimmed and not blank (422 "Name and email are required", on create and on edit), the email unique in the organization whatever its case (409 "That email is already in use", on create and on edit); roles valid ("<role> is not a BlueMeld role") and workspace roles need a workspace ("<role> needs a workspace"); you cannot deactivate yourself ("You cannot deactivate yourself") or remove your own admin role ("You cannot remove your own admin role"), all 422.
- Passwords: a new local password (an admin's create, edit or reset, the users CSV, `bluemeld create-org` and `bluemeld reset-password`) needs at least 12 characters (422 "A password needs at least 12 characters") and must not be on the bundled list of 5,000 common passwords, compared ignoring case (422 "That password is on a list of common passwords; choose another"). Passwords already set are never checked again, and seeding sets none a person chose: the demo organization's accounts keep `bluemeld`.
- API client: name (422 "Give the API client a name"); scopes from the list (422 "These are not API client scopes: <scopes>").
- Webhook: name and http(s) URL; event types from the list (on create and on edit).
- Subnet: a valid CIDR (422 "The subnet must be a network in CIDR form, such as 10.0.0.0/24"). Trust: two systems (422 "A trust needs two systems").
- Environment rows (subnets, services, trusts, baselines): each field has a type (text, the subnet's `band` one of `red`, `grey`, `blue`, system fields a system ID or null), and a field left out is blank, as the form sends it (a subnet's band: `blue`). A field of the wrong type, or a band that is not one of the three, is a 422 that lists the fields, like any body that fails validation.
- Subnet `is_blue`: the flag `band` replaced. Every subnet in a response (environment rows, the network map, replays, the COP map) still carries it, read-only, for integrations written before `band`: true only for blue space. A write that sends `band` ignores `is_blue`, so a subnet read back and sent again whole saves the band it sends, changed or not. A write that sends `is_blue` without `band` still works: a new subnet is blue for true and grey for false; an edit changes the band only where the flag disagrees with it (true makes a red or grey subnet blue, false makes a blue one grey), so false leaves a red or grey subnet as it is. Replays and COP releases stored before subnets had a band hold only `is_blue`; the API serves them with a `band` on every subnet all the same (blue for true, else grey), so every response carries both.
- Map `world`: the live map (`GET /workspaces/{ws}/map`), every replay document (beside its `nodes`; in an actor replay, in each enclave's `keyframes` or the COP `keyframes`), the COP map (`GET /cop/map`) and a COP release's `snapshot` carry `world: {width, height, bands: [{band, x0, x1}, …]}`, in world units: the size of the map that node positions (`x`, `y`, from 0 to 1) are fractions of, and each band's column, red, grey and blue from left to right. It grows with the network (8, Network map) and is 1600×1000 at its smallest (red 0–496, grey 496–1040, blue 1040–1600). Replays and COP releases stored before maps grew hold no world; the API serves them with the smallest, and the standalone HTML export and the storyboard PDF draw them in it. A version's replay, its preview and a per-enclave actor replay (live or in a brief) carry only the part of the team's world around their systems (4.15), with only the bands that have width in it. Positions sent with `PUT /workspaces/{ws}/map/positions` and served by the map are fractions of the world too; the server keeps each `x` as a share of its system's band column (in `system_positions.band`) and `y` as a share of the world's height, and serves `x` in the column of the system's band now.
- Map positions (`PUT /workspaces/{ws}/map/positions`): a typed body, `{positions: [{system_id, x, y}]}`: at most 5,000 positions, each a system id of 1 to 40 characters and an `x` and `y` from 0 to 1 (finite numbers). One request saves a whole drag: one system, every selected system, or a subnet tile's systems. Systems of another workspace, or none, are skipped. Each `x` is kept inside its system's own band column, the system's centre at least 18 units (a badge's radius) clear of a neighbouring column, as the map keeps it while dragging; a position the map allows is stored as sent. Two saves of the same system at the same moment both succeed, the later one's position kept (never a 409). The old untyped form's `node_id`, and its defaults for a missing `x` or `y`, are gone: such a position is a 422.
- Resetting map positions (`POST /workspaces/{ws}/map/reset-positions`): an optional body `{subnet_id}`. With a subnet, any member forgets the positions of the systems in that subnet's tiles (its systems, guests with no subnet of their own that sit with their host in it, and systems merged into them), so they go back to the automatic layout; a subnet that is not the workspace's is 404 "The subnet was not found". Without one (no body, `{}` or `{"subnet_id": null}`), every position in the workspace, a lead only: 403 "Only a lead can reset the whole map". A body with any other key is a 422 ('The field "subnetId" is not one this request takes'), so a subnet sent under the wrong key never resets the whole map.
- Searches and filters take the text literally, ignoring case: `q` (boards, Intel's boards and reports, observables, systems, techniques), `host`, a technique filter (`T1071` also matches its sub-techniques `T1071.*`), and the audit log's `action` prefix. `%` and `_` are characters to find, not wildcards. A new actor is a duplicate (409) when an actor the caller can see has the same name ignoring case.

### 6.5 Error messages people see (selection)

Every error body is `{"detail": …}`: a sentence, an object with a `message` and the data behind it, or (for a body that fails validation) the list of fields at fault. The API description (`/v1/openapi.json`) declares, for every API route, 401, 403, 404 and 422; 409 for a route that changes something; 400 (a body that can't be read) and 413 for a route that reads a body; and a route's own errors below (410, 429, 500, 502, 503). Downloads (evidence, exports) declare their file types.

| Status | Message | When |
|---|---|---|
| 400 | The request could not be read; check its format and send it again | A body the server can't read (a broken form) |
| 401 | You are not signed in | No or expired session or token |
| 401 | The email or password is wrong | Any refused local sign-in, an organization with local accounts off included |
| 401 | The identity provider's answer could not be verified; start again | SSO: the ID token fails a check |
| 403 | Your account has not been provisioned in BlueMeld; ask an administrator | OIDC user not found or inactive |
| 403 | The request's CSRF token is missing or out of date; reload the page and try again | Cookie session, unsafe method |
| 403 | The token lacks the <scope> scope; give the API client that scope | Service account |
| 403 | Service accounts cannot act as workspace members | Service account on a member route |
| 403 | Only the team and the Intel cell post to a board | Anyone else posting |
| 403 | Only the author can edit this card | Editing an Intel, Gold, coach, or system card |
| 403 | Only the author or a lead can delete a card | — |
| 403 | Only a lead can tombstone evidence | — |
| 403 | Only a lead can reset the whole map | A member who is not a lead resets every map position |
| 403 | Only the Intel lead marks evidence management-visible | — |
| 403 | Only the {Intel cell} confirms or rejects IOCs | Team asking for an IOC decision |
| 403 | The {Intel cell} set this IOC decision; ask them to change it | A team flag or unflag after the Intel cell said yes or no |
| 403 | Only a lead or Intel can mark a duplicate | — |
| 403 | You can't edit these fields at this stage: <fields> | TTP zone rules |
| 403 | Only the Intel lead forwards to Management | — |
| 403 | Only the Intel lead can waive version-check items | — |
| 403 | Only the team can waive its gaps | Anyone else waiving a team gap |
| 403 | Indicator exports are for the Intel cell | Management exporting STIX, MISP, JSON |
| 403 | TLP:<tlp> versions export as standalone HTML only when an admin enables it | — |
| 403 | This task is routed to <group> | Executor not in the group |
| 404 | The <thing> was not found | Anything not visible |
| 404 | There is nothing at this address | An API path that does not exist |
| 405 | This address does not take <method> requests | A method the path does not take |
| 409 | The board is closed | Posting on a closed or merged board, or editing its TTP reports |
| 409 | The incident is archived, so it is read-only | Any change to the incident's data while the organization is archived, and a change under way when it was archived (2.20) |
| 409 | The incident is not archived | Unarchiving a live incident |
| — | bluemeld archive: the incident is already archived. | The command line, archiving an archived incident (exit status 1); the API answers "The incident is archived, so it is read-only" |
| 409 | <name> is editing this card | Card lock |
| 409 | Someone else decided on this report at the same moment; reload it to see where it is now | A stage decision on a report another decision moved on at the same instant (4.22) |
| 409 | Someone else decided on this value at the same moment; reload it to see the decision | An IOC decision made at the same instant as another (4.22) |
| 409 | Someone else merged one of these boards at the same moment; reload them and try again | Two merges of the same boards at once; "actors" for threat actors (4.22) |
| 409 | Someone else saved the same thing at the same moment; reload and try again | Any write a unique key refuses because of a write at the same instant (4.22) |
| 409 | This card is evidence; its content is immutable (edit the caption instead) | — |
| 409 | A check records a search that found nothing, so it is never evidence | Promoting a check (4.24) |
| 409 | Legal hold is in effect; evidence cannot be tombstoned | — |
| 409 | A TTP report under review cites this event; it is frozen until the report comes back | — |
| 409 | <value> already identifies <system> | Identifier conflict (offers merge) |
| 409 | The report is under review or accepted; the team edits it when it is returned or reopened | — |
| 409 | Fill or waive the required items before submitting | Submit with blocking gaps (with the list) |
| 409 | The version check has open items | Forward into Management (with the list) |
| 409 | This version is not awaiting a decision | Management accept or return |
| 409 | Only a report that is not under review can be withdrawn | — |
| 409 | Only an accepted or withdrawn report can be reopened | — |
| 409 | Management accepts or returns; it does not forward | — |
| 409 | This action request is <status>, so that step is not open to it | Action request in the wrong state |
| 409 | Published bulletins are immutable; compose a new one | — |
| 409 | This webhook is paused; resume it to send a test event | Send a test event |
| 409 | The coach is paused by the {Intel cell} | The organization's label |
| 409 | The coach is still answering your last question; ask again once it has answered | A person's next question while their last is still queued (5) |
| 409 | The board is closed; the coach answers only on an open board | @coach or a rewrite on a closed or merged board |
| 409 | The plain-language rewrite needs a model; this organization's model policy is off | A rewrite when no model can be asked: the policy is `off`, or `local` with no local model (5) |
| 409 | <code> is already on <n> reports; a team's code can't change once it has filed a report | — |
| 410 | This evidence was tombstoned; only its hash and audit trail remain | Download |
| 410 | The evidence file is missing from storage; ask an administrator to restore it | Download of evidence whose stored object is gone (4.9) |
| 413 | Files are limited to <n> MB | — |
| 413 | The request is larger than the <n> MB the server accepts. | Any request body over `max_request_mb` |
| 413 | The ATT&CK bundle is larger than the <n> MB the server accepts; import it on the server with bluemeld import-attack instead. | An ATT&CK import over `max_attack_import_mb` |
| 415 | The request's content type is not one this address takes | — |
| 422 | The file could not be read as CSV: <reason>. | A CSV import the csv module can't read (a cell over 131,072 characters) |
| 422 | A title is the only required field | New board |
| 422 | A return needs feedback or at least one question | — |
| 422 | A waiver needs a reason | — |
| 422 | This item cannot be waived | Management text, TLP, change note |
| 422 | Pick the technique: a TTP report cannot be submitted without one | Waiving "Pick the ATT&CK technique" |
| 422 | Systems are identified by IP addresses, host names, domains, or MAC addresses | — |
| 422 | Pick an action from the catalog | — |
| 422 | Say what you checked / Say where you checked / Say why the check couldn't be run / Say what stopped the check / Only a check that couldn't be run has a reason | A check (4.24) |
| 422 | The time span searched can't start in the future / … can't end in the future / … ends before it starts | A check's or a query's time span (4.24) |
| 422 | The link to the search must be an http or https address | A query's link (4.24) |
| 422 | The link to the search can have at most 2,000 characters | A query's link, once trimmed (4.24) |
| 422 | A check records a search that found nothing, so no events are made from it | Make events or an event from a check (4.24) |
| 422 | A TTP report can't cite a check: it records a search that found nothing | A new TTP report naming a check (4.24) |
| 422 | Give the search you ran: the time span and the link belong to its query card | Add findings with a span or link but no query (4.23) |
| 422 | Only a query card records the time span and the link of its search | Search details on another kind of card |
| 422 | Local accounts can't be turned off: SSO (OIDC) is not configured on this server, so nobody could sign in, including you | Admin turning local accounts off without OIDC |
| 422 | <type> is not an observable type in this organization | Includes custom types of another organization |
| 422 | Field <key>: <type> is not an observable type in this organization | A template field naming another organization's custom type, or no type at all |
| 422 | A password needs at least 12 characters | A new password (6.4) |
| 422 | That password is on a list of common passwords; choose another | A new password (6.4) |
| 422 | The file is not valid JSON (line <n>, column <n>) | An IOC or ATT&CK file that is not JSON |
| 422 | The file is not UTF-8 text | A file read as text that is not UTF-8 |
| 422 | A value in the request could not be read; check it and send it again | Any other `ValueError` that reaches the edge (a parser's or a library's); BlueMeld's own (`InputError`) gives its sentence |
| 422 | (a list of errors, each `msg` a sentence: `The field "<name>" is required`; "The request body is not valid JSON" for a JSON body that doesn't parse) | A body or parameter of the wrong shape |
| 429 | The coach is rate limited on this board; try again in a few minutes | — |
| 429 | You have used your model allowance (<n> coach answers in this hour); the plain-language rewrite needs a model, so try again later | A rewrite past the person's allowance ("in the last 24 hours" for the day's, 5) |
| 429 | Too many failed sign-ins; try again in <n> minutes | Sign-in throttled (6.3), with `Retry-After` |
| 429 | Too many failed attempts with these credentials; try again in <n> minutes | Client credentials throttled (6.3), with `Retry-After` |
| 500 | Stored evidence failed its integrity check; the event has been audited | Hash mismatch |
| 502 | The identity provider is not answering properly; try again later | SSO: the provider can't be reached or answers nonsense |
| 503 | The standalone replay player is not built; run the frontend build | HTML export; the close-out package when a version needs its replay (4.17) |
| 503 | Other pictures are being saved just now; try again in a moment. | `POST /me/picture` while two other uploads have been decoding for 10 s (4.26) |
| 503 | The database is not answering; try again in a moment | Any request while the database can't be reached (it is restarting, say), with `Retry-After: 5`. It fails at once (opening a connection gives up after `database_connect_timeout_seconds`, 10). The API description does not declare it. |

<!-- src: all routers; backend/bluemeld/app.py and backend/bluemeld/core/request_errors.py for the ValueError, validation and status-phrase handlers; backend/bluemeld/db.py (`database_unavailable`) for the database being unavailable; backend/bluemeld/api_errors.py for the declared errors; backend/bluemeld/environment/rows.py for environment rows; backend/bluemeld/environment/mapping.py (`is_blue_space`, `stored_subnet_band`, `served_map_document`) and backend/bluemeld/environment/views.py (`env_row_out`) for a subnet's `is_blue`; backend/bluemeld/environment/map_layout.py (`column_layout`), backend/bluemeld/environment/map_world.py (`default_world`) and backend/bluemeld/environment/mapping.py (`world_of`, `served_map_document`) for a map's `world`; backend/bluemeld/environment/map_world.py (`cropped`, `share_of_column`) and backend/bluemeld/core/unique.py (`upsert`) for a version replay's world and saved map positions; backend/bluemeld/core/stored_text.py for text the database cannot hold -->

---

## 7. Sign-in and the shared shell

Every area (investigator, Intel, Management, Gold, Admin) shares the sign-in page, the access check, the header, toasts, live updates and the dialog behaviour described here. Each area's own navigation is in its part.

### Login and app picker — `/` and `/?next=<path>`

**Who:** Anyone. The page is served for `/` and for any path that does not belong to a bundle.

**Purpose:** Sign in with a local account or SSO, then pick an area (app) to open.

**Layout:** One centred card. Before sign-in: logo, **BlueMeld**, the tagline "Investigations, reviews, and reports in one place.", the form, and (on localhost only) a demo-accounts disclosure. After sign-in, when the user has more than one area: a picker card.

**Interactions:**
- **Organization** text field (placeholder "organization slug"). Shown only when the server has more than one organization (`/v1/auth/config` `multi_org`). Optional. A slug that does not exist gives "The email or password is wrong".
- **Email** field. Required, browser email validation, focused on load.
- **Password** field. Required.
- **Sign in** button (submits the form; Enter in any field also submits). While the request runs the label is **Signing in…** and the button is disabled; a second submit (Enter again) sends nothing. Errors show in a red callout above the button:
  - "The email or password is wrong" (401; also for an inactive user, an unknown organization slug, or an organization with local accounts turned off).
  - "Too many failed sign-ins; try again in <n> minutes" (429, after 10 failures in 15 minutes for the email or from the address; 6.3).
- After a successful sign-in:
  - The browser goes to `next` if it is a same-site path (starts with `/`, not `//`) whose first segment is an area the user may open (`app`, `intel`, `management`, `gold`, `admin`).
  - Otherwise a user with one area goes to it; with several, the picker card replaces the form; with none, the card says "Your account has no areas to open yet. Ask an administrator to add you to a {workspace} or to give you a role." (the label in lower case).
- **Sign in with SSO** link. Shown only when OIDC is configured. Navigates to `/v1/auth/oidc/start`, which redirects to the identity provider and gives the browser the sign-in's state in an HttpOnly cookie (`bluemeld_oidc_state`, path `/v1/auth/oidc`, 10 minutes). On return the server checks the state against that cookie, so only the browser that started a sign-in can finish it (a link back from the provider opened in another browser gets "The sign-in expired; start again"), sets the session, clears the state cookie and redirects to `/`. A first SSO sign-in links the BlueMeld account with the same email unless the provider says the email is unverified (`email_verified: false`). Cookies are Secure when `cookie_secure` is set or the request came over HTTPS. Failures are plain JSON error pages from the server: "The sign-in expired; start again" (400), "The identity provider refused the sign-in" (401), "The identity provider's answer could not be verified; start again" (401: the ID token fails a check: signature, audience, issuer, expiry, nonce, or no subject), "The identity provider is not answering properly; try again later" (502: discovery, the token endpoint or the signing keys can't be reached or answer nonsense), "No organization is set up for this sign-in; ask an administrator" (403), "Your account has not been provisioned in BlueMeld; ask an administrator" (403). `/v1/auth/oidc/start` on a server without OIDC is 404 "Single sign-on (OIDC) is not set up on this server".
- **Demo accounts (password: bluemeld)** disclosure. Shown only when the host is `localhost` or `127.0.0.1`. Ten buttons (email plus role, e.g. "lee@demo.test Lead, Blue team 1"). A click fills Email and Password; it does not submit.
- Picker card: "Welcome, {name}", the organization name, and one link per area the user has:
  - **{Workspaces}** "Work your boards" → `/app/`
  - **{Intel cell}** "Vet, enrich, forward" → `/intel/`
  - **{Management}** "Read, decide, replay" → `/management/`
  - **{Gold team}** "Assistance and tasks" → `/gold/`
  - **Admin** "Users, pipeline, integrations" → `/admin/`
  - **Sign out** (under the links, and on the "no areas" card): posts `/v1/auth/logout`, ends the live-update stream in every tab, and shows the sign-in form again with the password cleared.

**States:**
- Already signed in on page load: the same rule as after sign-in. An allowed `?next=` wins whatever the number of areas; else one area redirects straight to it (location replace), several show the picker, none shows the "no areas" card.
- The stored theme (light, dark, system) is applied; there is no theme control on this page.
- If the sign-in options (`/v1/auth/config`) fail to load, the form offers password sign-in only, and a warning callout above it says "Single sign-on options could not be loaded ({reason}). You can still sign in with your password." with **Try again**, which loads the options again (and shows **Sign in with SSO** and **Organization** if the server has them).

**Live updates:** None.

Sessions last 12 hours by default. Any API call that returns 401 anywhere in the app sends the browser to `/?next=<current path and query>` (not the sign-in call itself, and not on the sign-in page).

<!-- src: login/Login.tsx, login/SignInForm.tsx, login/useSignIn.ts, login/AreaPicker.tsx, login/DemoAccounts.tsx, login/destination.ts, shared/api.ts, shared/auth.tsx, backend core/router_auth.py, core/principal.py, app.py -->

### Access check and loading — every bundle root (`/app/`, `/intel/`, `/management/`, `/gold/`, `/admin/`)

- **Who:** any signed-in user.
- **Purpose:** Load the user (`/v1/me`), check they may open this area, and provide the user, labels, and data cache to the screens.
- **Behaviour:**
  - The stored theme is applied before anything renders.
  - While loading, the screen shows a spinner and "Loading…".
  - A non-401 failure shows "Could not load your account" with the message and **Try again**, which loads `/v1/me` again.
  - A 401 sends the browser to `/?next={current path and query}`. The login bundle returns the user there after sign-in (or at once, if they are still signed in), if they have access to that area.
  - A user whose `apps` list does not include this area is sent (location replace) to their first area, and "You do not have access to this area." shows meanwhile. A user with no areas stays on that message.
  - Areas by role:
    - workspace member → `/app/`
    - Intel or Intel lead → `/intel/`
    - Management → `/management/`
    - Gold or any executor group → `/gold/`
    - Admin → `/admin/`
  - The session cookie lasts 12 hours by default. Each write sends the CSRF token from `/v1/me`; a missing or wrong token returns 403 "The request's CSRF token is missing or out of date; reload the page and try again".
  - Queries refetch when the window regains focus (5 s stale time). They retry twice, except on 4xx errors.
  - A screen that fails to render shows the page error panel instead of a blank area: "Something went wrong on this page", the error's message, **Try again** and **Reload the page**. Moving to another path clears it.

<!-- src: shared/auth.tsx (AppRoot, APP_PATHS, APP_NAMES), shared/api.ts, shared/theme.ts, shared/ui/ErrorBoundary.tsx, shared/ui/LoadError.tsx, login/destination.ts, login/useSignIn.ts (next handling); backend core/router_me.py (me), core/me.py (me_dict, apps_for), core/principal.py, config.py -->

### Header (top bar) — every screen

- **Who:** everyone. The area switcher is hidden for users with a single area.
- **Purpose:** Identity, navigation, and global controls.
- **Layout, left to right:**
  - The brand (logo, "BlueMeld", and the area name). Below 720 px wide, the area name is hidden.
  - The area's nav links with count badges, taking the room up to the controls: as many as fit, in order, the open page's link always among them (it takes the last place when it would not fit in order). The rest go under **More** at the end, a button named for them (`More: Environment, ATT&CK`) that carries their counts, whose menu lists them. The links never scroll and none is cut off; they fold again when the window's width changes.
  - Any controls the area adds, then the live indicator, the area switcher, the theme button, and the user menu.
- **Interactions:**
  - **Brand:** a link to the area's root, with a full page load. The area name is:
    - `{workspaces}` for the investigator area
    - `{intel_cell}`
    - `{management}`
    - `{gold}`
    - **Admin**
  - **Nav links:** the active link is highlighted. Count badges show when above 0.
    - Matching is by path prefix, except for the root items that match exactly. So detail pages under another path, such as `/management/v/:id` or `/gold/b/:id`, highlight no item.
  - **Live indicator** (Wi-Fi icon):
    - Tooltip "Live updates connected", or "Live updates reconnecting; polling meanwhile" with an amber crossed-out icon.
    - It shows connected when the page subscribes to nothing (for example Admin).
    - It is not clickable.
  - **Area switcher** (grid icon, tooltip "Switch area"): shown when the user has more than one area. A menu headed "Switch to" lists each area by name, with "(here)" on the current one. Choosing one is a full page load.
  - **Theme button** (tooltip "Theme: {system|dark|light}"):
    - It cycles system → dark → light → system.
    - The icon is a monitor, moon, or sun.
    - The choice is stored in this browser's local storage (`bluemeld.theme`) and applies to every area.
  - **User menu** (avatar ▾):
    - Name, email, "Clearance" with the user's TLP, and the organization name.
    - **Show advanced tools** (a switch, on or off): the person's own choice, saved for them on the server (`PATCH /v1/me`, 1.1), so it follows them to every browser. A new person starts with it off. The switch shows the new choice at once, then reloads the person so every screen follows it; quick toggles save one at a time, the last choice winning; a failed save is a toast and the switch goes back. Its tooltip says what it folds away. Off gives the simpler board (Part 9, "Show advanced tools") and hides the key hints on buttons in every area; every key still works. The board's More menu offers the same switch.
    - **Profile picture…** opens a dialog titled **Profile picture**: the person's avatar at 96 px, the hint "Shown instead of your initials wherever your name appears. A PNG, JPEG, WebP or GIF image of up to 5 MB, cropped to a square.", **Choose a picture…** and, while they have one, **Remove picture** (4.26). Choosing a file uploads it at once; the button reads **Uploading…** meanwhile. On success the person is reloaded, so every avatar of theirs on the page follows, and the toast reads "Profile picture updated" or "Profile picture removed". A refused file or a failed removal shows the reason in the dialog, under the buttons, and the picture stays as it was. The dialog's × (or Escape) closes it.
    - **Sign out:** posts `/v1/auth/logout`, which deletes the session and is audited as `auth.logout`. The browser always goes to `/`, even if the call fails.
  - Menus close on an outside click or Escape.
- **Archived incident:** while the organization is archived (2.20), a strip under the top bar reads "Archived {date and time}: this incident is read-only", in every area.

<!-- src: shared/shell.tsx, shared/TopNav.tsx, shared/ui/tabFit.ts, shared/ProfilePictureDialog.tsx, shared/ArchivedBanner.tsx, shared/AdvancedToolsSwitch.tsx, shared/useAdvancedTools.ts, shared/ui/KeyHint.tsx, shared/auth.tsx (logout), shared/theme.ts, shared/ui/Menu.tsx, shared/ui/Avatar.tsx, shared/ui/Tlp.tsx, shared/styles/components-content.css (@media 720px) -->

### Toasts — every screen

- Up to 4 toasts show at once; the oldest drops off.
- Normal toasts last 3 s. Error toasts are red and last 6 s.
- The region is a polite live region for screen readers.
- Error text comes from the server's `detail`:
  - a string;
  - an object's `message`;
  - validation lists joined with "; ";
  - otherwise "Request failed (status)";
  - or the HTTP status text when the body is not JSON. For example, an unhandled 500 shows "Internal Server Error".
  - A request that never reached the server shows the browser's own message (such as "Failed to fetch").

<!-- src: shared/toast.tsx, shared/api.ts (errorText) -->

### Relative times — every screen

- A time under 45 seconds ago reads "just now", as does one less than 45 seconds ahead (a fast clock).
- Under an hour it reads in minutes ("5m ago"), under a day in hours ("3h ago"), and under two weeks in days ("3d ago"), each rounded to the nearest unit.
- From two weeks back, and for a time 45 seconds or more ahead, the date and time show instead. A missing time reads "—".

<!-- src: shared/format.ts (ago) -->

### Live updates (SSE) — every screen that subscribes

- All the BlueMeld tabs of one browser share one `EventSource`, on `/v1/stream?topics=…`, with the union of the topics of every tab's mounted subscribers. One tab holds it and passes on to the other tabs each message, whether the stream is live, and each refetch after a drop; each tab hands a message only to its own subscribers for that topic. When the union changes (a tab opens, closes, or moves to another screen), the stream reconnects with the new set, at most once every 100 ms. A tab that takes the stream over waits 300 ms for every tab's topics before it connects.
- When the tab holding the stream closes, another tab takes it over and every tab refetches once, since what was published in between is not replayed. Over HTTPS or on localhost the browser chooses that tab (a Web Lock). Over plain HTTP on any other host name there are no Web Locks, so the tabs agree among themselves: a new tab waits up to 250 ms for an answer before it holds the stream itself, and a tab that holds it and stops answering (one that crashed) is replaced within about 7 s.
- A browser without BroadcastChannel gives each page a stream of its own.
- The server drops topics the user may not read:
  - `inv:{id}` needs read access to the board (Management through the live-view rule).
  - `mgmt` needs Management or Intel.
  - `gold` needs the Gold role or an executor group.
  - `intel` needs Intel.
- A message reaches a subscriber only if its TLP (when it has one) is within the user's clearance. Intel and API clients are cleared for RED.
- When the stream drops (a network error, a server restart, or the server ending it), every tab shows itself disconnected, and the stream is retried after 3 s, then after 6, 12 and 24 s, and every 30 s after that; once it says hello again, the next drop waits 3 s again. While disconnected, each subscribing screen in every tab polls its queries every 20 s. Once the stream is back after a drop, each subscribing screen in every tab refetches once: what was published meanwhile is not replayed.
- Signing out (the user menu, or Sign out on the sign-in page) ends the stream in every tab at once, not at the server's next check (4.19). The other tabs show live updates disconnected and poll, and their next request finds the session gone and goes to the sign-in page. A tab's topics count again once its screen changes, or when a page loads after signing back in.
- A malformed message is dropped. A subscriber that fails on a message doesn't keep it from the others; its error is logged to the browser console.
- A slow consumer whose queue overflows (1,000 messages) has its stream ended by the server, so it reconnects and refetches. The server also ends a stream whose caller signed out, lost a topic, or changed clearance (4.19); the reconnect asks again for the topics the user may follow now.

<!-- src: shared/live.ts, shared/liveHub.ts, shared/liveStream.ts, shared/liveElection.ts; backend integrations/routes/live.py (stream), integrations/topics.py (allowed_topics), realtime.py -->

### Teams and team badges — Management, Gold, Intel

- `/v1/teams` returns each team's name, code, and colour slot (creation order, 8 colours that repeat). It is cached for 5 minutes.
- Management, Intel, Gold, and Admin users receive every team; others receive only their own.
- A team badge is a solid pill in the team's colour with the team name. Hovering shows "{name}: team code {CODE}, on every report key ({CODE}-T1, {CODE}-T2, …)". While teams load, it shows a plain grey name.

<!-- src: shared/teams.tsx, shared/palettes.ts (TEAM_PALETTE); backend boards/routes/workspaces.py (list_teams), core/teams.py -->

### Dialogs and drawers

- **Modal:**
  - Rendered on top of the page.
  - Named by its title, so a screen reader announces it (`aria-labelledby` on the heading).
  - Escape closes it. Escape is caught first, so it does not reach other handlers.
  - A mouse-down on the backdrop closes it; so does the **Close** (X) button.
  - On open, focus moves to the first input, textarea, select, or `[autofocus]` element, unless the caller turns this off (the Secret dialog does). A modal with none of them (a confirmation without a text box) takes the focus itself, unless its content already gave it to one of its controls, so a key no longer reaches the page behind it.
  - On close (Escape, the Close button, the backdrop, or the caller), the focus goes back to what had it when the modal opened, usually the button that opened it, if that is still on the page and the focus would otherwise be lost (still in the modal, or on the page itself). A caller that moved the focus elsewhere meanwhile keeps it there.
  - Wide modals exist.
  - No modal warns about unsaved input.
- **Confirm dialog:**
  - **Cancel** and a confirm button (**Confirm** unless the caller names it; primary, or red when dangerous). The confirm button is busy while the action runs.
  - It may have a text box: a required one disables the confirm button until text is typed; an optional one may stay empty.
  - The dialog closes only after the action succeeds. A failure keeps it open and shows the error in a red callout under the text.
- **Menu:** a dropdown anchored to its trigger. It closes on an outside mouse-down or Escape; Escape pressed on one of its items gives the focus back to the trigger. A menu whose trigger sits in a pane or table that scrolls, or at the bottom of the window (a value's other boards, Intel's **Canned questions**), opens over the page instead, under its trigger from its left edge (above it when there is no room below), at least 8 px inside the window, and also closes on a scroll outside it that moves its trigger, or a resize of the window (a scroll that leaves the trigger in place, as when the browser holds the page steady while a live update grows something above, keeps it open); Tab still goes from the trigger to its items.
- **A list to tick** (several of the requirements, or of a plan's hypotheses): checkboxes in a box of a set height that scrolls, under headings when the items have them, with "N of N chosen" / "None chosen" beside its name. Above seven items, what was ticked when it opened comes first, under **Chosen** (the rest under their own headings, or **Others**), and stays there while it is changed, and a box on top filters them ("N of N shown" beside the count; "Nothing matches “{text}”."); Escape in it empties it first. In a dialog, the list gives up height before the dialog scrolls.
- **Escape** goes to the topmost open layer only, in the order they opened: a menu, a picker's open list, the type finder, a glossary term's explanation, a dialog, the system drawer, a replay overlay or player. One press never closes two, and it doesn't also reach the page's shortcuts (for example the board's Escape) while any of them is open.

<!-- src: shared/ui/Modal.tsx, shared/ui/Confirm.tsx, shared/ui/Menu.tsx, shared/ui/FilterChecklist.tsx, shared/styles/components-checklist.css, shared/ui/tipPlacement.ts, shared/ui/escapeLayer.ts, shared/ui/hotkeys.ts -->

### Glossary terms — wherever a screen explains one of BlueMeld's words

- **Purpose:** Explain BlueMeld's own words where they appear, without renaming them. The board uses them most (Part 9), and the board's keyboard help lists them all under **Glossary**.
- **Terms.** Each has a plain meaning (one sentence) and a longer explanation (two or three sentences: what it is in BlueMeld, and how it differs from its neighbours), written with the organization's display labels, or the defaults where a label is empty. The plain meanings:

  | Term | Plain meaning |
  |---|---|
  | **Observable** | A value you found and tagged on the board, such as an IP address, a domain, a file hash or an account. |
  | **IOC** | An indicator of compromise: an observable that points to the attacker, worth blocking or hunting for. |
  | **IOC candidate** | An observable the team flagged as an IOC, waiting for the {Intel cell} to confirm it. |
  | **Evidence** | A file or text kept exactly as it arrived, so anyone can check later that it was never changed. |
  | **Check** | A search that found nothing, or that couldn't be run, kept so that nobody runs it again. |
  | **Event** | One thing that happened at a known time, such as a sign-in, a connection or a program starting. |
  | **TTP report** | A report of one technique the attacker used, once: where, when, and the proof. |
  | **Technique** | How the attacker did something, such as T1566 Phishing, as named in MITRE ATT&CK, the public catalog of attacker techniques. |
  | **Tactic** | The attacker's goal at that step, such as Initial Access or Lateral Movement. |
  | **Hypothesis** | Your best guess at what is happening, written down so the team can test it. |
  | **Assessment** | Your judgement of what the adversary is doing and why you believe it; low, medium or high says how sure you are. |
  | **Plan** | Your team's first page: what it thinks is happening, what it knows, and what it is asked to find out. |
  | **Working theory** | The team's account of the whole incident so far, kept up to date as the answers come in. |
  | **Requirement** | Something {Management} needs to know about the incident, such as whether data is leaving the network. |
  | **Technical summary** | The team's own account of the investigation, for the team, the {Intel cell} and the coach (BlueMeld's assistant). |
  | **Summary for {Management}** | The plain-language summary {Management} reads on its view of the board. |
  | **System** | A machine or service on a network: a laptop, a server, a firewall, or an attacker's server. |
  | **Blue space** | Your own network: the systems your team defends. |
  | **Grey space** | Systems outside your network that aren't known to be hostile, such as a public website or a cloud service. |
  | **Red space** | The attacker's systems, such as the server their malware reports to, or a phishing site. |
  | **Subnet** | A range of addresses, such as 10.4.3.0/24, that one part of a network uses. |
  | **Adjacent board** | Another board of your team that shares a system or an observable with this one. |
  | **Consolidate** | Merge a duplicate board into another one, moving all its work across. |
  | **Peek** | See only what another board shares with this one, without leaving your board. |
  | **Hop** | Go to an adjacent board; Alt+← brings you back. |
  | **TLP** | A marking, from the Traffic Light Protocol, that says how widely a report may be shared. |
  | **Version** | The frozen copy of a TTP report that {Management} reads and decides on. |
  | **Gap** | Something the technique's template asks for that the report doesn't have yet. |
  | **Waiver** | A reason why a required item doesn't apply to this report, so it no longer blocks Submit. |
  | **Completeness** | How much of what the technique's template requires the report already has. |
  | **Action request** | A request to act on a system or a value, such as isolating a host or blocking an address. |
  | **{Bulletin}** | A release from the {Intel cell} to the teams, with indicators, techniques and advice. |
  | **COP** | The common operating picture: the organization's network map, built by the {Intel cell}. |
  | **{Intel cell}** | The threat-intelligence analysts who review every TTP report before it goes further. |
  | **{Management}** | The leaders who read the finished TTP reports and decide on them. |
  | **{Gold}** | The tool specialists who answer platform questions and carry out approved actions. |

  The longer explanations are in `frontend/src/shared/glossary.ts`.
- **A term in running text** (a section title, a hint line, an empty state) has a dotted underline. It is a button named by its words.
- **Interactions:**
  - The explanation (the term, its plain meaning, then the longer explanation) opens 300 ms after the mouse rests on the term, at once when the term takes the keyboard focus, and at once on a click. On a touch screen a tap opens it and a second tap closes it; Enter toggles it too.
  - It closes when the mouse leaves the term and the explanation (after 120 ms, so the mouse can move onto it), on blur, on a press anywhere else, and on Escape. Escape closes only the explanation, not the dialog or menu it sits in.
  - While it is open, the term is described by it (`role="tooltip"`, `aria-describedby`).
  - It floats over the page, so nothing moves: under the term (above it when there is no room below), at least 8 px inside the viewport, and it follows the term when the page scrolls.
- **A control that already does something** (a side pane tab, a quick-bar button, a tag-menu row) explains its term the same way on hover and focus, without the underline or the click: beside it for a quick-bar button or a tag-menu row, under it for a tab. Such a control has no browser tooltip (`title`) beside it; a quick-bar button's label and key head its explanation instead, and its accessible name is unchanged.
- **Empty states** that name a term open with it and its plain meaning ("Event: one thing that happened…"), then say how the thing fills, then offer the next thing to do, only to someone who can do it.

<!-- src: shared/glossary.ts, shared/ui/Term.tsx, shared/ui/useTermTip.tsx, shared/ui/tipPlacement.ts, shared/ui/Tabs.tsx, shared/ui/Empty.tsx, shared/styles/components-content.css -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| Esc | Any modal | Close |
| Esc | Any open menu | Close |
| Enter / Space | Focused button or link | Native activation |

The shared `useHotkeys` helper is used only by the investigator bundle (the board and the workspace view). It ignores keys with Ctrl or Cmd held, keys while a modal is open, an Escape while a menu, picker, drawer or player is open, and keys while typing (in a text field, text area, select or editable text; a checkbox or button doesn't count) unless Alt is held.

<!-- src: shared/ui/Modal.tsx, shared/ui/Menu.tsx, shared/ui/hotkeys.ts (useHotkeys, isTyping) -->

---

## 8. Investigator app: workspace, maps and environment

This part covers the investigation space (list, mind map, network map), the Environment, Bulletins and ATT&CK pages, the system panel, COP import, and the replay players (in-app and the standalone exported file). The investigation board itself (`/app/w/:wsId/i/:invId`) is in Part 9.

Conventions used below:
- "Member" means a user with the `investigator` or `lead` role in the workspace. The two roles behave the same on every screen in this part, except where a lead is called out.
- This part writes display labels by their default wording, for example `{Intel cell}` and `{Bulletins}`, and lower-cases them where the code does.
- "Error toast" means the server's error text is shown as a toast.
- A button that changes something sends one request at a time. It spins, or is disabled, from the click until the data it changes has reloaded (the chart, the system, the list), so a second click before the screen shows the change sends nothing: no second job, question, link or pin reset, and no 404 or 409 for a repeated removal. This holds for the mind map's campaign buttons (**Draft a theory from the boards**, **Redraft**, **Use as our theory**, **Close campaign** / **Reopen campaign**), **Release N pins**, suggested links' **Tag it and link** and **Dismiss**, returned questions' **Add**, the question cards' actions, and the system panel's **Undo merge**, host **Clear**, **Make it automatic**, **Save**, and identifier removal.

### Investigator entry and redirects — `/app/`, `/app/i/:invId`, `/app/<anything else>`

**Who:** Workspace members.

**Purpose:** Land the user in a workspace, and turn short board links into full ones.

**Interactions:**
- `/app/` (and any unknown `/app/…` path) opens the last workspace this browser visited, or else the first workspace the user belongs to (alphabetical), at its plan (`/app/w/{id}/plan`): a team's plan is its first page.
- `/app/i/:invId` looks the investigation up and replaces the URL with `/app/w/{its workspace}/i/{id}`, keeping the query string (`?ttp=`, `?system=`). Links from other areas and notifications use this form.

**States:**
- No workspace membership: "You are not a member of any {workspace} yet."
- `/app/i/:invId` while loading: "Opening…". Unknown or invisible investigation (404): "Investigation not found." Any other failure: "Could not open the investigation" with the reason and **Try again**.

<!-- src: investigator/main.tsx, investigator/Entry.tsx -->

### Workspace frame — `/app/w/:wsId/…`

**Who:** Members of that workspace. Any other workspace id shows "That {workspace} is not available to you." with the label in lower case ("That blue team is not available to you."; the id is still remembered as "last visited"; the next visit to `/app/` falls back to the first workspace).

**Purpose:** The frame around every workspace page: workspace switcher, section navigation, the COP release banner, and the system panel.

**Layout:** Top bar (above) with the workspace switcher after the brand and six navigation links; under the bar, the COP release banner (when there is one), then the page.

**Interactions:**
- Workspace switcher. With one workspace it is a plain badge with the workspace name. With several it is a button "{workspace name} ▾" that opens a menu headed **{Workspaces}** listing every workspace with the user's roles in it (e.g. "Blue team 1 lead"). Choosing one goes to that workspace's plan.
- Navigation links:
  - **Plan** → `/app/w/:wsId/plan`.
  - **{Investigations}** → `/app/w/:wsId` (active only on that exact page, not on a board).
  - **Environment** → `/app/w/:wsId/environment`.
  - **{Bulletins}** → `/app/w/:wsId/bulletins`, with a count badge of bulletins this browser has not seen yet (hidden when zero).
  - **ATT&CK** → `/app/w/:wsId/attack` (also active on technique pages).
  - **Actor briefs** → `/app/w/:wsId/briefs`.
- `?system=<id>` on any workspace URL opens the system panel over the page (see Dialogs and drawers). The workspace is remembered in this browser as the last one visited.

**Live updates:** The frame subscribes to the workspace topic `ws:{wsId}` and, on any message there (debounced 150 ms):
- re-fetches the investigation list and the workspace's TTP reports;
- re-fetches bulletins and COP releases, except for a card posted or edited on a board (an `investigation` message whose `what` is `card`), which changes neither;
- re-fetches the link chart (current and any "as of" date), questions and returned questions, except for the user's own pin saves;
- re-fetches systems, open system panels and their events, the network map, merge suggestions, the Environment, subnets and COP diffs, except for the user's own map-position saves, for chart, pin and question messages, and for a card posted or edited on a board.

A `requirements` message re-fetches only the requirements (What {Management} needs to know on the List view and the Plan, and the **Requirement** choice when asking a question), a `plan` message only the Plan's working theory and what we know, and a `briefs` message (an actor brief shared with the teams) only the Actor briefs page; neither re-fetches any of the above.

<!-- src: investigator/WorkspaceLayout.tsx, investigator/data.ts, investigator/bulletinsSeen.ts, backend core/me.py (workspaces) -->

### COP release banner — top of every workspace page

**Who:** Members. Shown only when a Common Operating Picture release delivered to this workspace, within the member's TLP clearance, needs attention.

**Purpose:** Prompt the team to import a new or changed COP release from the {Intel cell}.

**Layout:** One strip: cloud icon, "**COP release v{n} available:** {summary} · {title}" (the title is hidden on narrow screens), **Review and import**, and a dismiss X.

**Interactions:**
- The banner shows the newest release (in release-number order) that was never imported, or whose import would add or change systems, and that has not been dismissed. The summary reads "3 new, 1 changed", "not imported yet", or "nothing new; not imported yet".
- **Review and import** opens the COP import dialog for that release (see Dialogs and drawers).
- Dismiss X (tooltip **Dismiss for now**) hides it for this browser tab session. It comes back in a new session, or when the release's new/changed counts change.

**Live updates:** Appears or updates as soon as the {Intel cell} releases to the workspace or an import changes the counts.

<!-- src: investigator/cop/CopNotice.tsx, investigator/cop/releases.ts, backend cop/router.py (team_releases) -->

### Investigation space switcher — `/app/w/:wsId` (`?view=mindmap`, `?view=map`)

**Who:** Members.

**Purpose:** One page with three views of the team's work: what we are working on (List), what connects to what (Mind map), where it is happening (Network map).

**Layout:** A bar with a three-way segmented control and the **New {investigation}** button; the chosen view fills the rest.

**Interactions:**
- Segmented control **List** / **Mind map** / **Network map**. Sets `?view=` (removed for List) without adding a history entry. A `?view=` it doesn't know shows the list.
- With advanced tools hidden (Part 9, "Show advanced tools"), the control offers **List** and **Network map**, and **More views** beside it opens a menu with **Mind map**. While the mind map is open it shows in the control, marked, and **More views** goes away. Key 2 still opens it.
- Keys 1, 2, 3 switch views; N opens the new-investigation dialog. They work when focus is not in a text field and no modal is open. Alt+1/2/3/N also work while typing (on Windows and Linux). All four are off while a replay is open over the network map (from **Replay**, including its scope bar) or the mind map (a campaign replay), so a key cannot unmount it.
- **New {investigation}** button (shows the key hint N, unless advanced tools are hidden) opens the New investigation dialog.

<!-- src: investigator/space/SpaceView.tsx, shared/useAdvancedTools.ts, shared/ui/hotkeys.ts (useHotkeys), shared/ui/Seg.tsx, shared/ui/Menu.tsx -->

### List view — `/app/w/:wsId`

**Who:** Members.

**Purpose:** Every investigation in the workspace, filterable, newest activity first (up to 1,000).

**Layout:** A filter row (the status filter on the left, the search on the right), then a table. What {Management} needs to know is on the team's plan, its first page.

**Interactions:**
- Status filter (segmented): **All**, **Draft**, **Open**, **Under review** (tooltip "Has a TTP report with the {Intel cell} or {Management}"), **Returned** (tooltip "Has a TTP report sent back to the team"), **Closed**. Each but All shows a count across all investigations, when it is not zero. Draft, Open and Closed match the investigation's own status. Under review and Returned match investigations with at least one TTP report in that state, whatever the board's status.
- Search field (named **Search**, placeholder "Search title, summary, #"), on the right. Case-insensitive substring of the title, latest hypothesis or summary, or an exact number ("12" or "#12"). Filters as you type.
- **Filters** button beside the search, with a count of the panel's filters in use. It opens a panel that drops from the search (closed by **Done**, Escape, or a press outside it; what was typed stays) holding the labelled fields below, and **Clear filters**. Filters in use show as chips under the row, named **Technique**, **Observable**, **Opened from** and **Opened to** (e.g. "Technique: T1059"), each with an × (aria "Remove the {name} filter") that removes it.
- **Technique** field (placeholder "T1059…"). Keeps investigations with a TTP report whose technique starts with the text (so T1059 matches T1059.001).
- **Host, IP or observable** field, hint "Shows the investigations that hold it." From two characters, 300 ms after typing stops, the server is asked which investigations have a confirmed observable whose value contains the text; only those stay. While it answers, the rows stay as they were and a small spinner shows under the field. A failed lookup shows "Could not filter by that observable" with the error and **Try again**.
- **Opened from** / **Opened to** date fields, side by side and labelled (UTC dates, inclusive).
- Row click, or Enter on a focused row: opens the board.
- Columns:
  - **#** (number).
  - **{Investigation}**: title; a megaphone badge (tooltip "Started from a bulletin"); a red badge with the count of pending action requests (tooltip "Pending action requests"); the latest hypothesis or summary on one line; up to four technique badges and "+N".
  - **Status** pill (Draft, Open, Closed, Merged).
  - **TTP reports**: e.g. "1 returned · 2 draft · 2 in review · 4 accepted" (only the states with reports; "—" when none), tinted amber when any are returned, blue when any are in review, green when all are accepted.
  - **Observables**, **Events**, **Members** (up to four avatars). These three are hidden on narrow screens (720 px or less).
  - **Activity** (relative time, e.g. "3h ago").

**States:**
- Loading: spinner.
- No investigations: "No {investigations} yet", "Each {investigation} is a board where the team collects what it finds, builds a timeline, and reports the techniques it sees. Start one from an alert, an observation or a hypothesis.", and **Start an {investigation}** (primary, key hint N; "a" instead of "an" when the label starts with a consonant), which opens the New investigation dialog, as N does.
- Filters match nothing: "Nothing matches these filters" and "Press N to open one from an observation or a hypothesis.", with no button.
- A failed load shows "Could not load the {investigations}" with the error and **Try again**.
- Merged investigations appear under All with a Merged pill.

**Live updates:** Re-fetched on any workspace message (new boards, edits, TTP report changes).

<!-- src: investigator/space/ListView.tsx, investigator/space/list/ListFilterBar.tsx, investigator/space/list/listFilters.ts, investigator/space/list/InvestigationRow.tsx, investigator/space/list/useInvestigationsByValue.ts, investigator/data.ts, backend boards/routes/workspaces.py (list_investigations), boards/views.py (list_rows) -->

### New investigation dialog — from the investigation space (N or the button)

**Who:** Members.

**Purpose:** Open a board with as little as a title, and warn about likely duplicate work first.

**Layout:** Modal "New {investigation}". Left: origin switch and fields. When matches are found the modal widens and a right column "This looks like existing work" lists them. Footer: hint, **Cancel**, **Create** (or **Create anyway**).

**Interactions:**
- Origin switch **From an observation** / **From a hypothesis** (default observation).
- **Title** field (focused). Placeholder changes with the origin ("e.g. Finance workstation beaconing to an unknown host" / "e.g. Hunting for Kerberoasting from workstations"). Enter (without Shift) creates.
- **Hypothesis** field, only for "From a hypothesis", hint "What you think is happening, or what you want to hunt for." If left empty, the title is used as the hypothesis. A hypothesis typed there is not sent once the switch is back on "From an observation".
- **Paste what you have (optional)** monospace text area (placeholder "2026-10-05T14:31:07Z WKS-FIN-07 → 203.0.113.44:443 …"), hint "Alert text, log lines, indicators. It becomes the first card; observables are picked out as chips." It grows with its content from 4 to 12 rows.
- Deconfliction runs 450 ms after typing stops, once the title has at least 4 characters or the pasted text at least 6 (trimmed). It sends the title, the hypothesis (hypothesis origin only) and the pasted text. Observables are extracted from all three and matched exactly (observables marked common are left out); the title and hypothesis are also compared by trigram similarity (35% or more) with each board's title and summary. Up to five matches among the workspace's draft, open and closed boards, best first: the most shared values, then the most similar text, then the newest board. Errors are ignored (advisory only): the last answer stays. An answer for text that has changed since the check was sent is dropped. While matches are listed, a small spinner shows next to their heading while a check runs.
- Each match shows "#n", the title, the status pill, and why it matched: "shares {up to four values} +N" when it shares values, and "text N% similar" when its text is similar (joined by "·" when both), with two buttons:
  - **Join #n**: closes the dialog and opens that board. Any pasted text (first 1,800 characters) is placed in the board's composer, not posted.
  - **Create and link as related**: creates the new board linked "related" to that one. Disabled without a title.
- **Create** / **Create anyway** (the label changes when matches exist): disabled without a title; shows a spinner while saving. One create runs at a time: a second Enter or click while it runs does nothing. Creates an open board in this workspace, records the hypothesis (with its hypothesis card), posts the pasted text as a card after it (a log excerpt if it has more than one line, otherwise a note), asks the coach for its opening question, then closes the dialog and opens the new board. Failure: error toast; the dialog stays.
- Footer hint: "Only the title is required. Everything else can land on the board later."
- **Cancel**, Escape, X or a backdrop click closes without saving.

**States:** Server validation: "A title is the only required field" (422) if the title is blank after trimming.

<!-- src: investigator/space/NewInvestigation.tsx, investigator/space/newinvestigation/NewInvestigationFields.tsx, investigator/space/newinvestigation/DeconflictMatches.tsx, investigator/space/newinvestigation/useDeconflict.ts, investigator/space/newinvestigation/useCreateInvestigation.ts, investigator/board/page/usePasteHandoff.ts (?paste), backend boards/routes/workspaces.py (deconflict, create_investigation), boards/deconfliction.py, boards/investigations.py (create_investigation) -->

### Mind map (link chart) — `/app/w/:wsId?view=mindmap`

**Who:** Members. Investigators and leads see the same controls. (The chart API also lets the {Intel cell} read a team's chart, read-only, and name campaigns on it: Part 10.)

**Purpose:** Show what connects the team's boards (shared observables, links people set, suggested links), the candidate campaigns those connections form, the team's theory of each, and the open questions.

**Layout:** A toolbar across the top. Below it, the chart canvas on the left (banners at its top, zoom buttons, legend) and a side panel on the right with two tabs, **Overview**/**Details** and **Questions**.

What is drawn:
- **Boards** (open and closed; drafts and merged boards are left out): a card with "#n", status and the opener's first name, a confidence pill (HIGH/MEDIUM/LOW) when the board has an assessment confidence, the title (27 characters), and the theory line (the board's assessment, else its latest hypothesis, else "No theory written yet"). Closed boards look muted.
- **Shared observables**: a pill with a type tag (IP, DOMAIN, URL, EMAIL, HASH, FILE, ACCOUNT, PROCESS, SUBJECT, REGISTRY or the raw type) and the value (34 characters). Ring colour shows IOC state (red IOC, amber candidate). An observable is drawn when two or more boards on the chart have it confirmed, when it is part of a suggested link, when a question is about it, or when a relation joins it to a value on another board (4.8). Identifiers of blue-space systems, observables marked common, and observables on too many open boards are never drawn.
- **Lines**: board to observable, labelled with how the board saw it ("connection destination", "account used", "in a delivery event", or the tag mark "tagged", "suspected", "derived"); observable to observable relations ("resolves to", "parent of", "contains", "related to"); board to board links set by people ("related", "same campaign"); and dashed suggested links.
- **Groups**: two or more boards connected by any of the above form a group, drawn as a coloured outline with a label chip (campaign name and "confidence · actor? · N boards · closed" ("1 board" for one), or "Unnamed group: name it"). A group named as a campaign takes its suspected threat actor's colour, or one of six campaign colours when it has no suspected actor; an unnamed group has a colour of its own. Each group has an area of its own, which grows with the square root of what it draws, so a big group doesn't spill over its neighbours; the areas are packed in rows, wider than tall, the groups with most boards first (left to right, then down).
- **Collapsed groups**: a stacked card with the name, "N boards · N shared observables" (in the singular for one) and "confidence · collapsed" ("collapsed" for an unnamed group), "confidence · closed" or "closed · new boards joined". While a search finds something folded into it, the card also says "N found inside". A newly collapsed group starts where its members were.
- **The shelf**: what connects to nothing (boards, and observables drawn only for a suggestion or a question) sits in rows under the groups, boards by number and then observables, inside a quiet dashed frame labelled "Not connected yet" and "N boards · N observables" (the observables only when there are some). The rows are as wide as the groups' areas, or square-ish when those are narrower. A board leaves the shelf for its group once it connects.
- **Question badges** on boards, observables and campaigns: the number of open questions, or ✓ when all are answered.
- **NEW** tags (only with "New since my last visit" on) and a small pin dot on pinned nodes.

**Interactions (toolbar):**
- **Find a board, IP, domain, account** search. Dims everything that does not match: a board's number, title or theory; an observable's type or value; a group's name. A number finds that board by its number: "#19" or "19" is board 19, never #190. "#19" matches nothing else, while "19" also matches any text that holds it (an address such as 10.0.0.19); "#" followed by anything else searches the text ("#apt"), and a lone "#" is no search yet. The search looks inside collapsed groups too: a collapsed group holding a match stays bright, and its card says "N found inside". Beside the box: "N matches", "No matches", or "n of N matches" once stepping through them (tooltip, while there are matches, "Enter goes to the next match, Shift+Enter to the one before"). **Enter** goes to the next match and **Shift+Enter** to the one before, round and round: the groups whose name matches first, then boards by number, then observables in the chart's order (whether or not a group folds them, so opening a group never reorders them). Typing starts again from the first. Going to a match selects it and moves the camera to it: a board, an observable or a collapsed group's card is centred (zooming in to 100% when further out), an expanded group is framed whole. A match folded into a collapsed group opens that group first, for this visit (not remembered: it is the viewer's own collapse that this browser remembers, and collapsing or expanding the group by hand takes it back to that); one folded into a closed campaign selects the campaign instead. A match that the view still doesn't draw once its group has opened (a focus hides it) is selected, and the camera stays. Typing alone doesn't move the camera.
- **Suggested links** checkbox (default on, not remembered). Hides the dashed suggestions and the observables drawn only because of them. Suggestions are always off in "as of" mode.
- **Working set** / **Everything** switch (remembered per workspace in this browser; default Working set). The working set leaves out closed boards that link to nothing and have no suggestion, and closed campaigns without new boards.
- **New since my last visit** checkbox. Disabled on the first visit (tooltip "This is your first visit"); otherwise the tooltip gives "Your last visit: {time}". Marks with NEW the boards opened, observables first seen, links made, and closed campaigns with new boards since then. "Last visit" is the previous time the Mind map view was opened in this browser.
- **Release N pins** (ghost button, tooltip "Let the chart lay out every node again"). Shown when any node is pinned and the chart is not in "as of" mode. Releases every pin in the workspace for everyone, immediately, without confirmation.
- **As of** slider. Shown when the chart spans more than one day (from the first board's opening day to today; at most the last 400 days, so it always ends at today). The right end is **Today**; any other position rebuilds the chart as it stood at the end of that UTC day and shows the date.

**Interactions (canvas):**
- Wheel or pinch to zoom (from 20%, or as far out as the last **Fit everything** needed for a large chart, to 300%); drag the background to pan. A press that moves 4 pixels or less is still a click. A wheel, drag or pinch stops a camera move under way (a step, a fit, going to something); a click, held however long, doesn't, nor does the pixel or so a hand moves during it. A double-click on the background zooms in one step (×1.25, as **Zoom in**) about the pointer, and Shift+double-click zooms out one step; each further click in quick succession zooms another step, so clicking away keeps zooming (each step goes to the step's zoom from where the camera is heading, about the point under the pointer now; **Zoom in** and **Zoom out** step from there too). A sequence zooms only when its first click was on the background, and while it goes on, a click that lands on something (a label that appeared as the chart zoomed out) is ignored. The background is anything but a node, a group's label, a question badge, an overview label or a suggested link: a group's outline, the shelf and a plain line count as background. Zoomed out below about 62%, edge labels, theory lines and NEW tags hide.
- **The overview**, zoomed out below 45%: the nodes lose their text, group labels and question badges hide, and each group, and the shelf, is named by a label at screen size over its middle (the campaign name or "Unnamed group", and "confidence · actor? · N boards · closed"). Where two labels would overlap, the larger group's shows; an unnamed pair of boards is named more quietly. Clicking a group's overview label, or Enter or Space on it, selects the group and frames it; with a key, the keyboard focus goes to the group's label too once the camera is still. So **Fit everything** on a chart of hundreds of boards reads as its campaigns.
- Zoom buttons **Zoom in** (×1.25), **Zoom out** (×0.8), **Fit everything** (it keeps 80 pixels above the chart for the banners, however far out it fits).
- Click a board, observable or collapsed group: selects it. Its direct neighbours stay bright and everything else dims; the side panel switches to the **Details** tab for it. Tab focuses nodes; Enter or Space selects.
- Click the background (a group's outline, the shelf and a plain line count as background): clears the selection (back to Overview).
- Click a group's label chip (or Enter on it): selects the group.
- Click a dashed suggested line: selects the suggestion (the panel shows its card).
- Click a question badge (or Enter on it): opens the Questions tab filtered to that board, observable or campaign.
- Drag a node: it stays where it is dropped and is pinned for everyone in the workspace. If the pin can't be saved, the error toasts and the node goes back to where the server has it (its earlier pin, or free). A drag of 4 px or less counts as a click. In "as of" mode the node moves but is not saved and springs back on the next refresh.
- Double-click a pinned node: releases its pin (shared). Not in "as of" mode, where nothing is saved.
- Double-click a collapsed group: expands it, whether the viewer or the size budget collapsed it (as does **Expand** in its panel). A group expanded by hand stays open over the size budget (remembered per workspace in this browser) until the viewer collapses it again. A closed campaign is only selected.
- Hover: native tooltips. Board: "#n title" and the theory with its confidence. Observable: type and value, IOC state ("IOC", "IOC candidate: awaiting a decision", "Not an IOC", "Not assessed") and "on N boards". Collapsed group: "A collapsed group. Double-click to expand it." or "A closed campaign. Reopen it to expand it." Pin dot: "Pinned where someone put it. Double-click to release it." ("Pinned where someone put it." in "as of" mode). Lines: the label, a person's link note, or a suggestion's reason. Badges: "N open questions" or "Questions answered".
- Legend (static): **Board**, **Shared observable (red: IOC)**, **How the board saw it**, **Suggested link**, **Linked by a person**, **Open question**.

**States and banners:**
- Loading: spinner over the canvas (also while an "as of" date loads).
- A failed load shows "Could not load the mind map" with the error and **Try again**, over the canvas and in the side panel.
- No boards: "No {investigations} yet" and "Boards appear here, joined through the observables they share."
- "As of" mode (read-only): banner "The chart as it stood at the end of {date} (UTC). Suggestions and changes are off." with **Back to today**. Campaign edit controls, the naming form, **Ask** buttons, the ask form, returned-question offers and the question cards' **Answer**, **Remove** and **Reopen** are hidden, and double-click releases no pin. Pins are today's pins.
- Focus: banner "Focused on {#n, value or group name} and what is within two steps of it · N other items hidden" with **Show everything** (the count leaves out observables). A focus on something folded into a collapsed group starts from the group's card. Focusing, and **Show everything**, lay the chart out at once and then fit it into view.
- Crowded: above 150 drawn items, the largest open groups collapse automatically, with the banner "The chart is crowded, so the largest group(s) are collapsed. Focus on one item or pick an earlier date to see more." Never one the viewer expanded by hand, and never one of fewer than 8 boards and observables together: folding a small group would hide what it is and save little. With a focus, only what the focus leaves counts.
- Closed campaigns are always collapsed.
- With reduced motion, the layout settles at once instead of animating.

**Live updates:** Re-fetched on any workspace message except the viewer's own pin saves and `requirements` and `briefs` messages: new boards, tags, links, suggestions accepted or dismissed, campaign edits, finished theory drafts, questions.

<!-- src: investigator/space/LinkChartView.tsx, investigator/space/linkchart/LinkChart.ts, investigator/space/linkchart/layout.ts, investigator/space/linkchart/draw*.ts, investigator/space/linkchart/overview.ts, investigator/space/linkchart/interaction.ts, investigator/space/linkchart/camera.ts, investigator/space/linkchart/model.ts, investigator/space/linkchart/search.ts, investigator/space/linkchart/useFind.ts, investigator/space/linkchart/useReveal.ts, investigator/space/linkchart/ChartToolbar.tsx, investigator/space/linkchart/ChartBanners.tsx, investigator/space/linkchart/ChartZoomControls.tsx, investigator/space/linkchart/ChartLegend.tsx, investigator/space/linkchart/chartStorage.ts, investigator/space/linkchart/days.ts, investigator/space/linkchart/usePins.ts, investigator/space/linkchart/linkchart.css, investigator/space/linkchart/linkchart-chart.css, shared/map/clickSteps.ts, backend linkchart/router.py, linkchart/service.py, linkchart/connections.py, linkchart/scope.py -->

### Mind map side panel: Overview and Details — the right side of `?view=mindmap`

**Who:** Members. Edit controls are hidden in "as of" mode.

**Purpose:** What needs attention, and the detail of whatever is selected.

**Layout:** Tab bar (**Overview** when nothing is selected, **Details** when something is; **Questions** with an open-question count). Clicking the Overview/Details tab clears any Questions filter but keeps the selection. Every Details view starts with **← Overview**, which clears the selection.

**Going to what is picked:** picking a board, an observable or a group in the panel (a card, a chip, a list entry, **Look at it**, a question's **Show it on the chart**) selects it and moves the camera to it, as Enter in the search does. Something folded into a collapsed group opens the group first, for this visit; in a closed campaign, the campaign is selected.

**Interactions — Overview (nothing selected):**
- **Candidate campaigns**: one card per group (including closed campaigns left out of the working set), ordered by **Latest activity** (the latest activity on any of its boards; the default) or **Most boards** (then latest activity); the switch shows when there are two or more groups and is not remembered. Each card: name or **Unnamed group**, confidence badge, **closed** badge, then "actor? · N boards · active {time ago} · N open questions · name it to write a theory". Unnamed groups of two boards are listed only after **Show N unnamed pairs of boards** (then **Hide the pairs**). Click selects the group. Empty: "No boards are connected yet. Boards connect when they share an observable, or when someone links them." When the working set left things out: "Left out of the working set: N closed campaigns and N closed boards that link to nothing (#7, #9)." with **Show everything** (switches to Everything).
- **Needs attention**:
  - Each suggested link: "**Suggested:** link #n to {value}", its reason ("{value} appears in a card on #n but isn't tagged there; #m tagged it."), **Tag it and link** and **Dismiss** (hidden in "as of" mode). Tag it confirms the observable on that board (toast "Tagged {value} on #n"). Dismiss remembers the pair for good (toast "Dismissed; it won't be suggested again").
  - Each open board that links to nothing and has no suggestion: "**#n isn't linked to anything.** {title}" and **Look at it** (selects it). The first five, then **Show N more boards that link to nothing**.
  - Each IOC candidate: "**{value}** is an IOC candidate awaiting a decision" and one **Decide on #n** button per board that has it (opens that board).
  - Nothing: "Nothing needs attention."
- **Questions**: a card "N open questions for {workspace} and the {Intel cell} →" ({workspace} is the label in lower case, such as "blue team", not the team's name); click opens the Questions tab unfiltered. While the questions load, a spinner; if they failed, "Could not load the questions" with **Try again**.

**Interactions — board selected:**
- Header: "#n", status badge, a chip with its group's name (click selects the group), the title, "opened by {name} {time ago}" ("opened {time ago}" when no opener is known).
- **Focus**: keep only this board and what is within two steps of it; the camera re-fits.
- **Open board**: opens the board page.
- **Theory**: the assessment, else the latest hypothesis (then "From the board's latest hypothesis."), with "{high|medium|low} confidence"; or "No assessment or hypothesis written yet. Write one on the board."
- **What connects it**: each shared observable with how this board saw it, as a chip (click selects the observable) and "also on #m, #k" or "only here"; each person link ("related"/"same campaign") as a "#m" chip (click selects that board) with "{who}: {note}". Suggestion cards for this board. Empty: "Nothing connects this board to another yet."
- **IOCs only on this board** (when any): value badges (amber for candidates, up to 25) and "They join the chart when another board sees them too."
- **TTP reports**: key, technique, status badge ("accepted" green, "returned" red); "None yet."
- **Questions** section (see below).

**Interactions — observable selected:** type badge, IOC-state badge, the value, **Focus**; **Seen on** (each board with how it saw it; click selects the board); suggestion cards; **Linked values**; **Questions** section.
- **Linked values** (from the value's page, so it lists links to values the chart doesn't draw too): each link as words seen from this value, "resolves to {value}" or "{value} resolves to it", then its note in brackets. A value on the chart in this view (drawn, or folded into a collapsed group) is a button that goes to it. Each has a remove button (tooltip "Remove this link", aria "Remove the link: {sentence}"; toast "Removed the link"; the chart reloads). None: "Not linked to another value. A domain and the address it resolves to, say, connect the boards that saw them." **Link to another value** opens the dialog below. While the links load, a spinner; a failed load says "Could not load its links" with **Try again**. In "as of" mode, the links the chart drew at that date, read the same way ("resolves to {value}", "{value} resolves to it"), with no buttons ("None on the chart at this date.").
- **Link to another value** dialog (also from a board's Observables tab), titled "Link {value} to another value", which opens with the focus in **The other value** (placeholder "Part of an IP, a domain, a hash, an account…"; a search of the team's values, `GET /workspaces/{id}/observables?q=`, from 2 characters and a quarter of a second after the last keystroke; before that "Type part of the value to find it among the team's values."; while it searches, a spinner; a failed search says "Could not search the team's values" with **Try again**): up to 20 matches, the value itself first and then those that start with it, never the value the link starts from, each a button with its type, value and "on N boards" that picks it; more: "The first 20 of N; type more of the value to narrow them." ("of many" when the search hit its cap of 500); none: "None of the team's values match “{text}”."; then **How they are linked** (a select: "resolves to (a name and the address it resolves to)", "is the parent of (a process and one it started)", "contains (an archive, a message or a disk and what is in it)", "is related to (any other link you can explain in the note)"; default resolves to); then the sentence it will record, "{value} resolves to {other}" ("…" in place of the other value until one is picked); **Why you think so (optional)** (placeholder "e.g. passive DNS on 2 October"). The footer says "A link between values on two boards connects them on the mind map." with **Cancel** and **Link them** (disabled until a value is picked; busy while it saves). Saved: the dialog closes and the toast says "Linked: {sentence}". A refusal toasts the server's reason and the dialog stays open.

**Interactions — unnamed group selected:**
- "Unnamed group" and "N boards are connected through {shared values, or "links set by people"}. Name the group to track it as a candidate campaign and write down what you think is happening."
- **Focus** and **Collapse**/**Expand** (collapse is remembered per viewer in this browser).
- Naming form (hidden in "as of" mode): **Campaign name** (placeholder "e.g. VPN spray to a service account"), **Suspected actor (optional)** (**Not sure yet** or a threat actor), confidence **Suspected**/**Likely**/**Confirmed** (default Suspected), and **Name it and draft a theory**. An empty name gives the error toast "Name the campaign first". Success: toast "Named: {name}", the group becomes a campaign and stays selected, and a theory draft is requested. Server errors: "A campaign needs at least two boards from this team", "That threat actor is not in this organization's catalog", and (409) "Those boards are already the campaign {name}" when an open campaign already holds any of them (someone named the group meanwhile). While the threat actors load, a spinner stands in for the actor select; if they fail, "Could not load the threat actors" with **Try again** (the group can still be named without an actor).
- **Boards** list: each board's number, title, confidence and theory; click selects it.

**Interactions — campaign selected:**
- Badges **Candidate campaign** and **closed**.
- When the {intel_cell} named it or wrote its theory: "Named by {name} ({intel_cell})", "Theory by {name} ({intel_cell})", joined by " · ".
- Name with a pencil button (aria "Rename"; hidden in "as of"). The pencil swaps the heading for a text field holding the name as it is now (a teammate may have renamed it since the panel opened) and **Save** (no cancel; Enter does nothing). Save gives toast "Renamed"; an empty name gives "Name the campaign". A failed save toasts and keeps the field open with the typed name, marked **Not saved**, to save again.
- Suspected actor: a select (**No suspected actor** or an actor), saved on change (one save at a time, the last choice winning, as on the board). In "as of" mode, text "{actor}?" or "No suspected actor". While the threat actors load, a spinner stands in for the select; if they fail, "Could not load the threat actors" with **Try again**.
- **Focus**; **Collapse**/**Expand** (not for closed campaigns); **Close campaign** / **Reopen campaign** (hidden in "as of"; toasts "Closed. It leaves the working set; it stays in the ATT&CK view and replays." and "Reopened"); **Replay** (opens the campaign replay, below).
- "Also connected to this group: {other campaign names}. A shared observable joined them; mark it common on the board if it shouldn't." when two campaigns fall into one group.
- "New boards joined after it was closed: #n, #m." for a closed campaign that gained boards.
- **Confidence**: **Suspected**/**Likely**/**Confirmed**, saved on click, one save at a time with the last choice winning (a plain badge in "as of").
- **What we think is happening**, from one of two sources, with a switch **Drafted from the boards** / **Our theory** and under the heading the hint "A draft from the boards is a starting point; our theory is what the team stands behind." (both hidden in "as of"):
  - Our theory: a text area (placeholder "What do you think is happening? Which boards support it, and what would prove it wrong?") that saves 0.8 s after typing stops; the caption reads "Our theory", then "Our theory · saving…" and "Our theory · saved", or "Our theory · not saved" when the save failed (error toast; the text stays, and the next keystroke saves again). Switching to our theory with no text yet copies the draft in, and the text area shows it. In "as of" mode the text area is read-only.
  - Draft pending: spinner "The assistant is drafting the theory from the boards…".
  - Draft present: the text, then the caption "Drafted by the assistant from N boards · {time}" or, for an outline, "An outline from N boards (this organization allows no AI model) · {time}", "#n, #m joined after this draft." when boards joined later, and **Use as our theory** / **Redraft** (hidden in "as of").
  - No draft: **Draft a theory from the boards**.
  - With the model policy off, or when the model call fails, the draft is an outline built from the chart and labelled as one.
- **Activity**: **First board** date, **Boards** count, **Linked by** (shared values or "links set by people").
- **Techniques seen**: one chip per TTP report on the campaign's boards, in tactic order (tactic name, technique; accepted and draft styled differently; tooltip "{key} · {status}"), or "No TTP reports yet."; **Open in ATT&CK →** opens the ATT&CK page filtered to this campaign; the note "The ATT&CK view, filtered to this campaign, shows which stages have no evidence yet."
- **Boards** list (a **new** badge on each board that joined after the campaign was closed) and **Questions** section.
- **Forget this name…** (hidden in "as of") opens a confirmation (see Dialogs). The boards stay connected as an unnamed group; the theory and the campaign's questions are deleted.

**Interactions — suggestion selected:** the suggestion card, or "Already decided." once it is gone.

**Questions section (board, observable, campaign):** heading **Questions** with **Ask** (hidden in "as of"; opens the Questions tab with the ask form pre-set to this item). A card "N open questions · N answered or closed" (the second part only when there are some) plus the first question's text opens the Questions tab filtered to this item; or "No questions yet." While the questions load, a spinner; if they failed, "Could not load the questions" with **Try again**.

**States:** If the selected item is not on the chart at this date or in this view: "That isn't on the chart at this date or in this view." While the chart loads, the panel shows a spinner.

<!-- src: investigator/space/linkchart/ChartSidePanel.tsx, investigator/space/linkchart/ChartPanel.tsx, investigator/space/linkchart/usePanelState.ts, investigator/space/linkchart/panel/ (Overview.tsx, CandidateCampaigns.tsx, BoardPanel.tsx, ObservablePanel.tsx, LinkedValues.tsx, UnnamedGroupPanel.tsx, NameCampaignForm.tsx, useNameCampaign.ts, CampaignPanel.tsx, CampaignSummary.tsx, CampaignTheory.tsx, useTheoryDraft.ts, CampaignTechniques.tsx, campaignApi.ts, BoardList.tsx, QuestionsHere.tsx, SuggestionCard.tsx), shared/observables/LinkValueDialog.tsx, shared/observables/RelationList.tsx, shared/observables/relations.ts, investigator/space/linkchart/useReveal.ts, investigator/space/LinkChartView.tsx, backend linkchart/campaigns.py, linkchart/theory.py, linkchart/router.py -->

### Mind map Questions tab — the right side of `?view=mindmap`

**Who:** Members. Any member can ask, answer, reopen. **Remove** shows for the person who asked and for workspace leads (the server enforces the same rule: "Only the person who asked, or the team lead, can remove a question").

**Purpose:** Track what the team still needs to find out, about a board, an observable or a campaign, for one person, the whole team or the {Intel cell}.

**Layout:** Heading with **Ask a question**; the ask form when open; status chips; audience chips; an "About" filter line when filtered; question cards; offers of questions from returned TTP reports.

**Interactions:**
- **Ask a question** / **Close** toggles the ask form (hidden in "as of" mode).
- Ask form:
  - **Question** text area (placeholder "What do we need to find out?", focused).
  - **About** select: open campaigns ("Campaign: {name}"), every board on the chart ("#n title"), every drawn observable ("type value"). Defaults to the item the form was opened for, else the first entry.
  - **For** select: group **Everyone in** with "{team} (anyone on the team)" and "The {Intel cell} (anyone in the cell)"; group **One person** with each team member and {Intel cell} member, "(name) ({team or cell})". Default: the team. If the people fail to load, "Could not load the people to ask" with **Try again** shows under the select; the team and the cell are still offered.
  - **Requirement** select (only while a requirement is open or answered): **Not under a requirement** (the default) or "N. {requirement}", filing the question under it (2.19), with "Filed under a requirement, the question and where it stands show to {Management}." A choice whose requirement closes meanwhile goes back to none.
  - **Add question**: an empty question gives the toast "Write the question first". Success: toast "Question added", the form closes and the status filter goes to Open. With nothing to ask about (empty chart) the button is disabled (tooltip "Nothing on the chart to ask about yet") and the form says "There is nothing on the chart to ask about yet. A question is about a board, an observable or a campaign; open a board first." Server errors: "A question is about a board, an observable, a campaign, or the team", "That board, observable or campaign is not in this workspace", "A question is for one person, the team, or the {Intel cell}", "That person isn't on the team or in the {Intel cell}" (the organization's label).
- Status chips: **Open N** (the default), **Answered N**, **Can't answer N**, **All** (counts are for all questions in the workspace).
- Audience chips: **For anyone** (the default), **For me or my team** (questions for me personally, or for the team), **Everyone in {team}**, **Everyone in the {Intel cell}**.
- Filter line "About **{item}**" with **Show all** (clears the item filter). Shown when opened from a badge or a Questions section.
- Question card: status badge (open, answered, can't answer); the item it is about as a button (tooltip "Show it on the chart"; selects it on the chart and returns to Details), or as plain text for a question about the team itself (one the {Intel cell} asked several teams); age; the text; "For the requirement N. {requirement}" when it is filed under one; "{team or the {Intel cell}} **{name}** asked · for {person, "everyone in {team}" or "everyone in the {cell}"} · from the {report key} review"; for answered/closed questions the answer, evidence badges, and "{name} ({cell}) · {time}".
  - Open question: **Answer** opens a form with an answer text area ("What did you find?"), for questions about a board a list **Attach evidence from the board** (checkboxes for that board's non-tombstoned evidence), **Mark answered**, **Can't answer**, **Cancel**. An empty answer gives "Write the answer first" or "Say why it can't be answered". Success toasts: "Answered", "Marked as can't answer". Server: "Evidence must come from this team's boards". While the board's evidence loads, the form says so; if it fails, "Could not load the board's evidence" with **Try again** (the answer can still be sent).
  - **Remove** (open questions only, asker or lead): deletes at once, toast "Question removed".
  - Answered or can't-answer question: **Reopen** (sets it open again, with no toast; the old answer stays stored).
- Returned-report offers (hidden in "as of"): for each TTP report sent back with questions not yet added: "**{key}** came back from {stage} ({by}) with a question / N questions. Add any you want the team to track here." and each question "“text”" with **Add**, which creates a question about that board for the team, linked to the review (toast "Added to the team's questions"). While these load, a spinner; if they fail, "Could not load the questions reviews sent back" with **Try again**.
- In "as of" mode the cards keep no buttons (no **Answer**, **Remove** or **Reopen**).
- Empty list: "No questions here." While the questions load, a spinner. A failed load of the questions shows "Could not load the questions" with **Try again**.

**Live updates:** Questions re-fetch on any workspace message. The people list is cached for 5 minutes.

<!-- src: investigator/space/linkchart/QuestionsTab.tsx, investigator/space/linkchart/questions/, shared/requirements/RequirementSelect.tsx, shared/questions/QuestionCard.tsx, shared/questions/AnswerForm.tsx, shared/questions/useQuestionActions.ts, backend linkchart/questions.py, linkchart/router.py -->

### Campaign replay — over the mind map

**Who:** Members.

**Purpose:** Play the campaign's boards in order on the network map (a draft replay that includes work in progress).

**Interactions:** **Replay** on a campaign loads `/campaigns/{id}/replay` (the boards in the campaign's group today, or the boards it was named with when no group holds it now). The replay player covers the chart, titled with the campaign name and subtitled "Draft replay of this campaign's boards; includes in-progress events". Its description card links each step's board (`/app/w/:wsId/i/:id`) and shows evidence images. With no events: "No events to replay yet" and **Back to the chart**. Close (X or Escape) returns to the chart. While it is open the space's view keys (1, 2, 3, N) are off. Load errors: error toast. Player controls: see Replay player.

<!-- src: investigator/space/linkchart/CampaignReplayOverlay.tsx, investigator/space/LinkChartView.tsx, backend linkchart/router.py (campaign_replay) -->

### Network map — `/app/w/:wsId?view=map`

**Who:** Members. Every member can arrange the map for everyone (move systems, a selection or a whole subnet tile, and put one subnet back in the automatic layout), collapse subnets for themselves, reclassify, merge and add systems. Only a lead resets the whole map.

**Purpose:** Where activity is happening: every system of the workspace in red, grey and blue columns, with TTP report lines and, optionally, every event with a source and a target.

**Layout:** A full-size canvas with: a toolbar at the top; notes under it (a capped map, search matches inside collapsed subnets); zoom buttons; a device key (top right, collapsible); a state and actor legend at the bottom; a selection bar when systems are selected; a right-click menu (a system's or a subnet tile's). Under the canvas, a **Replay** bar.

What is drawn:
- Three columns **RED SPACE**, **GREY SPACE**, **BLUE SPACE**. Each system sits in its own band's column. Systems with a subnet sit in a subnet tile labelled "{name} · {CIDR}" (a virtual machine with no subnet of its own sits in the tile of the nearest host it runs on, in its column, that has one, and drags, collapses and is counted with it) (the CIDR alone for a subnet without a name; a label over 40 characters is cut to 39 and "…", and shows whole as its tooltip), in whichever column they are in, red and grey included: a column's tiles come first, in label order, and its systems in no subnet after them, in the same grid. Red or grey space with no subnet systems is one list of systems by name (two or three columns when there are many, and more when the column is too short for them). A tile has a dashed outline and a label in its subnet's own colour, and is at least as wide as its label.
- The map grows with the network, so nothing overlaps at any size. Each system has a cell at least 80 world units square (a badge is 36 across, its halo 60, its label below it): wider when the longest label in its tile needs it (at most 24 characters, about 7.2 units each, and 12 between neighbours), so no two systems, and no two labels side by side, overlap. A tile is a grid of cells about √(1.6 n) across for n systems (at most 24, then it grows down; a tile taller than its column gets more columns), with room above for its label and a host frame. A column's tiles run top to bottom, in label order, and on in the next column of tiles to the right when the column is full; tiles never overlap. Each band's column is as wide as its tiles need and never narrower than the smallest map's (red 496, grey 544, blue 560 units); the map is the three columns side by side, as tall as the tallest, and never smaller than 1600×1000: a small network is drawn as before, its tiles sharing the column's height by their rows (the rows a host's guests go on to excepted). In a larger map (wider or taller than 1600×1000) a column's spare height adds at most a cell between a tile's rows, and the rest stays empty below its last tile, so a short column's tiles don't stretch. The map is no wider than 1.6 times its height (a screen's shape) unless its columns can't be narrower: a large network gets taller columns rather than an ever wider map. Generated networks like the scale test's come to about 3,500×2,200 units for 250 systems, 5,800×3,600 for 1,000 and 8,100×5,100 for 2,000. The layout is the same for the same systems, whatever order they come in.
  - A system whose band was set by hand away from its subnet's sits in its own band's column, in a second tile of its subnet there, labelled the same and still in the subnet's colour (a blue subnet's tile in red space is outlined in blue). So a subnet some of whose systems were moved by hand shows in two columns.
- Each system is a badge: a disc (a hexagon for red space) with its device icon and a small state pip; dashed outline for a virtual guest. Label below (24 characters). A count badge at the top right gives the number of investigations with events on it. A halo shows how recent its last event is (under 1 h, 24 h, 72 h, older).
- Virtual machines in their host's tile (or, like it, in none) in the same band's column share a frame "{host} · N guests" with it: each guest beside the host, or beside a guest already in the frame (in the next column or row of the tile's grid), for as long as the frame around them holds no other system of that tile; any other guest (one moved away from them in the tile, or moved by hand to another tile or space) gets a dashed "runs on" line (tooltip "{guest} runs on {host}"). The layout puts each guest right after its host, in the host's subnet tile, with guests of guests (a container on a VM on a host) after them: a host and its guests keep to one row of the tile (starting a new row when the rest of this one is too short), or to rows of their own when they are more than a row, a row apart (a small map's spare height never spreads them, so the frame reaches them), so a host's frame holds only its own systems, and frames on neighbouring rows keep a gap between them; a "runs on" cycle (which a COP release may carry) is broken, never left unplaced.
- Static edges: trust relationships and network links from the Environment.
- **TTP reports** layer (default on): one curved arrow per report from source to target system, in its threat actor's colour (grey for the default or no actor); dashed while the report is not yet with Management or accepted; a dotted ring on each affected system; a ring on the target when there is no source. A report with a source but no target draws nothing.
- **Events** layer (default off): one grey line per system pair with events, thicker with more events.
- State colours: untouched, touched (any event), compromised (execution, persistence, or movement landed there), contained (containment event, or contained through the COP).
- **Collapsed subnets.** A collapsed subnet draws each of its tiles as one summary node instead of its systems: a box outlined in the subnet's colour, in the middle of the rectangle the tile takes and never larger than it, so two summaries overlap only where their tiles do (a tile dragged onto another) (as wide as its words need, at least 176 units, 64 tall), with the tile's label (cut to fit, at most 40 characters, the whole as its tooltip), "N systems" ("1 system"), and the states some of its systems are in, "3 compromised · 5 touched · 1 contained" (only those not zero, in that order; untouched is never named). The box is filled and outlined by the worst of them: compromised, then contained, then touched. Lines to or from its systems end at the box's edge:
  - events lines that end at the same two places merge into one, their events, kinds and boards added up (its width and tooltip show the total; clicking it lists every board behind it);
  - TTP report lines stay one per report, so each still opens its report, and fan out like parallel lines between two systems;
  - stored edges of one kind between the same two places merge, their counts added up;
  - a "runs on" line between a guest and its host ends at the summary of the collapsed tile either sits in;
  - a line or an edge between two systems of the same collapsed tile is not drawn, nor is a "runs on" line (a TTP report between two of them still rings the systems it affected outside it); a report with no known source to one of its systems rings the box; affected systems inside it get no ring.
- Collapsing is a viewing choice, each person's own, remembered in this browser per workspace (`bluemeld.map.collapsed.<workspace id>`: the subnets the person collapsed and expanded by hand). A subnet without a choice is expanded, except on a map of more than 500 systems, where a subnet of more than 20 systems starts collapsed. That default is decided when the map opens (and for a subnet that appears later, when it first appears), so an update that changes the map's size or a subnet's (a merge, an import, a live update) does not collapse or expand anything. Replays never collapse: they draw every system.

**Interactions:**
- **Find a system, address, or role** search: highlights matching systems (label, identifiers, role), dims the rest, and moves the camera to fit the matches: for each new search, and when an update to the map (a live update) changes which systems match, but not on an update that leaves the matches as they were. A match inside a collapsed subnet highlights its summary, marked "N matches" ("1 match"), and a note under the toolbar says "N matches are inside collapsed subnets; their summaries are marked." ("1 match is inside a collapsed subnet; its summary is marked.", with **subnet** explained from the glossary) with **Expand them** (**Expand it**), which expands those subnets as the person's own choice and puts the focus back in the search box. Highlighting and clearing touch only the systems whose mark changes.
- **TTP reports** checkbox (tooltip "TTP reports: source to target, coloured by threat actor; drafts dashed") and **Events** checkbox with the number of event lines (tooltip "Every event with a source and a target, including work in progress"). Both remembered in this browser.
- Actor select (shown when any TTP line has an actor; disabled when the TTP layer is off): **Every actor** or "{actor} ({n})". Lines without an actor hide when an actor is chosen.
- **Find duplicates** (tooltip "Systems that look like one machine"): opens the Possible duplicates dialog.
- **System**: opens the New system drawer.
- **Collapse subnets** (tooltip "Draw each subnet as one summary of its systems"): collapses every subnet on the map. While any subnet is collapsed it reads **Expand subnets** (tooltip "Draw every subnet's systems again") and expands them all. Both are the person's own choice for every subnet. Disabled on a map with no subnets.
- **Layout** (a lead's only; tooltip "Reset the whole map to the automatic layout (leads only)"): opens the Reset the whole map confirmation. Other members don't see it, and the API refuses them (403 "Only a lead can reset the whole map").
- Zoom buttons **Zoom in** (×1.3), **Zoom out**, **Fit all** (the whole map). Wheel zooms (to 800%, and out to 20%, or to half the zoom that shows the whole map when that is further out), dragging the background pans. A double-click zooms in one step (×1.3, as **Zoom in**) about the pointer, and Shift+double-click zooms out one step, and each further click in quick succession another step (to the step's zoom from where the camera is heading, about the point under the pointer now; the zoom buttons step from there too), on the background: an empty spot, a column's background or the inside of a subnet tile, not a system, a collapsed subnet, a line (or a line drawn as a ring), or a tile's label strip, border or collapse button. A sequence zooms only when its first click was on the background (a double-click on a collapsed subnet expands it and doesn't zoom), and while it goes on, a click that lands on something is ignored. A press that moves 3 pixels or less is still a click, and a wheel, drag or pinch stops a camera move under way; a click, held however long, doesn't, nor does the pixel or so a hand moves during it. Labels show while a system's badge is at least 20 screen pixels across (zoom 56% and closer), on a map of any size; zoomed out further, they hide except on highlighted systems, so a large map shows its labels zoomed in and hides them seen whole.
- The map draws less where it can, so a zoom or a pan keeps up on a laptop at 2,000 systems:
  - zoomed out past the labels, a system is drawn as its badge alone (its shape, state colour and pip, without its icon or count);
  - a system more than half a screen off screen is not drawn. It stays in the tab order and is still read by screen readers, and when the keyboard focuses it (Tab, or a script after a key), the camera brings it to the middle of the map; so does focusing a tile's label strip or collapse button, or a summary, that is not all on screen. The focus a mouse press or a tap gives a system moves nothing, so a click near the edge lands where it was aimed. Selected systems are always drawn, and so are the systems a drag moves (a tile's may reach well off screen);
  - while the map moves, and until ten frames are drawn without it moving, lines and edges are drawn solid (their dashes come back when it stops) and nothing on the map reacts to the pointer;
  - a system with no recent event draws no halo, except as its focus ring.
- When the map grows or shrinks (systems added or merged, by anyone), the camera keeps the same zoom and the same part of the map in view.
- Click a system (or Tab to it and press Enter or Space): opens the system panel. Shift-click (or Shift+Enter): adds it to or removes it from the selection.
- Right-click a system: a menu headed with its name and, when its band was set by hand, a lock line "{band} space, set by hand" (tooltip "The band was set by hand and stays put when subnets change"): **Open system**; **Select for merge** / **Deselect**; **Move to red space**, **Move to grey space**, **Move to blue space** (the current band is disabled); and, for a hand-set band, **Back to automatic space** (tooltip "Let the subnets and addresses decide its space again"). Moving changes the band and locks it against automatic re-banding; toast "{name} moved to {band} space. It stays there when subnets change; right-click it to make it automatic again." Back to automatic unlocks it and re-bands it at once from its subnets and addresses; toast "{name} follows the subnets again: {band} space". The menu closes on any choice, on Escape, and on a click anywhere outside it.
- Drag a system: moves it (kept between 1% and 99% of the map's width and height, and inside its own band's column, its badge clear of the next one: reclassifying it, from its menu, is what moves it to another space) and saves the position for everyone in the workspace: across, as a share of its band's column (the server keeps it inside that column too), and down, as a share of the map's height. So a dragged system stays at its place in its own space when the map grows; a system reclassified later is drawn in its new band's column at the same share. Two people saving the same system at once: the later save wins. A save that fails shows an error toast, and the map draws its systems where the server has them again (and loads the map again, for what others moved meanwhile). A press that moves 3 pixels or less is a click: it moves and saves nothing. A drag under way when a live update changes the map's size (systems added, removed or reclassified) ends where it is, unsaved, and its systems go where the update has them.
- Drag a selected system: every selected system that shows moves with it by the same offset (one inside a collapsed subnet stays put), held back so each stays inside its own band's column (a selection across spaces may have room to move only up and down), and all of them are saved in one request. Dragging a system that is not selected moves it alone.
- Drag a subnet tile by its label strip (the top 26 units of the tile) or its border, or drag a collapsed subnet's summary: every system of the tile, the virtual machines in their host frames included, moves by the same offset, held back as a group so none leaves the map or its band's column (the tile keeps its shape at the edge), and they are saved together, in one request, for everyone in the workspace; others see it live. A tile's systems still drag on their own. While a drag moves, only what moved is redrawn: the systems, their tile or summary and host frame, and their lines and edges.
- A subnet tile's menu: right-click its label strip, its border, its collapse button or its summary, or Tab to its label strip (named "Subnet {label}, N systems") and press Enter or Space (or the context-menu key, or Shift+F10). It is headed with the tile's label and "N systems": **Collapse subnet** / **Expand subnet**, and **Reset this subnet** (tooltip "Put its systems back in the automatic layout, for everyone"), which opens the Reset this subnet confirmation; any member may. It closes on any choice, on Escape and on a click outside it, and gives the focus back to what had it (the tile's label strip as drawn now, when a live update drew the map again while the menu was open), except that **Reset this subnet** leaves the focus to its confirmation.
- A tile's collapse button (a minus at its top right, named "Collapse {label}", tooltip "Collapse into one summary", shown while the pointer is on the tile or the keyboard focus is in it; a click, Enter or Space) collapses its subnet. A click on a summary, or Enter or Space on it (a button named "{label}: N systems, 3 compromised, …. Collapsed subnet; press Enter to expand it", with ", N matches" after the states while a search matches systems inside it), expands it. The keyboard focus stays with the tile: on its summary once it collapses, on its label strip once it expands, and on the same part when the map is drawn again (a live update). A summary is never selected, merged or opened in the system panel, and is not dragged as a system.
- Hover a system: tooltip with name, device type, address (when not the name), role, up to four identifiers, "runs on {host}", "{band} space · {state}" ("{band} space (set by hand) · {state}" for a hand-set band), and "N {investigations} · N events" (in the singular for one; left out for a system in no investigation).
- Click a TTP line: opens the board with that TTP report's drawer (`?ttp=`).
- Click an events line: with one investigation behind it, opens that board; with several, opens the event-line dialog listing them.
- Selection bar (when any are selected): "**N systems selected**", then "· N hidden in collapsed subnets" ("· 1 hidden in a collapsed subnet") when some of them are inside collapsed subnets (a merge includes them too), "Shift-click to add or remove" (hidden on narrow screens), **Merge into…** (disabled under two; opens the Merge systems dialog with the selection, first selected preselected as the one to keep; on success the selection clears), **Clear**. Escape clears the selection when no modal or system panel is open. Systems that disappear (merged away) drop out of the selection.
- Device key (top right): **Devices** with a count, listing only the device types on the map. Click the header to collapse or expand; remembered in this browser. Hidden at 640 px or narrower.
- Legend: **Untouched**, **Touched**, **Compromised**, **Contained**; with TTP lines shown, one chip per actor (click to show only that actor, click again for all; tooltip "Only {actor}" / "Show every actor") and "dashed: not yet with {Management}"; hint "Shift-click to select · right-click to reclassify" (hidden on narrow screens).
- **Replay** button (bar under the map): switches to the workspace replay. Text: "Watch the events on this map in order: one board, a campaign, or this {workspace} over a date range."

**States:**
- Loading: spinner.
- No systems: overlay "The network map is empty" and "Seed it from the **Environment** (a systems CSV, a diagram, or a COP release), or add events with a source and target and the map fills itself." (Environment is a link).
- A failed load shows "Could not load the network map" with the error and **Try again**.
- Above 2,000 systems the map draws 2,000: the systems with events first (busiest first), then those TTP reports name, then their hosts, the rest of their subnets, systems linked to the COP and the others by name. A notice under the toolbar says "The map shows N of M systems: those with events or TTP reports first, then the rest of their subnets. Find any system in the Environment." (Environment is a link).
- With reduced motion, camera moves are instant.

**Live updates:** Re-fetched on any workspace message except the viewer's own position saves and resets (after a reset the viewer's map loads again itself): other people's drags (a system, a selection or a tile) and resets (a subnet or the whole map), new or merged systems, events, TTP reports, imports. A drag under way when the map is re-fetched keeps its systems where the pointer has them, and saves them there.

<!-- src: investigator/space/NetworkMapView.tsx, investigator/space/collapseChoices.ts, investigator/space/networkmap/ (mapState.ts: the remembered layers, the collapse choices and COLLAPSE_DEFAULT; useNetworkMap.ts, useMapFilters.ts, useMapCollapse.ts, MapStage.tsx, TileMenu.tsx, SystemMenu.tsx, useMapMenu.ts, MapToolbar.tsx, MapControls.tsx, MapLegend.tsx, MapNotices.tsx, MapDialogs.tsx, mapHandlers.ts, useOpenLine.ts, SelectionBar.tsx, useSelectionUpkeep.ts, useMapCanvas.ts: useMapSearch), shared/map/canvasTooltip.ts, shared/map/NetworkCanvas.ts, shared/map/canvasModel.ts (DEFAULT_WORLD, mapWorld, minScale, labelsShown, keepView, zoomAbout, ZOOM.step, DRAG), shared/map/canvasScene.ts, shared/map/canvasTiles.ts, shared/map/canvasSummary.ts, shared/map/canvasCollapse.ts, shared/map/canvasDrag.ts, shared/map/canvasRedraw.ts, shared/map/canvasLayout.ts (subnetTileRect, drawHostFrames), shared/map/canvasInteraction.ts (bindTileEvents, bindBackground), shared/map/subnetTiles.ts, shared/map/DeviceLegend.tsx, shared/map/devices.ts, shared/map/map.css, shared/map/map-tiles.css, shared/glossary.ts (subnet), backend environment/routes/network.py (get_map, put_positions, reset_positions, MapPositionsIn, MapResetIn), environment/routes/systems.py (patch_system), environment/network_map.py (save_positions, reset_positions, reset_subnet_positions), environment/map_context.py (map_context, MAP_MAX_NODES), environment/map_layout.py (column_layout, tile_subnet, the cell, tile and world constants), environment/map_world.py (share_of_column, share_of_world, BAND_INSET), environment/map_context.py (live_world, tile_members), core/unique.py (upsert), migrations/versions/0013_band_positions.py, ttp/map_lines.py (map_lines) -->

### Workspace replay — the network map after pressing **Replay**

**Who:** Members.

**Purpose:** Replay events on the map: the whole workspace over a date range, one board, or a board with everything linked to it as the same campaign. Always a draft that includes in-progress events.

**Layout:** A scope bar, then the replay player (or an empty message).

**Interactions:**
- Scope switch **This {workspace}** (default) / **One board** / **Campaign**. Changing it does not reload.
- With This {workspace}: two date fields named **From** and **To** (UTC days, inclusive; no visible label). Events with no time are included only when both dates are empty.
- With One board or Campaign: a board select ("Board to replay") **Pick a board…** listing boards that have events ("#n title (N events)", "(1 event)" for one). Campaign means the chosen board plus every board linked to it as "same campaign", directly or through other boards. While the boards load, a spinner stands in for the select; if they fail, "Could not load the boards" with **Try again**.
- **Load replay**: loads the chosen scope (disabled for a board scope until a board is picked; spinner while loading; error toast on failure).
- **Back to the map**: returns to the map.
- On entry the whole-workspace replay loads at once.
- The player is titled by the scope of the replay that is loaded: "{Workspace} replay (draft)", "Board replay (draft)" or "Campaign replay (draft)", with the subtitle "Includes in-progress events; watermarked". Moving the switch without loading keeps the title. Closing the player (X or Escape) also returns to the map.
- The description card links each step's board (`/app/w/:wsId/i/:id`) and shows the evidence cited by its events (images inline). While the replay (or its scope bar) is open, the space's view keys (1, 2, 3, N) are off.

**States:** Before anything loads: "Choose what to replay". No events in scope: "No events in this scope".

<!-- src: investigator/space/networkmap/WorkspaceReplay.tsx, backend reports/routes/replays.py (scoped_replay), reports/replays.py (campaign_boards), reports/keyframes.py -->

### Replay player — shared by the network map, the mind map, the board, Intel and Management

**Who:** Whoever can open a replay. In the investigator bundle it is used by the workspace replay, the campaign replay and the board (board-specific entry points are specified with the board).

**Purpose:** Play a keyframe document step by step on a read-only copy of the network map, with a description card per step.

**Layout:** Title bar (title, subtitle, TLP badge, close X); stage (map, "DRAFT REPLAY" watermark for drafts, zoom buttons, state legend, description card on the right or at the bottom); transport bar (buttons, clock, slider with ticks, options).

What a step does:
- A step is one event, or events at the same timestamp. With 60 or more events, events within 5 minutes of a step's first event join it; above 500 events clustering is forced (at least 5 minutes). An organization setting can set the window.
- Network events animate a marker along a curved edge (red or grey to blue is "first contact", blue to blue lateral, blue out is outbound). A network event with only a target starts from an "Unknown origin" placeholder; one with only a source goes to "Unknown destination". Host-local events pulse the system; affected systems pulse too.
- Systems take the state after the step (touched, compromised, contained). Earlier steps stay as faded trails.
- The camera fits the systems of this step and the previous one, unless "fit everything" is on (the whole map). The map is drawn in the world the replay was compiled in, its systems where the team's map had them (8, Network map): a version's or a brief's replay in the part of the team's map around its systems (4.15); a replay stored before maps grew is drawn in the smallest, 1600×1000. "Unknown origin" sits at the top of the map in the middle of grey space (in the middle of the map when the part of the team's map a replay shows has no grey space), and "Unknown destination" at the bottom.
- Events with no time come last, one per step, with a "time unknown" badge.

**Interactions:**
- **First** (Home): back to before step 1 and pause.
- **Step back** (←): pause and show the previous step without animation.
- **Play**/**Pause** (Space). Play from the last step restarts from the start. The first step starts after 0.15 s; then one step every 4.2 s (Slow), 2.5 s (Normal) or 1.2 s (Fast). The marker takes at most 1.4 s.
- **Step forward** (→): pause and play the next step with animation.
- **Last** (End): jump to the end and pause.
- Clock: "Step **n** of N", the step's time in UTC at its precision ("2026-09-21 14:31:07Z", "…14:31Z", "…14:00Z", or the date), and elapsed time since the first event ("T+3h 42m", "T+12m 5s", "T+2d 4h"); "—" before the first step.
- Slider ("Scrub through steps"): dragging pauses and jumps to the nearest step without animation. Arrow keys on the focused slider move it.
- Ticks under the slider, in their own strip (the slider does not cover them): one per step, filled when played; the first-contact step's tick is red and taller. Each tick's click target is wider than its mark. Clicking a tick pauses and plays that step with animation.
- **Speed** select: **Slow**, **Normal**, **Fast**.
- **Loop** toggle: the last step shows for the speed's time like the others; then the map empties for 0.7 s, and step 1 plays as soon as that rest ends. Turning Loop off while the last step shows stops there.
- **Pause on each step (narrated briefings)** toggle: play one step, then pause.
- **Time-proportional slider** toggle: ticks are placed by real elapsed time, and the wait between steps follows the real gap (between 0.4× and 6× the normal wait). Steps with no time sit at the far right.
- **First contact** (tooltip "Jump to first red-to-blue contact"): shown only when the replay has one; pauses and plays that step.
- **Move the description card**: right panel or bottom.
- **Presentation mode (F)**: full screen for the player, larger text, speed select and zoom buttons hidden. If the browser refuses full screen, the larger layout is applied in place; a browser without the full-screen API does nothing. F again or the browser's Escape leaves full screen.
- Zoom buttons: **Zoom in**, **Zoom out**, and the fit toggle (**Fit everything** / **Follow the action**). Wheel, drag and a double-click on the background (Shift: out) also pan and zoom, with the network map's limits and labels (8, Network map); systems and subnet tiles cannot be dragged, and no subnet is collapsed: a replay draws every system. Hovering a system shows its tooltip.
- **Close replay** X (tooltip "Close replay (Esc)"): shown when the host page allows closing and not in presentation mode. Escape also closes (not while in full screen); a dialog open on top of the player takes the Escape first.
- Keyboard: Space, ←, →, Home, End, F, Escape. Keys are ignored while focus is in a text field, select or slider, and while a modal is open on top of the player. When several players are on screen (the actor page's inline player and its full-screen copy), only the one opened last answers the keyboard; when it closes, the other answers again.

**Description card:**
- Before step 1: **Ready**, "N steps", "Press play (space) to watch what happened, in order. Use the arrow keys to step."
- At a step: the kind (**Delivery**, **Connection**, **Execution**, **Sign-in**, **Persistence**, **Movement**, **Discovery**, **Exfiltration**, **Containment**, **Activity**), "N events" when clustered, **time unknown** when untimed; the title (e.g. "Lateral movement: WKS-FIN-07 → FS-01", "Code execution on WKS-FIN-07", "Activity: 3 events"); the management description (the team's and the {Intel cell}'s replays fall back to the analyst description, shown once, and also show the analyst text separately when it differs); then **Technique** (ID and gloss), **Report** (key and "vN"), **Actor**, **Who** (when it differs from the actor), **When** ("Time unknown" for an untimed step), **Board** ("#n title"; a link where the host page supplies one: the investigator's workspace and campaign replays link to the board, Management to its live view); the evidence: an image the host page supplies a link for as a thumbnail (thumbnails share the card's width; one alone takes all of it), anything else (a text excerpt, a file, an image without a link) as a row across the card naming its kind (**Text excerpt**, **File**, **Image**) over its caption; and a device key strip.
- The legend shows the four states; the TLP badge shows for version replays (team draft replays have none).

**States:** Draft replays carry the "DRAFT REPLAY" watermark. With reduced motion, markers jump to the end and camera moves are instant.

Actor replays (Intel and Management bundles) use the same player: across the COP ("Across the common operating picture") or one tab per enclave ("{team} · enclave n of N"), and "Nothing to replay" / "No accepted reports for this actor yet." when empty.

<!-- src: shared/replay/ReplayPlayer.tsx, shared/replay/ReplayBar.tsx, shared/replay/ReplayCard.tsx, shared/replay/useReplay.ts, shared/replay/engine.ts, shared/replay/ActorReplayView.tsx, shared/replay/replay.css, shared/map/NetworkCanvas.ts, shared/map/canvasModel.ts (mapWorld), shared/map/canvasPlay.ts, shared/format.ts, backend reports/keyframes.py (compile_keyframes, the unknown ends, version_keyframes), environment/map_world.py (cropped), reports/keyframe_steps.py, environment/mapping.py (world_of, served_map_document) -->

### Environment — `/app/w/:wsId/environment`

**Who:** Members. All actions are open to investigators and leads alike.

**Purpose:** What the team knows about the network it defends: systems, subnets, services, trusts, baselines, uploaded diagrams and lists, and COP releases. It seeds the network map and grounds the coach.

**Layout:** Heading **Environment** with the sub-line "What the team knows about the network it defends. It seeds the network map and grounds the coach's questions." and three buttons; then tabs; then the tab's panel.

**Interactions (header):**
- **Import systems CSV** (tooltip "Columns: hostname, ip, role, subnet, owner, criticality, notes, runs_on, kind. You review the rows before anything is added."): opens a file picker (`.csv`). The file goes through the upload-and-review flow: it is uploaded (it appears on the Uploads tab, which opens), read into a proposal at once, and the Map proposal review opens; nothing is added until **Accept N rows**. Column names are flexible (e.g. host/name/computer, ip_address/address, function/type/description, cidr/network, tier, comment, hypervisor/parent, device_type/asset_type). Rows with neither a host name nor an IP are skipped; invalid IPs and CIDRs are dropped. On accept, existing systems are matched by host name, then IP, and updated. Error: "The CSV has no header row" (the upload stays on the Uploads tab). The API's direct import (`POST /workspaces/{id}/environment/systems/import`, applied at once) still exists; the page no longer uses it.
- **Upload diagram or list**: file picker (`.csv`, `.txt`, PNG, JPEG, PDF). Stores the file without reading it; toast "Uploaded"; the Uploads tab opens. A `.csv` or `.txt` file is a systems list; anything else is a diagram, whose declared type and first bytes must both be PNG, JPEG or PDF. Errors: "Diagrams are PNG, JPG, or PDF; asset lists are CSV" (422), "Files are limited to 25 MB" (413; the upload limit, 25 MB by default).
- **Import organization map** (primary; tooltip "Places the result in blue space after review"): file picker (`.csv`, PNG, JPEG, PDF). Uploads and starts reading at once; the Uploads tab opens. A CSV is ready immediately and the review dialog opens. A diagram is read by the map agent in the background (toast "Reading the organization map; you will review it before anything is placed"). Under the `cloud` model policy a diagram first opens the cloud warning (Uploads tab, below): **Cancel** uploads nothing. With the organization's model policy off (the default) the tooltip says so up front ("Your organization's model policy is off, so only a CSV asset list can be read (a diagram needs a model). …"), the file picker offers only `.csv`, and a diagram that still arrives fails at once: the error toast shows the reason, "The organization's model policy is off, so diagrams cannot be read. Upload a CSV asset list instead."
- Tabs: **Systems**, **Subnets**, **Services**, **Trusts**, **Baselines**, **Uploads** (each with a count), and **COP releases** (a count, or "COP releases · N to import" when releases need importing).

**Interactions — Systems tab:**
- **Find a system, address, role, or subnet** search (label, role, identifier values, subnet CIDR).
- **Find duplicates** button, or "N possible duplicates" when the server found some. Toggles an inline duplicates list (the button turns primary while open). See Possible duplicates.
- **Add system**: opens the New system drawer.
- Table: **System** (device badge, name, "+N merged" with the tooltip "Merged: {names}"), **Identifiers** (three, "+N"), **Space** (band badge), **Device** (device type, kind when not a host), **Role**, **Subnet** (name or CIDR), **Runs on** (host name), **COP** (badge "COP", tooltip "Linked to the common operating picture", for systems linked to it). Device, Role, Subnet and Runs on hide on narrow screens.
- Row click or Enter: opens the system panel.
- Empty: "No systems yet" and "Import a systems CSV, upload a diagram, import a COP release, or add one by hand. Events with a source and target add systems too." No match: "No system matches".

**Interactions — Subnets, Services, Trusts, Baselines tabs:**
- Hint line: Subnets "Systems in a subnet sit in its space: blue for our network, grey for outside, red for the attacker's. Other addresses land in blue when internal and grey otherwise, until someone reclassifies them."; Trusts "Trust relationships draw as static lines on the network map."; Baselines "What normal looks like for a system; the coach uses it to question anomalies."
- **Add subnet** / **Add service** / **Add trust** / **Add baseline**: opens the row form dialog (see Dialogs).
- Table columns: Subnets **CIDR**, **Name**, **Space** (a band badge: **Blue (our network)**, **Grey (outside)** or **Red (attacker)**), **Notes**; Services **Service**, **System**, **Port**, **Notes**; Trusts **From**, **To**, **Kind of trust**, **Notes**; Baselines **System**, **Normal behaviour**.
- Row click: opens the row form to edit.
- A system name in a row is a link-style button that opens the system panel (without opening the form). A deleted or merged system shows "(merged or removed)".
- Trash icon: opens the delete confirmation.
- Adding, editing or deleting a subnet re-bands every system in the workspace (a system in a subnet takes the subnet's space, so a red subnet makes its systems red; a hand-set band stays, 4.5). A deleted subnet's systems leave it, for the most specific remaining subnet that holds their address, if any. So do the systems of a subnet whose CIDR is edited to one that no longer holds any of their addresses; a system with no address stays in the subnet a person put it in.
- Empty: "No subnets yet" (and so on).

**Interactions — Uploads tab:**
- Table: **File** (name, size, an "organization map" badge), **Kind** (Diagram / Systems list), **Status** (uploaded, processing, proposal ready, accepted, discarded, failed; with the proposal summary such as "12 machines, 3 subnets, 4 links proposed" and any error text), **Uploaded** (age), and an action:
  - **Review** (proposal ready): opens the proposal review dialog.
  - **Build map from this** (uploaded, failed or discarded): a CSV or text list becomes a proposal at once and the review opens; a diagram goes to the map agent (toast "The map agent is reading the diagram; you will be notified"), or fails with the model-policy message. Under the `cloud` model policy a diagram first opens the cloud warning: **Cancel** sends nothing.
  - The cloud warning (dialog **Send this diagram to a cloud model?**): **The map agent reads it with a cloud model. PII redaction covers text only, so the image is sent as it is, with every name, address and label drawn on it. A CSV asset list needs no model.** **Cancel** / **Send it** (which builds the map, or uploads the organization map). Asset lists, and diagrams under the `local` or `off` policy, go without it. "This upload is already being processed" (409) if it is running. The button spins until the list has reloaded with the upload's new status, so a second click queues no second job.
  - "reading…" with a spinner while processing.
  - Nothing once accepted.
- A failed diagram read shows "The map agent could not read this diagram: {reason}. A CSV asset list needs no model."; for a diagram too big to read, the message in Part 5 (map agent); or, once the map agent has given up after several tries, "The map agent failed to read this diagram several times. Build the map again to retry, or upload a CSV asset list instead."
- Empty: "No uploads yet" and "Upload a network diagram (PNG, JPG, PDF) or a systems list (CSV). Nothing enters the map until you review it."

**Interactions — COP releases tab:** see COP releases list.

**States:** Loading shows a spinner. A failed load shows "Could not load the environment" with the error and **Try again**.

**Live updates:** The page re-fetches on any workspace message, so an upload's status changes when the map agent finishes (there is no separate notification). Edits to services, trusts and baselines do not announce themselves; other viewers see them on their next refresh.

<!-- src: investigator/environment/EnvironmentPage.tsx, investigator/environment/EnvironmentHeader.tsx, investigator/environment/useEnvironmentImports.ts, shared/map/cloudDiagram.tsx, investigator/environment/SystemsTable.tsx, investigator/environment/EnvListPanel.tsx, investigator/environment/fields.ts, investigator/environment/UploadsTable.tsx, backend environment/routes/, environment/rows.py, environment/uploads.py, environment/proposals.py, environment/mapping.py, agents/map_agent.py -->

### COP releases list — Environment, **COP releases** tab

**Who:** Members.

**Purpose:** Every Common Operating Picture release the {Intel cell} delivered to this workspace, and whether the team imported it. Releases above the reader's TLP clearance are left out (a member with AMBER clearance doesn't see a RED release), and so are their diff, import and lookup (404).

**Interactions:**
- Table: **Release** ("v{n}", title, TLP badge, the release note, "N systems · N subnets · N TTP lines", the TTP lines only when there are some), **Layers** (the layers' codes as stored, such as "baseline, red_infra"; hidden on narrow screens), **Published** (age; full time in the tooltip), **Your map** ("imported {age}", plus the pending summary when an import would add or change systems; or a **not imported** badge), and a button **Review and import** (primary, when the release needs importing) or **Review**. The button opens the COP import dialog.
- Only the newest release gets a computed pending summary; older ones are judged only by whether they were ever imported.

**States:** Loading spinner. A failed load shows "Could not load the COP releases" with **Try again**. Empty: "No COP releases yet" and "When the {Intel cell} releases the common operating picture to this team, it shows up here to review and import."

<!-- src: investigator/cop/CopReleaseList.tsx, investigator/cop/releases.ts, backend cop/router.py (team_releases) -->

### Plan — `/app/w/:wsId/plan`, `/intel/plan/:wsId`, `/management/plan/:wsId`

**Who:** Members, in the investigator; the {Intel cell} and {Management}, for any {workspace}, under **Plans** in their own areas (2.21). Each sees the same plan, with what they may do on it.

**Purpose:** The team's question-driven hunt: what it thinks is happening (the working theory), what {Management} needs to know, what it knows (facts and assumptions), and what it thinks the actor did at each stage (its hypotheses by ATT&CK tactic).

**Layout:** Heading **Plan** with "What this {workspace} thinks is happening, and what it knows." (in the {Intel cell}'s and {Management}'s areas the heading is "Plan · {workspace name}", and at the right, when there are several {workspaces}, a picker of every {workspace} by name, named {workspace}, "{name} · change waiting" for one with something on its plan waiting for a decision; as wide as its longest name up to 260 px, cut with "…" past that, the whole name in its tooltip). At the right of the heading, once the plan has loaded, is the page's primary button: **Add a hypothesis** ({Management} and the {Intel cell}) or **Suggest a hypothesis** (anyone else). Then come three blocks, each a panel whose heading folds it to one line (remembered in this browser, `bluemeld.plan.fold.<block>`):
- **Working theory**, with who wrote it and when beside the heading, then **N earlier versions**, which opens **Versions of the working theory**: every version newest first, the current one marked **Current**, each with who wrote it and when and, for an approved suggestion, who approved it. The theory at the body size and a reading width (75 characters), cut to three lines with **Show more** / **Show less** only when the cut hides something. A change waiting for approval shows beside it (wider than 1100 px) or under it: **Waiting for approval**, "Suggested by {name, or you}, {when} · adds N words, removes N words" (and, for anyone who doesn't decide it, "· {Management} or the {Intel cell} decides"), with **Approve** and **Decline** for someone who decides and **Withdraw** for whoever suggested it at the right; then its words marked against the working theory, added ones underlined and removed ones struck through (no marks and no count when the texts are too long to compare quickly, past a million word pairs; two theories at the 4,000-character limit are well under it). Folded, it shows "…" and the passage from a few words before its first change, so the change is in view; **Show more** opens the whole.
- **What {Management} needs to know**, with "N requirements · N answered · N suggested" beside the heading (the last part while any wait; nothing while there are none; when it wraps, each part stays whole) and **Suggest a requirement** ({Management}: **Add a requirement**, disabled at 20 with "The list is full at 20. Close a requirement to add or approve another." as its tooltip and under the list), which opens the dialog of the Requirements page (Part 10). Each requirement on the list, numbered in order, the first seven and **Show all N** / **Show the first seven**; the whole line is one button that opens it: its words, "Answered for {workspace name} · {confidence} confidence" (or "Answered for the incident · …", when only the incident's answer exists; "Not answered yet" when neither does) under them, and at the right where it stands for this {workspace}: **Answered** (green) when the {workspace} has its own answer, otherwise the incident's status as the Requirements page shows it (**Answered** green; **Needs a fresh answer** or **Open** amber); "N answered" counts the **Answered**. Then, under **Waiting for approval (N)**, the suggestions waiting, oldest first, the first three and **Show all N** / **Show the first three**: a dashed "+" for the number, the words, "Suggested by {name, or you}, … ago", and **Approve** and **Decline** ({Management}; **Approve** disabled with the same tooltip while the list is full) or **Withdraw** (whoever suggested it). None at all: "No requirements yet. {Management} sets them; anyone can suggest one."
  - A requirement opens **Requirement N**: its words, where it stands for this {workspace} (the badge its line shows, then "for {workspace name}" when the {workspace} has its own answer, "for the incident" when the incident's answer is the one that counts, nothing while it is open), **The answer for {workspace name}** (or "Not answered for {workspace name} yet."), **The incident's answer** (or "Not answered yet."), each answer with "{confidence} confidence · {name}, … ago", **Why it matters** ("Not given." when empty), **Hypotheses that would help answer it** (below); **Answer for {workspace name}** / **Change the answer for {workspace name}** for {Management} and the {Intel cell}, which opens the answer dialog for that {workspace} alone, starting from its answer; and **Close**.
  - A suggestion opens **Suggested requirement**: its words, "Suggested by {name, or you}, … ago. It joins the list once {Management} approves it.", **Why it matters**; **Approve** and **Decline** or **Withdraw** as on its line (a decision closes the dialog; a refusal keeps it open with the reason in a toast), and **Close**.
  - **Hypotheses that would help answer it**, in a requirement's dialog: each hypothesis on this {workspace}'s plan that supports it, in the order of the plan, with its tactic and what testing has shown, the first five and **Show all N** / **Show the first five**; "No hypothesis would help answer it yet." or "The plan has no hypotheses yet."; "Could not load the hypotheses" with **Try again**. {Management} and the {Intel cell} have **Choose hypotheses** (hidden while the plan has none), which opens **Hypotheses for requirement N** in its place: the requirement's words and every hypothesis on the plan to tick, under its tactic (Part 7). What others tie or untie meanwhile shows in the ticks, and only the ones this person changes are theirs. **Save**, once the ticks differ: "Hypotheses saved", and the requirement's dialog is back; **Cancel** or Escape also goes back to it. Refused: the toast gives the reason and the ticks stay.
  - Either dialog follows the live updates: its words, answers and number change as they change, and it closes once the requirement leaves the list or the suggestion is decided or withdrawn. The answer dialog, once open, stays open (saving then says why it can't).
- **What we know**, with "N facts · N assumptions" beside the heading (none while both are empty): **Facts** and **Assumptions** side by side (one above the other below 860 px), each with a box under its heading, "Add a fact and press Enter" / "Add an assumption and press Enter", then its items newest first, the assumptions ruled out last, the first five and **Show all N** / **Show the newest five**. Each item: its text; who added it and when, and its source ("No source yet · **Add one**" for a fact without one, "Nothing tests it yet" for an assumption without one); an assumption ruled out is struck through and dimmed, with a **Ruled out** badge and who ruled it out; **More actions** (opening above the button when there is no room below): **Edit**, **Rule it out** / **It is not ruled out** (assumptions), **Remove…**.

Under the blocks, once the working theory has loaded (or failed to):
- **Tactics**, with "N of N have a hypothesis" and, while any tactic has TTP reports and no hypothesis on the plan, "N tactics have TTP reports but no hypothesis" in the warning colour: a cell for every ATT&CK tactic the server lists, in the matrix's order, seven to a row; below 1100 px two to a row, each tactic's counts on one line under its name. A cell has the tactic's name; "N hypotheses" (those on the plan), or "No hypothesis yet" and a dashed border; what waits, while any does: "N suggested" (hypotheses), "N changes waiting" (changes to them), or "N waiting" when there are both; and "N TTP reports" (2.21) when there are any, with a warning sign and colour when no hypothesis on the plan is under the tactic. Its tooltip says what the tactic covers ("How the actor got in"), for the tactics BlueMeld has words for. Choosing a cell shows that tactic alone, and choosing it again shows them all; so does **Only {tactic}** (with an ×) above the list.
- **Hypotheses**, with "N hypotheses" (those on the plan; "N of N hypotheses" while a tactic is chosen) and, while anything waits, **N waiting for approval**, which shows only what waits, its tactics open, until **Only what is waiting** (with an ×) or the last decision shows all of them again. Below it, the hypotheses in groups, one for each tactic that has any, in the matrix's order (with one chosen, that tactic alone, also when it has none). A tactic's heading folds its group; **Fold every tactic** / **Open every tactic** does all of them, when there are two or more and none is chosen. Nothing remembers the folds: a plan with more than 30 hypotheses opens with every tactic folded, and any other with every tactic open. Beside the heading is what the tactic covers (folded, or with no words for it: "N hypotheses · N TTP reports"), what waits as its cell says it, and, while it is open, **Add** / **Suggest**, which starts the dialog under that tactic. A tactic chosen with no hypothesis: "No hypothesis yet. What do you think the actor did at this stage?", or "No hypothesis yet, though N TTP reports are filed under {tactic}."
  - **A hypothesis**: its words (dimmed once refuted); at the right what testing has shown, **Testing** (blue), **Supported** (green) or **Refuted** (grey), and a pencil; then "Why: …", cut to three lines with **Show more** / **Show less**, and "Requirement N" for each requirement it supports, whose words are its tooltip. Those on the plan come first, then those suggested, each oldest first.
  - **The pencil**: **Edit the hypothesis** for {Management} and the {Intel cell}; **Suggest a change to the hypothesis** for anyone else; **Edit your suggestion** on a hypothesis one suggested. Someone else's suggestion has none, and nor, for anyone who doesn't decide, has one that someone else's change waits on.
  - **A suggested hypothesis** has an accent bar and, in place of what testing has shown, **Waiting for approval**, "Suggested by {name, or you}, {when}" (and, for anyone who doesn't decide it, "· {Management} or the {Intel cell} decides"), with **Approve** and **Decline** for someone who decides, or **Withdraw** for whoever suggested it, at the right.
  - **A suggested change** shows under the hypothesis it would change, with the same line and buttons, then each field it sets to something else: **Hypothesis** and **Why** marked word by word as the working theory's are, **Tactic** and **Requirements** with what goes struck through and what comes underlined. When the hypothesis has come to say the same since: "The hypothesis says this already." When it sets other requirements and they couldn't be loaded: "It changes these, but they could not be loaded."
  - **The focus** goes, when the button that had it is gone (what it decided is decided, or a dialog's opener has left the page), to the hypothesis it was on, or to the list's heading when that is gone too; the page doesn't scroll.

**Interactions:**
- **Change** (for {Management} and the {Intel cell}) or **Suggest a change** (anyone else) opens the theory in place for writing at the reading width, six lines tall and growing with the text up to 60% of the window's height (then it scrolls), its buttons at its right edge; someone whose own change is waiting starts from that change. One line under it says "This replaces your change that is waiting for approval." when it does, then what saving does, or until the words differ "Change the words to save them." / "Change the words to send them."; **Save** / **Send for approval** is enabled once they differ, and Ctrl+Enter sends it. Saved: "Working theory saved" or "Sent for approval". Refused (someone else's change already waiting, 2.21): the toast gives the reason and the words stay.
- With no working theory: "No working theory yet. Write down what the team thinks is happening, even if it is a guess; it changes as the answers come in." with **Write the working theory** or **Suggest a working theory** (hidden while a suggestion waits).
- **Approve** / **Decline** / **Withdraw**: "Change approved" / "Change declined" / "Your change withdrawn".
- Enter in an add box saves the item and empties the box; the new item shows at the top of its list, marked for a moment (a bar instead of a fade when reduced motion is asked for). A refused one keeps the words and toasts the reason. **Edit** opens the item in place (its text, and **Source (optional)**; **Cancel** / **Save**), scrolled into view; **Add one** opens it with the cursor in **Source**. **Remove…** asks "Remove this fact?" / "Remove this assumption?" first, saying "It is removed for the whole team." and, for an assumption, "To keep it on record as wrong, rule it out instead."
- **Add a hypothesis** / **Suggest a hypothesis** / a hypothesis's pencil opens its dialog, titled **Add a hypothesis**, **Suggest a hypothesis**, **Edit the hypothesis**, **Suggest a change to the hypothesis** or **Edit your suggestion**. It follows the hypothesis while it is open: a suggestion of one's own that is approved meanwhile becomes a change to it. Its fields: **What you think the actor did** (hint "Write it as a statement the team can test."); **Tactic**, every tactic by name and what it covers ("Choose a tactic" until one is chosen, for a new one not started under a tactic); **Why you think so (optional)**; for {Management} and the {Intel cell} editing one, **What testing has shown** (**Testing**, **Supported**, **Refuted**) beside the tactic; and **The requirements it would help answer**, the requirements on the list to tick ("There are no requirements yet."; when they can't be loaded, "Could not load the requirements" with **Try again** in their place).
  - Someone whose own change is waiting starts from that change, and the change they send takes its place.
  - For anyone but {Management} and the {Intel cell}, a line at the foot says who approves it: "{Management} or the {Intel cell} approves it before it joins the plan." (… "before it changes the plan." for a change), or "It replaces your change that is waiting." or "It replaces your suggestion." and "{Management} or the {Intel cell} approves it." when it does.
  - **Add**, **Save** or **Send for approval** is enabled once it has words and a tactic and says something new (one's own change that says again what the plan says: "The plan says this already. Withdraw your change to take it back."). An edit sends only the fields that were changed, so it never undoes what someone else changed meanwhile. Saved: "Hypothesis added", "Hypothesis saved", "Hypothesis sent for approval" or "Change sent for approval". Refused (2.21): the toast gives the reason, and the dialog stays with everything in it.
  - **Remove from the plan…** ({Management} and the {Intel cell}, editing one) asks "Remove this hypothesis?" in the dialog's place: its words, "It is removed from the plan for the whole team.", and "{name}'s change to it, waiting for approval, is declined." when one waits. **Remove**: "Hypothesis removed". **Cancel** goes back to the dialog as it was.
- **Approve** / **Decline** / **Withdraw** on a suggested hypothesis: "Hypothesis approved: it is on the plan" / "Hypothesis declined" / "Your hypothesis withdrawn"; on a suggested change, as on the working theory's. While one is under way, the other is off. A refusal's reason is its toast.

**States:** Loading spinner; the hypotheses wait for the requirements they name. A failed load shows "Could not load the plan" (or "Could not load the requirements", in its block, or "Could not load the hypotheses", in their place) with the error and **Try again**. Empty lists: "No facts yet. Add what the team has confirmed; its source can follow." / "No assumptions yet. Write down what the team takes for granted, so that it can be tested." No hypotheses: "No hypotheses yet", what a hypothesis is (Part 7) and "Write down what you think the actor did at each stage, under its tactic, and why you think so.", with **Add a hypothesis** / **Suggest a hypothesis**.

**In the {Intel cell}'s and {Management}'s areas:** **Plans** (after **Overview** / **Dashboard**, with a count of the {workspaces} with something on their plan waiting for a decision, a change to the working theory, a suggested hypothesis or a change to one, each {workspace} once, `GET /plans/waiting`; none at 0) opens `/plan`, which goes to the plan of the {workspace} this browser opened there last, else of the first {workspace} (the first one added); the browser remembers the {workspace} (`bluemeld.plan.ws`). Choosing another in the picker opens its plan; anything left open (an editor, a dialog) stays with the first. Its {workspaces} come from `GET /teams`. With none: "No {workspaces} yet" and "Each {workspace} has a plan. It appears here once the admin adds one." A {workspace} that isn't in the incident: "Plan not found", "That {workspace} isn't in this incident." with **Open another {workspace}'s plan**, and the picker offers "Choose a {workspace}". The {workspaces} failing to load: "Could not load the {workspaces}" with **Try again**.

**Live updates:** a `plan` message on the workspace topic re-fetches the working theory, what we know and the hypotheses; a `requirements` message, the requirements and the hypotheses, which name them; and a message that a TTP report was drafted, edited, submitted, withdrawn or decided on one of the team's boards (an `investigation` one whose `what` is `ttp` or `status`), the hypotheses, for the tactics' counts. In the {Intel cell}'s and {Management}'s areas, every `intel` / `mgmt` message does (a `plan` one names its {workspace}); no message there tells of a drafted report, so the hypotheses are also read again every 30 s.

<!-- src: investigator/plan/TeamPlanPage.tsx, investigator/Entry.tsx, backend plan/router.py (plans_waiting), plan/service.py (teams_waiting), shared/plan/ (AreaPlanPage.tsx, TeamPlan.tsx, PlanTop.tsx, WorkingTheory.tsx, ClampedText.tsx, useClamp.ts, wordDiff.ts, TheoryVersions.tsx, PlanRequirements.tsx, PlanSuggestions.tsx, RequirementDetails.tsx, standing.ts, WhatWeKnow.tsx, KnownRow.tsx, PlanBlock.tsx, bits.tsx, data.ts, useFold.ts, AddHypothesis.tsx, HypothesisDialog.tsx, useHypothesisForm.ts, PlanHypotheses.tsx, TacticStrip.tsx, TacticSection.tsx, HypothesisRow.tsx, SuggestedChange.tsx, SupportingHypotheses.tsx, VerdictBadge.tsx, hypotheses.ts, tactics.ts, verdicts.ts, useTacticFolds.ts, useFocusKept.ts, listData.ts, plan.css, plan-requirements.css, plan-tactics.css, plan-list.css), shared/ui/FilterChecklist.tsx, shared/requirements/ (data.ts, RequirementDialog.tsx, AnswerDialog.tsx, SuggestionsPanel.tsx), shared/teams.tsx (useTeams), investigator/WorkspaceLayout.tsx, intel/IntelApp.tsx, intel/keys.ts (plan), management/ManagementApp.tsx, management/data.ts (mk.plan) -->

### Bulletins — `/app/w/:wsId/bulletins`

**Who:** Members.

**Purpose:** Read releases from the {Intel cell} to this workspace and start a hunt from one. Only bulletins within the reader's TLP clearance are listed; starting from one above it is 404 "The bulletin was not found".

**Layout:** Heading **{Bulletins}** with "Releases from the {Intel cell} to this {workspace}."; a column of bulletin cards, newest published first.

**Interactions:**
- Opening the page marks every listed bulletin as seen in this browser; the navigation badge clears.
- Each card: title, TLP badge, age; "For: {target class}"; body; a callout "**What to look for.** {text}"; **Techniques** (badges linking to the technique page); **Released indicators** table (type badge with the full type and subtype in its tooltip, value, note). Each part shows only when the bulletin has it.
- **Start {investigation} from this {bulletin}** (when no board in this workspace was started from it): creates an open board titled "Hunt: {bulletin title}" whose first card reads "Started from {title}", the "what to look for" text (or the body), and the released indicators; then opens it. One board per {bulletin} and workspace: when someone else started one meanwhile, the server returns that board (200, `existing: true`) instead of creating a second, and the page toasts "#n was already started from this {bulletin}; opening it" and opens it (a merged board leads to the board it was merged into). Spinner while running; error toast on failure ("The bulletin was not found" if it was withdrawn from the workspace).
- **Open #n, started from this** (when one exists): opens that board.

**States:** Loading spinner. Empty: megaphone, "No {bulletins} yet". A failed load shows "Could not load the {bulletins}" with the error and **Try again**.

**Live updates:** New bulletins appear, and the nav badge counts them, as soon as they are published to the workspace.

<!-- src: investigator/BulletinsPage.tsx, investigator/bulletinsSeen.ts, investigator/WorkspaceLayout.tsx (unseen count), backend bulletins/router.py, bulletins/service.py -->

### ATT&CK matrix — `/app/w/:wsId/attack` (`?campaign=<id>` or `?actor=<id>`)

**Who:** Members.

**Purpose:** The Enterprise ATT&CK matrix, with how many of the team's TTP reports cover each technique, for all reports or for one campaign or threat actor, so stages with no evidence stand out.

**Layout:** Heading **ATT&CK reference** with the sub-line "Enterprise matrix. Numbers show how many of your team's TTP reports cover a technique" (plus ", for the reports chosen on the right; stages with none are the gaps" when filtered); a filter select, a search field, a sub-techniques checkbox; then one column per tactic.

**Interactions:**
- Whose reports select (aria "Whose reports"): **All of our TTP reports**; group **One campaign** (each campaign, "(closed)" for closed ones; shown only when the team has campaigns); group **One threat actor** (every actor in the organization; reports on actors merged into it count too). The choice is written to the URL (`?campaign=` or `?actor=`, replacing the history entry; other parameters, such as an open system panel's `?system=`, stay). The mind map's **Open in ATT&CK →** arrives here with `?campaign=`.
- **Find a technique** search: matches the ID or name; while searching, sub-techniques are included.
- **Sub-techniques** checkbox: shows every sub-technique. Without it, a sub-technique shows only when it has reports or matches the search.
- Column header: the tactic name (tooltip: its description) and the number of techniques, or when filtered "N seen" / "no evidence" (the column is styled as a gap when none).
- Technique cell (link to its technique page): ID, name, and a count badge when the team has reports on it or on its sub-techniques: a report on T1059.001 counts on T1059.001's cell and on T1059's. The badge reads the total, with "(N sub)" when some are on sub-techniques; its tooltip reads "N TTP reports", "N TTP reports: X on T1059, Y on its sub-techniques" or "N TTP reports on its sub-techniques", and it is outlined when all of them are on sub-techniques. A column's "seen" count includes such parents. Withdrawn reports do not count. (`GET /techniques?workspace_id=` returns `own_count` for the exact ID and `sub_count` for the sub-techniques.)

**States:** Spinner while tactics and techniques load; a failed load shows "Could not load the ATT&CK matrix" with **Try again**. If the filter's campaigns or threat actors fail to load, "Could not load the campaigns" or "Could not load the threat actors" shows beside the filter with the error and **Try again**; the matrix still works. A campaign of another workspace gives "The campaign was not found" (404), shown as the matrix's load failure.

<!-- src: investigator/AttackPage.tsx (AttackPage), investigator/attack.ts, backend boards/routes/techniques.py (tactics, techniques) -->

### Technique page — `/app/w/:wsId/attack/:techId`

**Who:** Members.

**Purpose:** One technique: the team's reports on it, what a report on it needs, and the ATT&CK reference text.

**Layout:** **Matrix** back button; ID, name and tactics; a **MITRE** external link; three panels.

**Interactions:**
- **Matrix** (with a left arrow): back to the matrix (the filter is not kept).
- **MITRE** (opens a new tab): shown when the technique has a URL.
- **Your team's TTP reports on it**: each report (including sub-technique reports, leaving out withdrawn ones as the matrix does: the page asks `GET /workspaces/{id}/ttp-reports?attack_id=…&include_withdrawn=false`) links to its board with the TTP drawer open: key, title, the sub-technique ID when different, actor badge, completeness meter, status pill. While they load, a spinner; a failed load shows "Could not load the reports" with **Try again**. Empty: "None yet. A TTP report starts from an investigation board." Then "From #n title, #m title" links to the boards behind the reports on exactly this technique.
- **What a report on this technique needs**: the resolved template. "Builds on the base template and {parents}." when it inherits; **Required** fields, with alternatives grouped under "**At least one of:**"; **Recommended** fields. Each field shows its label, a description (e.g. "IP address or Domain, one or more · usually an IOC", "System: where it came from", "Evidence: Log or PCAP, at least 2", "One of: a, b") and its help text. "No template." when none.
- Reference panel: "In plain language: {gloss}.", the description, **Detection**, "Sub-technique of {parent}" (link), **Sub-techniques** (links).

**States:** Spinner while loading. Unknown ID: "Technique not found". Any other failure: "Could not load the technique" with **Try again**. A failed template load (other than "none", a 404) shows "Could not load the template" with the error and **Try again** in its panel.

<!-- src: investigator/TechniquePage.tsx, investigator/TemplateSummary.tsx, backend boards/routes/techniques.py (technique), ttp/routes/templates.py (resolve_template), ttp/routes/reports.py (workspace_ttp_reports) -->

### Actor briefs — `/app/w/:wsId/briefs`

**Who:** Members.

**Purpose:** What the {intel_cell} knows of each threat actor, so the team hunts with the adversary in mind (2.12).

**Layout:** title **Actor briefs**, subtitle "What the {intel_cell} knows of each threat actor: its latest brief, and the techniques the reports behind it show. Look for these on your own network." One panel per curated actor with a brief the Intel lead shared with the teams (`GET /actor-briefs`), by name, showing the latest such brief the reader is cleared for: the name, a kind badge, "also {aliases}"; "Brief v{n}", the TLP chip, "published … ago" (the full time on hover) and "· {change note}"; the text; and **Techniques**, a chip per technique ("T1047 Windows Management Instrumentation") linking to its technique page.

**States:** spinner; "Could not load the actor briefs" with **Try again**; empty "No briefs yet" with "The {intel_cell} hasn't published a brief you can read."

**Live updates:** a brief shared with the teams re-fetches the page (a `briefs` message on the workspace's topic, which re-fetches nothing else).

<!-- src: investigator/BriefsPage.tsx, investigator/data.ts (useTeamBriefs), investigator/WorkspaceLayout.tsx (useWorkspaceLive), backend ttp/routes/briefs.py (team_briefs), ttp/briefs.py (team_briefs, publish_brief) -->

### Standalone exported replay — a downloaded `…-replay.html` file

**Who:** Anyone who has the file. It is produced by the version export "html" format, which the Intel and Management bundles offer (the investigator's TTP drawer offers PDF only). Versions marked TLP:AMBER+STRICT or TLP:RED export as HTML only when an admin allows it ("TLP:{tlp} versions export as standalone HTML only when an admin enables it"); without a built player the export fails with "The standalone replay player is not built; run the frontend build".

**Purpose:** Play a version's replay offline, with no network access and no framework, with the TLP marking on the frame.

**Layout:** Top bar ("BlueMeld replay", "{version title} · v{n}", a TLP stamp in the TLP colour); the map with the description card to its right (below it at 820 px or narrower); a control bar; a footer "{organization} · TLP:{tlp} · generated {time} · plays offline".

**Interactions:**
- Buttons ⏮ (**First (Home)**), ◀ (**Back (←)**), ▶/❚❚ (**Play/pause (space)**), ▶▶ (**Forward (→)**), ⏭ (**Last (End)**). Same behaviour as the in-app player.
- Clock text "Step n of N  {time}  {elapsed}", with the time and elapsed time formatted exactly as in the in-app player (e.g. "2026-09-21 14:00Z" at hour precision, "T+12m 5s").
- Slider ("Scrub"): pauses and jumps to the nearest step.
- Speed select **Slow**/**Normal**/**Fast**; **Loop** and **Pause each** (tooltip "Pause on each step") toggles (highlighted when on); **First contact** (tooltip "Jump to first red-to-blue contact"; only when there is one); ⛶ (**Presentation mode (F)**) toggles full screen (where the browser has the full-screen API).
- Map: wheel zoom, drag pan and a double-click step on the background (Shift: out), with the network map's limits and labels, in the replay's own world (the smallest, 1600×1000, for a replay stored before maps grew); hover tooltips; no zoom buttons.
- Keyboard: Space, ←, →, Home, End, F. There is no Escape action. Keys are ignored while focus is in a text field, the speed select or the slider, as in the app.
- Card: before play "Ready", "N steps" ("1 step" for one), "Press play (space) to watch what happened, in order."; at a step the kind as its code, not the in-app word ("movement", "auth", "exfil"; with "· N events" when clustered), the title, the management description only, **Technique**, **Report**, **Actor**, **Who** (when it differs from the actor), **When**, "Evidence: {captions}", and the device key.

**States:** Not available here, compared with the in-app player: time-proportional mode, card position, zoom and fit buttons, the state legend, the draft watermark, evidence images, analyst text, and close.

<!-- src: replay-standalone/main.ts, replay-standalone/layout.ts, replay-standalone/controls.ts, replay-standalone/card.ts, shared/replay/engine.ts, shared/format.ts (fmtUtc, elapsed), frontend vite.replay.config.ts, shared/map/canvasModel.ts (mapWorld), backend reports/exports/replay.py (replay_html), integrations/routes/exports.py (export_version) -->

### Dialogs and drawers

#### System panel — `?system=<id>` on any `/app/w/:wsId/…` page

**Who:** Members. Every action is open to investigators and leads alike.

**Purpose:** Everything about one system: identity, identifiers, merges and splits, what it runs on, and every investigation, event and TTP report that touches it.

**How it opens:** a click on a map node, a system row or name in the Environment, a system pill on the board or in an event, a duplicate pill, **Open {name}** in a conflict, and so on. The open system is in the URL (`?system=`), so it survives a reload and can be linked. Leaving the page (following any link) closes it.

**Layout:** A right-side drawer over the page. Header: device badge, name; a line with the device type, the kind (when not a host), "{band} space" (with a lock icon when the band was set by hand, tooltip "The band was set by hand and stays put when subnets change"), the role, and a **COP** badge when linked (tooltip "Linked to the common operating picture: COP releases update it, your team's edits are kept"). Close X (**Close panel**). Then an optional merge callout, four tabs, and the tab's content.

**Interactions:**
- Close: X or Escape (Escape is ignored while a dialog or menu is open over it). Focus moves into the drawer on open and back to the opener on close.
- Merge callout, when the id opened is a system that was merged into this one: "**{name}** was merged into this system." and **Undo merge** (toast "{name} is its own system again", or "Merge undone" when the restored system isn't one of this system's listed aliases; the panel then shows the restored system).
- Tabs: **Details**, "N {investigations}", "N events", "N TTP reports".
- **Details → Identifiers**:
  - Each identifier: type label, value (full value in the tooltip), **IOC** or **IOC?** badge, and an × (aria "Remove {value}", tooltip "Remove this identifier"), which removes it at once. "That identifier does not belong to this system" if it no longer is.
  - Add row: type select (**Hostname**, **IP address**, **Domain**, **MAC address**), value field (placeholder "Add a name or address"), **Add** (disabled when empty; Enter also adds). The type is guessed from the value as you type until you pick one yourself. A value that is not an IP address under **IP address** is refused before anything is sent, with the error toast "{value} is not an IPv4 or IPv6 address, or a CIDR range". Server errors: "Systems are identified by IP addresses, host names, domains, or MAC addresses".
  - If the value already identifies another system, a warning callout: "{value} already identifies **{other}**. If they are the same machine, merge them." with **Merge {other} into this system** (toast "{other} merged into {this}"), **Open {other}**, **Cancel**. Typing again clears it.
  - Empty: "No identifiers yet: add a hostname or an address so events find this system."
- **Details → Details** form: **Name**, **Kind** (Host, Virtual machine, Container, Network device, Service, Unknown), **Device** (hint "What the map draws. Automatic reads the role and name."; **Automatic: {inferred type}** or a type grouped Endpoints, Servers, Network, Outside), **Space** (**Red**/**Grey**/**Blue**; hint "Follows the subnets and addresses until you set it here.", or for a hand-set band a lock icon, "Set by hand: stays put when subnets change." and, while the space shown is the stored one, **Make it automatic**, which unlocks it at once, re-bands it from its subnets and addresses and toasts "{name} follows the subnets again: {band} space"), **Subnet** (**(none)** or "name · CIDR"; saving a subnet re-bands the system at once by 4.5's rule: it takes that subnet's space unless its space was set by hand or a blue system was merged into it, and a subnet that holds one of its addresses wins over the one picked; if the subnets fail to load, "Could not load the subnets" with **Try again** in its place), **Role** (placeholder "e.g. Domain controller"), **Owner**, **Criticality** (free text, placeholder "low, medium, high"), **Notes**.
  - Nothing saves until **Save**. With changes, a line shows "Setting the space by hand locks it." (when the space changed) or "Unsaved changes", with **Reset** (back to the stored values) and **Save** (disabled when the name is empty; toast "Saved"). Server errors: "The system kind must be one of …", "That is not a device type BlueMeld knows; pick one from the list", "The band must be red, grey or blue", "That subnet is not in this workspace".
  - Footer: "Added by {source} · first seen {age}".
- **Details → Runs on**: the host as a pill (click opens it) or "Not a guest of another system."; **Pick a host** / **Change host** opens the Pick a host dialog; **Clear** removes the host. Choosing a host turns a "Host" kind into "Virtual machine". Error: "That would make a system run on itself". **Guests running on it**: pills (click opens each).
- **Details → Merged into this system** (when it has aliases): each alias with **Undo merge** (toast "{alias} is its own system again").
- **Merge into…**: opens the Merge into dialog.
- **Split…**: disabled with fewer than two identifiers (tooltip "Split needs at least two identifiers"; otherwise "Move some identifiers to a new system"); opens the Split dialog.
- **{Investigations}** tab (titled with the count, "N {investigations}"): each investigation that has events on the system or has one of its identifiers confirmed: "#n title" (link to the board), a status badge when not open, "N events · {age}". Empty: "No investigation names this system yet".
- **Events** tab: every event on this system and its aliases in time order: the board link, a badge **vetted** (tooltip "Cited by a report {Management} has") or **in progress** (tooltip "Not yet in a report {Management} has"), and the event summary. Clicking another system's pill in an event opens that system. Empty: "No events on this system yet".
- **TTP reports** tab: each non-withdrawn report naming the system: key, title, technique (links to the board with the TTP drawer), status pill (Draft, Under review, Returned, Accepted), and the system's role (source, target, affected). Empty: "No TTP report names this system yet".

**States:** Spinner while loading. Unknown or invisible id: "System not found" with the error text; any other failure shows "Could not load this system" with **Try again** (the Events tab likewise, "Could not load the events").

**Live updates:** The panel re-fetches on workspace messages. In the Details form, fields the user has not changed follow other people's saves at once (so they never show as "Unsaved changes"); fields the user changed keep what they typed, and **Save** sends only those.

<!-- src: investigator/systems/SystemPanel.tsx, investigator/systems/Drawer.tsx, investigator/systems/SystemDrawer.tsx, investigator/systems/SystemHead.tsx, investigator/systems/SystemDetails.tsx, investigator/systems/Identifiers.tsx, investigator/systems/IdTypeSelect.tsx, investigator/systems/useGuessedType.ts, investigator/systems/conflict.ts, shared/observables/classify.ts (invalidValue), investigator/systems/SystemDetailsForm.tsx, investigator/systems/useSystemDraft.ts, investigator/systems/RunsOnSection.tsx, investigator/systems/SystemInvestigations.tsx, investigator/systems/SystemEvents.tsx, investigator/systems/SystemTtps.tsx, investigator/systems/context.tsx, backend environment/routes/systems.py (system_hub, patch_system, add_identifier, remove_identifier, merge_systems, unmerge_system, split_system, system_events), environment/hub.py, environment/systems.py -->

#### New system drawer — **System** on the map, **Add system** in the Environment

**Who:** Members.

**Interactions:**
- **Identifier** (hint "A hostname, IP address, domain, or MAC address. Events that name it land on this system."): type select and value (focused). The type is guessed from the value as you type until you pick one yourself (or the drawer was opened with a type).
- If the value already identifies a system (the server says so on **Add system**): "{value} already identifies **{other}**." with **Open {other}** (no merge offer here). Typing in the identifier clears it.
- **Name** (hint "Defaults to the identifier."; placeholder shows the identifier or "e.g. WKS-FIN-07").
- **Kind**, **Device** (hint "What the map draws."), **Space** (**Automatic**/**Red**/**Grey**/**Blue**; hint "Worked out from your subnets and the address." or "Set by hand: stays put when subnets change."), **Role** (placeholder "e.g. C2 server, file server"), **Runs on (optional)** (every system; if they fail to load, "Could not load the systems" with **Try again** in its place), **Notes**.
- **Cancel** closes; **Add system** (disabled without a name or identifier) creates it, toast "{name} added", and opens its system panel. A value that is not an IP address under **IP address** is refused before anything is sent, with the error toast "{value} is not an IPv4 or IPv6 address, or a CIDR range". A system with no identifier and automatic space is placed in blue. Error: "Give the system a name or an identifier".
- Escape or the X closes.

<!-- src: investigator/systems/NewSystemDrawer.tsx, investigator/systems/useNewSystem.ts, investigator/systems/useGuessedType.ts, shared/observables/classify.ts (invalidValue), backend environment/routes/systems.py (create_system), environment/system_edits.py -->

#### Merge systems dialog — from the map selection, **Merge…** on a duplicate, or Merge into…

- Title **Merge systems**; text "These are one machine. Pick the one to keep: the others become its aliases, and their identifiers, events, and TTP reports point to it."
- A radio list of the systems (band dot, name, **keep** or **alias** badge).
- Footer "You can undo this from the survivor's panel.", **Cancel**, **Merge N into {name}**. Success: toast "{names} merged into {name}"; every map and list refreshes. Errors: "Systems must be in the same workspace" and others as toasts.

<!-- src: investigator/systems/MergeDialog.tsx, backend environment/merges.py (merge) -->

#### Merge into dialog — **Merge into…** in the system panel

- Title "Merge {name} into…", text "Pick the system {name} really is. You choose which one to keep next.", and a system picker (excluding this system). Picking one opens the Merge systems dialog with the picked system preselected as the one to keep; after merging, the panel shows the survivor.

<!-- src: investigator/systems/MergeInto.tsx -->

#### Split dialog — **Split…** in the system panel

- Title "Split {name}"; text "Pick the identifiers that belong to a different machine. They move to a new system; events that name them follow."
- One checkbox per identifier; **Name of the new system** (placeholder: the first picked value, else "defaults to the first identifier").
- **Cancel**; **Move N identifiers to a new system** (disabled with none or all picked). Success: toast "{new} is now a separate system" and the panel opens the new system. Errors: "Pick identifiers of this system", "Pick at least one identifier to move".

<!-- src: investigator/systems/SplitSystem.tsx, backend environment/merges.py (split) -->

#### Pick a host dialog — **Pick a host** / **Change host**

- Title "What does {name} run on?" and a system picker (excluding the system and its guests; the current host is highlighted). Picking closes the dialog and saves at once, with no toast; a failure toasts.

<!-- src: investigator/systems/SystemDetails.tsx, investigator/systems/RunsOnSection.tsx -->

#### System picker (inside dialogs)

- Search "Find a system by name, address, or role" (focused); up to 200 systems with band dot, name, role and up to two other identifiers; click to pick. "No systems match." Spinner while loading; a failed load shows "Could not load the systems" with **Try again**.

<!-- src: investigator/systems/SystemPicker.tsx -->

#### Possible duplicates — **Find duplicates** on the map (dialog) or in the Environment (inline)

- Up to 50 pairs of systems that look like one machine, most reasons first. Never merged automatically. Each pair: two system pills joined by "and" (tooltip "Open {name}"; click opens the system; in the map dialog this also closes the dialog) and **Merge…** (opens the Merge systems dialog). Reasons listed underneath: "{a} resolves to {b}", "{short} is the short name of {fqdn}", "{a} and {b} appear together as host and destination".
- Loading: "Looking for duplicates…". A failed load shows "Could not look for duplicates" with **Try again**. Empty: "No likely duplicates" and "Systems that share a name, resolve to one another, or appear together on a log line show up here."

<!-- src: investigator/systems/MergeSuggestionList.tsx, investigator/space/networkmap/MapDialogs.tsx, backend environment/merges.py (merge_suggestions) -->

#### Reset the whole map confirmation — **Layout** on the map (a lead's only)

- Title "Reset the whole map?"; body "Every system goes back to the automatic layout (red, grey, blue by subnet) for everyone in this {workspace}, and every arrangement people made is lost." ({workspace} in the organization's word, lower case); **Cancel**, **Reset**. Clears every saved position in the workspace (`POST /workspaces/{ws}/map/reset-positions` without a subnet). A failure shows inside the dialog, which stays open.

#### Reset this subnet confirmation — **Reset this subnet** in a subnet tile's menu

- Title "Reset this subnet?"; body "The systems of {tile label} go back to the automatic layout for everyone in this {workspace}. The rest of the map stays as it is."; **Cancel**, **Reset**. Clears the saved positions of the systems in the subnet's tiles, in every column they sit in (guests with no subnet of their own included), and of systems merged into them (`POST /workspaces/{ws}/map/reset-positions` with `{subnet_id}`). Any member may. A failure shows inside the dialog, which stays open.

<!-- src: investigator/space/networkmap/MapDialogs.tsx (ResetLayout), investigator/space/networkmap/TileMenu.tsx -->

#### Event-line dialog — clicking an events line with several investigations

- Title "{source} → {target}" (for an events line merged between collapsed subnets, the two places it joins as drawn: "{subnet} → {subnet}", or a system where one end shows); "N events: {kinds}"; one link per investigation ("#n title", or "Open the board"). A click opens the board.

<!-- src: investigator/space/networkmap/EventLineInvestigations.tsx -->

#### New investigation dialog

See the New investigation dialog section above.

#### Environment row form — **Add …** or a row click on Subnets, Services, Trusts, Baselines

- Title "Add subnet", "Edit trust", and so on. Fields by kind (a subnet's **Space** select, **Blue (our network)**, **Grey (outside)** or **Red (attacker)**, is Blue when adding; system fields are selects of every system by name and role, with "—" for none; **Normal behaviour** is a text area).
- **Cancel**; **Save** (spinner). No client-side checks. Server errors as toasts: "The subnet must be a network in CIDR form, such as 10.0.0.0/24", "A trust needs two systems", "That system is not in this workspace". The CIDR is normalized (e.g. 10.4.1.7/24 is stored as 10.4.1.0/24).

<!-- src: investigator/environment/RowForm.tsx, investigator/environment/fields.ts, backend environment/rows.py (_validate, _band_from_is_blue, WorkspaceRows), environment/routes/rows.py (env_create, env_update) -->

#### Environment delete confirmation — trash icon in a row

- Title "Delete this {subnet|service|trust|baseline}?"; body "Systems are re-banded from the subnets that remain." for subnets, else "It is removed from the environment and the map."; **Cancel**, **Delete** (danger). A failure shows inside the dialog, which stays open.

<!-- src: investigator/environment/EnvironmentPage.tsx -->

#### Map proposal review — **Review**, **Build map from this**, or after **Import organization map**

- Title "Map ready: {summary}" ("Map proposal" while loading). A failed load shows "Could not load the proposal" with **Try again**.
- An editable table, one row per proposed machine: **Hostname**, **IP**, **Role**, **Subnet**, **Runs on** (text fields), **Kind** (**(host)** or a kind), the proposed band badge and an **exists** badge (tooltip "Already a system: the row updates it") for diagram proposals, and a trash icon (aria "Remove row"; removes the row). Under the table: "Subnets: …" and "Links: N (a→b, …)" (the first six links, then "…").
- Footer note: "Accepted rows are placed in blue space." for an organization map, else "Nothing enters the {workspace} map until you accept."
- **Discard**: marks the upload discarded (no confirmation) and closes. A failure shows as an error toast, and the dialog stays open with the proposal.
- **Accept N rows** (disabled until loaded): applies the rows, subnets and links. Success: toast "Accepted: N new systems, N subnets, N links". Error: "This upload has no proposal to accept" (409). Discard and Accept run one at a time: while one is in flight, both buttons are disabled.
- An identifier that already names another system is skipped and left for a merge suggestion.

<!-- src: investigator/environment/ProposalReview.tsx, investigator/environment/UploadsTable.tsx, backend environment/routes/uploads.py (accept_proposal, discard_proposal), environment/inventory.py (apply_proposal) -->

#### COP import dialog — **Review and import** / **Review**

**Who:** Members.

- Title "COP release v{n}". Header: the release title, TLP badge, "published {date}", badges "N new", "N changed", "N same"; the release note.
- While the diff loads, a spinner; a failed load shows "Could not load the release" with **Try again**.
- Filters (shown when there are values; the layer filter only with two or more layers): **Every layer** (Baseline network, Adversary infrastructure, Actor TTPs), **Every subnet**, **Every zone**; and "N picked" (the ticked rows that are shown, plus "(N more hidden by the filters; only the rows shown are imported)" when ticked rows are filtered out). The filters narrow the import: only ticked rows that are shown are imported.
- Groups **New to your map**, **Changed since your last import**, **Already up to date**, each with a checkbox that picks or unpicks every shown row in it, and a count. New and changed rows start picked. When the filters leave no row: "Nothing matches these filters".
- Each row: checkbox, band dot, name, layer badge (when not baseline), subnet, zone, other identifiers; "Links to your system {name}" when a new row matches an existing system; and for changed rows each field "Name: old → **new**" with a badge "your edit “{value}” is kept" (tooltip "Your team changed this field; the import keeps your value unless you choose to overwrite it").
- When picked systems have local edits, a callout "Your team edited some of these systems. Those edits are kept unless you choose to take the release's value:" with one checkbox per field, "Overwrite name", "Overwrite role", and so on.
- Footer: "Your team's own edits to a system are kept on import."; **Cancel**; **Import N systems** (N = the ticked rows shown) or, once the diff has loaded and no shown row is ticked (including a release with no systems, only TTP lines), **Mark as imported** (tooltip "Nothing is new or changed: record the release as imported", or "Record the release as imported without importing any system" when something is new or changed). Mark as imported sends `mark_only: true`: the release is recorded as imported (audited `cop.marked_imported`) and no system, subnet or edge changes; toast "Marked as imported; no system changed". New or changed rows still count as pending, so the banner can come back.
- Import: the request names the ticked, shown systems (`cop_system_ids`). New systems are created (or linked to an existing system with a matching identifier), with the release's band locked (a changed band, once applied, is locked too); changed fields are applied unless the team edited them (or the field is ticked to overwrite); subnets, hosts and edges come along; the release is recorded as imported. Toast "Imported: N added, N linked to systems you had, N fields updated, N local edits kept" (only the parts that are not zero), or "Imported; nothing needed to change". The banner and lists update.

<!-- src: investigator/cop/ImportDialog.tsx, investigator/cop/ImportFilterBar.tsx, investigator/cop/DiffItem.tsx, investigator/cop/useImportPicks.ts, backend cop/router.py (team_diff, team_import), cop/imports.py (diff, import_release) -->

#### Forget campaign confirmation — **Forget this name…**

- Title "Forget "{name}"?"; body "The boards stay connected on the chart as an unnamed group. The theory and the campaign's questions are removed. {Intel cell} is not affected."; **Cancel**, **Forget it** (danger). The panel returns to the overview. If forgetting fails, the dialog stays open and shows why.

<!-- src: investigator/space/linkchart/panel/CampaignPanel.tsx, backend linkchart/router.py (delete_campaign) -->

#### Generic behaviour of dialogs, confirmations, menus and drawers

- Modals: focus goes to the first field, or to the dialog itself when it has none; Escape, the X (**Close**) or a click on the backdrop closes. Confirmations have **Cancel** and a confirm button that shows a spinner while working and closes when done.
- Menus: open on their trigger, close on Escape or a click outside.
- Drawers (system panel, new system): Escape closes unless a modal or menu is open on top.

<!-- src: shared/ui/Modal.tsx, shared/ui/Confirm.tsx, shared/ui/Menu.tsx, investigator/systems/Drawer.tsx -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| N | Investigation space (any view), not typing, no modal or map/mind-map replay open | Open **New {investigation}** |
| 1 / 2 / 3 | Investigation space, not typing, no modal or map/mind-map replay open | Switch to List / Mind map / Network map |
| Alt+N, Alt+1/2/3 | Investigation space, even while typing (Windows, Linux), no replay open | Same as above |
| Enter | List view, focused row | Open the board |
| Escape | List view, Filters panel open | Close the panel (the focus goes back to **Filters**) |
| Enter (no Shift) | New investigation, Title field | Create |
| Escape | Any modal | Close it |
| Escape | Any open menu | Close it |
| Escape | System panel or New system drawer, no modal or menu on top | Close the drawer |
| Tab, Enter / Space | Network map, focused system | Open its system panel |
| Shift+Enter, Shift+click | Network map, system | Add to or remove from the merge selection |
| Tab, Enter / Space | Network map, focused subnet tile's label strip | Open the tile's menu (collapse or expand, reset this subnet) |
| Tab, Enter / Space | Network map, focused collapse button of a tile | Collapse the subnet |
| Tab, Enter / Space | Network map, focused summary of a collapsed subnet | Expand the subnet |
| Context-menu key, Shift+F10 | Network map, focused label strip, collapse button or summary | Open the tile's menu |
| Right-click | Network map, a subnet tile's label strip, border, collapse button or summary | The tile's menu (collapse or expand, reset this subnet) |
| Escape | Network map with a selection, no modal or panel open | Clear the selection |
| Right-click | Network map, system | Context menu (open, select, move band, back to automatic) |
| Escape | Network map, context menu open (a system's or a tile's) | Close the menu |
| Tab, Enter / Space | Mind map, focused board, observable or group node | Select it |
| Enter | Mind map, focused group label or question badge | Select the group / open its questions |
| Enter / Space | Mind map zoomed out to the overview, focused group label | Select the group and frame it |
| Double-click | Mind map, pinned node (not "as of") | Release the pin |
| Double-click | Mind map, collapsed group (not a closed campaign) | Expand it, also when the size budget collapsed it |
| Double-click / Shift+double-click | Mind map or any network map (network map, COP maps, replays), on the background | Zoom in / out one step about the pointer; each further click in quick succession, another step |
| Enter / Shift+Enter | Mind map, search box | Go to the next / previous match |
| Enter | Environment, Systems tab, focused row | Open the system panel |
| Enter | System panel, identifier value field | Add the identifier |
| Space | Replay player (in-app and standalone) | Play / pause |
| → | Replay player (in-app and standalone) | Pause and step forward (animated) |
| ← | Replay player (in-app and standalone) | Pause and step back |
| Home | Replay player (in-app and standalone) | First (before step 1), paused |
| End | Replay player (in-app and standalone) | Last step, paused |
| F | Replay player (in-app and standalone) | Toggle presentation mode (full screen) |
| Escape | In-app replay player, not in full screen, no dialog over it | Close the replay |

Both players ignore keys while focus is in a text field, select or slider; the in-app player also while a modal is open over it, and when another player was opened after it (only the last one answers).

<!-- src: investigator/space/SpaceView.tsx, shared/ui/hotkeys.ts, shared/ui/escapeLayer.ts, investigator/space/list/InvestigationRow.tsx, investigator/space/list/ListFilterBar.tsx, investigator/space/newinvestigation/NewInvestigationFields.tsx, investigator/space/linkchart/overview.ts, investigator/space/networkmap/useSelectionUpkeep.ts, investigator/space/networkmap/mapHandlers.ts, investigator/space/networkmap/TileMenu.tsx, shared/map/canvasInteraction.ts (bindNodeEvents, bindTileEvents, bindBackground), investigator/space/linkchart/interaction.ts, investigator/space/linkchart/ChartToolbar.tsx, investigator/environment/SystemsTable.tsx, investigator/systems/Drawer.tsx, investigator/systems/Identifiers.tsx, shared/replay/useReplay.ts, replay-standalone/controls.ts -->

---

## 9. Investigator app: the investigation board

The board is the investigator's working page for one investigation. It lives in the `app` bundle under the `/app` base path. Everything below is as built.

**Permission terms used in this part.** The board reads a `permissions` object from `GET /v1/investigations/{id}` (backend `boards/views.py:164-192`). The terms below map to it.

| Term | Meaning (server rule) |
|---|---|
| team | Investigator or lead in the board's workspace. |
| lead | Lead in the board's workspace. |
| Intel | Org role `intel` or `intel_lead`. |
| Intel lead | Org role `intel_lead`. |
| open board | Board status is `draft` or `open` (not `closed`, not `merged`). |
| can link | team or Intel, any status: link the board to another (**Link investigation**, Adjacent's and Peek's **Link**). |
| can post | (team or Intel) and open board. |
| can edit | team and open board. Most structure controls use this. |
| can report TTP | Same as can edit. |
| can raise action | team and status is exactly `open` (not `draft`). |
| can close | lead and status `draft` or `open`. |
| can reopen | lead and status `closed`. |
| can merge | (lead or Intel) and status is not `merged`. |
| can tombstone | lead, any status. |
| can mark management-visible | Intel lead. |
| can legal hold | (lead or admin) and status is not `merged`. |
| (archived) | While the incident is archived (2.20), every "can" term above is false for everyone, and the header carries `archived: true`. |

Only people with a role in the URL's workspace can load the page at all (`WorkspaceLayout.tsx:24,40`), and a board always shows under its own workspace's URL (see the page's **Who**). So every viewer is team, and the Intel-only branches in the code (`perms.intel` without `perms.team`) are not reachable from this bundle.

### Investigation page (the board) — `/app/w/:wsId/i/:invId`

Query parameters:
- `?ttp=<id>` opens the TTP report drawer.
- `?system=<id>` opens the system panel. The workspace layout owns that panel.
- `?paste=<text>` is a one-shot hand-off from the **Join** button in New investigation deconfliction. The page removes it from the URL at once (replacing the history entry) and puts the text in the composer, focused, as soon as the composer appears (after the board loads). The text is not saved yet: Enter or **Done** saves it as a card, and typing in the box autosaves it as usual.

- **Who:** Workspace members (investigator or lead). If `:wsId` is not one of the user's workspaces, the layout shows **That {workspace} is not available to you.** instead, with the label in lower case ("That blue team is not available to you."). A board of another workspace than `:wsId` (a link or a hop built with the wrong workspace, or one typed by hand) moves at once to the same board under its own workspace's URL, keeping the query string (`?ttp=`, `?system=` and the rest), replacing the history entry; if the user isn't on that team, the page says **Investigation not found**. Read-only reasons are listed under States.
- **Purpose:** Capture everything about one investigation as cards, then structure it into events, observables, evidence, and TTP reports without leaving the page.
- **Layout:** Top to bottom:
  1. The board header.
  2. The what's-next strip, for the team on a draft or open board unless an admin hid it.
  3. The hypothesis bar, shown only when a hypothesis exists.
  4. The merged notice, shown only on a merged board.
  5. The body, in three columns:
     - The **stream pane** (about 58%). It holds the pinned strip, the virtualized card stream, the TTP selection bar when something is selected, and the composer.
     - The **quick-action bar**, a 52 px column of icon buttons.
     - The **side pane** (about 42%), with six tabs.

  The TTP report drawer (720 px) and the Peek drawer (460 px) slide in from the right over the side pane. When both are open, Peek sits to the left of the TTP drawer; on a window too narrow for both side by side, it covers the TTP drawer's left edge rather than going off screen.
  - At 1100 px or less, the stream and side pane split 1:1, the quick bar narrows to 48 px, and Peek stacks on top of the TTP drawer.
  - At 860 px or less, the body stacks vertically: the quick bar becomes a horizontal row at the top, the stream pane is 70vh high, and the side pane goes below. Quick-bar hover labels are hidden.
  - At 720 px or less, both drawers take the full width.
- **Interactions:** Page-wide keyboard shortcuts are listed in the Keyboard shortcuts table. Single-key shortcuts are ignored:
  - while focus is in a text field, unless Alt is held;
  - while Ctrl or Cmd is held;
  - while any modal overlay is open (`.overlay`: dialogs and the replay);
  - for Escape, while a menu, picker, drawer or player is open: Escape closes the topmost of those instead.

  A write from the board sends one request at a time, and its control stays busy or disabled until the board has reloaded with the change, so a second click or key press before the screen shows it repeats nothing. This covers a suggestion's **Apply** and **Decline**, **Add to {key}** (the selection bar, an event row, Peek), **Link** (Peek, an overlap card), **Open this draft**, **Use this draft** and the other card actions (one at a time across the stream), the T and O keys (per card), an observable row's flag, removal, mark and **Mark common**, the TTP form's candidate chips, cite pickers and ✕ buttons, and the confirmation dialogs (close, reopen, withdraw, tombstone, delete), which close once the board has reloaded.

  Controls that save as they change (a select, a switch, a segmented control, a field saved on blur, and the autosaving text fields and composer) save one request at a time per field. A change made while that field's save is in flight waits for it, and only the latest waiting value is then sent, so an older value never lands after a newer one. A select or switch shows the latest choice until its saves settle. This covers the Evidence tab's type select and **mgmt** checkbox, the Observables tab's **Mark** select, the Summary tab's assessment confidence, the TTP form's times, confidence, time precision, threat actor, attribution confidence, tactic, choice and number fields, a card edited in place (its autosave and its finishing save), and the link chart's campaign confidence, suspected actor, theory mode and hand-written theory.
- **States:**
  - Loading: a spinner, **Loading…**, until the header loads. The stream pane shows its own spinner while cards load.
  - Error:
    - 404: **Investigation not found** with **It may be in another workspace, or it was removed.**
    - Any other failure: **Could not load this investigation** with the server's message and **Try again**. A failed card load shows **Could not load the cards** in the stream pane (not the empty board). Each side tab and dialog shows its own load error the same way.
    - These show only when there is nothing to show yet. A refetch that fails while the board is on screen (a live update, a window focus) keeps the board, its stream, tabs and drawers as they are; a board or TTP report that answers 404 then says it is not found.
  - Read-only reasons. The composer shows the reason in place of the text box.
    - Any board while the incident is archived (2.20): **The incident is archived: this board and everything on it are read-only. An administrator can unarchive it.**
    - Merged board: **This board was consolidated into another; its cards live on there.**
    - Closed board: **This board is closed: its cards, events, observables, and evidence are read-only. Links, consolidation, and withdrawing or reopening its TTP reports still work, and its action requests carry on. A lead can reopen it.**
    - Not team and not Intel: **Read-only.**
  - Draft board (`status = draft`): fully editable, with these differences:
    - The header shows **Open this draft**.
    - **Request action** is disabled, because it needs status `open`.
  - Closed or merged board. Its content is read-only; organizing the work is not.
    - Disabled or hidden: the composer, editing, renaming, pinning, tagging and IOC flags, events, evidence captions and evidence type, TTP authoring, hypotheses, @coach, Ask Gold, Request action, remediations, and comments. The server refuses each of these with 409 **The board is closed** (the coach: **The board is closed; the coach answers only on an open board**).
    - Still available: Replay, Adjacent, Link investigation, removing outgoing links, Consolidate, Download, Tombstone (lead), Mark common (lead or Intel), Withdraw on a TTP report (team), Reopen a TTP report (lead), and Reopen the board (lead).
  - Any board while the incident is archived (2.20): every `can_` permission in the header is false (`can_link`, the team's or Intel's right to link boards, included) but an admin's `can_legal_hold`, and `archived` is true. Everything above is disabled or hidden but Replay, Adjacent, Hop, Peek and Download: so are Open this draft, removing a link, Mark common, Withdraw and Reopen on a TTP report, a suggestion's Apply and Decline, and a deconfliction notice's Link. The server refuses any change with 409 **The incident is archived, so it is read-only**.
- **Live updates:**
  - The page subscribes to SSE topics `inv:{invId}` and `ws:{wsId}`. A message invalidates every board query and every workspace query, debounced 150 ms: the header, cards, events, observables, evidence, TTP reports, adjacency, action requests, versions, open TTP reports, the list, systems, any open system panel, the map, merge suggestions, the observable index, and workspace TTP reports. The exceptions:
    - `presence` and `lock` messages refresh only what they change (below);
    - a `card` message on `inv:` (a card posted or edited on this board) refetches only the cards, the header and open TTP reports;
    - a `ws:` message about this board (`investigation_id`) refetches nothing more, since the board's own message comes on `inv:`; nor does one saying a card was posted or edited on another board (`what` is `card`), which changes nothing this page shows.
  - `presence` messages replace the online set. `lock` messages refetch cards, so lock badges appear and clear.
  - While the SSE connection is down, the same invalidation runs every 20 s, and it runs once more when the connection comes back after a drop.
  - A presence heartbeat posts every 12 s, and again when the user's composer draft card changes. The server forgets a person after 25 s.
  - React Query also refetches on window focus. Data older than 5 s counts as stale.

<!-- src: investigator/board/InvestigationPage.tsx, investigator/board/page/useBoardPage.ts, investigator/board/page/useBoardRefresh.ts, investigator/board/page/usePresence.ts, investigator/board/page/useBoardHotkeys.ts, investigator/board/page/boardKeys.ts, investigator/board/page/usePasteHandoff.ts, investigator/board/page/abilities.ts, investigator/board/page/text.ts (readOnlyReason), investigator/board/ctx.tsx, investigator/WorkspaceLayout.tsx, investigator/data.ts, shared/live.ts, shared/ui/hotkeys.ts (useHotkeys), shared/ui/useSubmit.ts, investigator/board/styles/board-page.css, investigator/board/styles/board-drawers.css, investigator/board/styles/board-tagmenu.css, backend boards/routes/, boards/guards.py (touch), boards/presence.py -->

### Board header

- **Who:**
  - Everyone on the page sees the back link, number, title, status, badges, TTP counts, presence, **Replay**, and the More menu's **Keyboard shortcuts** and **Show advanced tools**.
  - With advanced tools hidden ("Show advanced tools", below), **Adjacent (N)** and **Replay** leave the row and open from the More menu instead.
  - Team or Intel also see **Adjacent (N)** and **Link investigation**.
  - Can edit (team on a draft or open board) can rename the title. Team on a draft board see **Open this draft**.
  - **Consolidate with an adjacent board…** needs can merge. **Close** needs can close. **Reopen** needs can reopen. **Place on legal hold…** and **Lift the legal hold…** need can legal hold (a lead of the team, or an admin; not on a merged board; while the incident is archived, an admin only).
- **Purpose:** Identify the board, show its state at a glance, and hold the board-level actions.
- **Layout:** One row, left to right:
  - back arrow;
  - hop-back crumb, if any;
  - `#number`;
  - title;
  - status pill;
  - badges;
  - TTP counts;
  - **Adjacent (N)**;
  - a spacer;
  - member avatars;
  - **Open this draft**;
  - **Replay**;
  - the More (`…`) menu.
- **Interactions:**
  - **Back arrow** (aria "Back to the list"): goes to `/w/{wsId}`, the investigations list.
  - **Hop-back crumb** `← #N Title`, tooltip **Back to the board you hopped from (Alt+←)**. It shows only after you hop here from another board (on a board reached another way, such as from the list, there is no crumb and Alt+← does nothing). Clicking it, or Alt+←, goes back to the last board in the breadcrumb and removes that crumb. Alt+← does nothing while focus is in a text field (it moves by word there) or while a dialog is open. Crumbs live in `sessionStorage` (`bluemeld.hops`) per browser tab, at most 20. Arriving on a board that is the last crumb also pops it.
  - **Title** (h1). Tooltip **Double-click to rename** when you can edit.
    - Double-click (can edit only) swaps in a text box (aria **Title**). On a closed or merged board it doesn't open.
    - Blur or Enter saves the rename. Escape cancels it: the old title stays and nothing is sent.
    - Saving sends `PATCH /investigations/{id} {title}` only if the text is non-blank and changed; a blank or unchanged title just closes the box. The box closes once the rename is saved, unless you typed on while it saved: then it stays, and leaving it saves that too.
    - If the rename fails, the box stays open with the typed text, marked **Not saved**: Enter or leaving it again tries again, Escape cancels.
    - Errors toast:
      - 409 **The board is closed**.
      - 422 **The title cannot be empty**.
    - The server trims the title and cuts it to 300 characters.
  - **Status pill:** **Draft**, **Open**, **Closed**, or **Merged**. Not interactive.
  - **hypothesis-led** badge: shown when the board's origin is a hypothesis.
  - **legal hold** badge (warning colour): shown while the board is on legal hold. Tooltip **On legal hold by {name}, {time}: retention keeps this board, and its evidence can't be tombstoned** (the name and time are left out when unknown).
  - **from a bulletin** badge: shown when the board came from a bulletin. The wording uses the org's bulletin label, lowercased, with "a" or "an" by its first letter: **from a bulletin**, **from an advisory**.
  - **TTP counts** button (tooltip **TTP reports from this board**). It reads `N TTP(s)`, then ` · N in progress` (draft + returned), ` · N in review`, and ` · N accepted`. With none it reads **no TTP reports**. Withdrawn reports are not counted. Clicking opens the **TTP reports** tab.
  - **Adjacent (N)** (team or Intel; tooltip **Boards sharing a system or observable (N)**). It is styled as a normal button when N > 0 and as a ghost button when N = 0. It opens the Adjacent {investigations} dialog.
  - **Member avatars** (aria "Members"): up to 6 board members in the order they joined, then the people present who are not members (always marked online), then `+N` for the members not shown. A member who is online gets an "online" ring, and the tooltip adds **(here now)**; a member who is away is shown in grey. Membership is automatic: the team member who opened the board, and any team member whose work adds a card to it (a post, a file, an event), is a member. Intel's posts don't make them members.
  - **Open this draft** (primary; draft board and team). Sends `PATCH {status: "open"}`. No confirmation and no toast; a failure toasts. The button stays busy until the board has reloaded, and the pill changes to **Open**.
  - **Replay** (tooltip **Draft replay of this board's events (P)**). Fetches `GET /investigations/{id}/replay`.
    - With no steps it toasts **No events to replay yet**.
    - Otherwise it opens the draft replay dialog.
    - Errors toast. 403 **Draft replays are for the team and Intel**.
  - **More** menu (`…`, aria "More"). Each item closes the menu first.
    - **Link investigation** (team or Intel) opens the Link dialog.
    - **Consolidate with an adjacent board…** (can merge) opens the Adjacent {investigations} dialog. You consolidate from there.
    - **Close** (can close) opens the Close confirmation.
    - **Reopen** (can reopen) opens the Reopen confirmation.
    - **Place on legal hold…** (can legal hold, board not on hold) or **Lift the legal hold…** (on hold) opens the legal hold confirmation.
    - **Keyboard shortcuts** opens the Keyboard help.
    - With advanced tools hidden, the menu starts with **Adjacent boards (N)** (team or Intel; opens the Adjacent {investigations} dialog) and **Replay** (as the header's button).
    - **Show advanced tools**, under a rule: the person's own switch, the same as the user menu's (Part 7). It stays open after a click, showing the new choice.
    - Click outside, or Escape, closes the menu.
- **States:** The read-only reasons on the page do not hide header controls, except those gated by the permissions above.
- **Live updates:**
  - The title, status, counts, adjacency count, and members refresh on the messages that refetch the board (see the page's Live updates).
  - Online rings refresh on `presence` messages and on each heartbeat reply.

<!-- src: investigator/board/page/BoardHead.tsx, shared/AdvancedToolsSwitch.tsx, investigator/board/page/BoardTitle.tsx, investigator/board/page/TtpCountsButton.tsx, investigator/board/page/PresenceAvatars.tsx, investigator/board/page/BoardMenu.tsx, investigator/board/page/hops.ts, investigator/board/page/useHopTrail.ts, backend boards/routes/boards.py (patch_investigation, close_investigation, reopen_investigation, put_legal_hold) -->

### What's next strip

- **Who:** The team (can edit) on a draft or open board, while the organization shows it (`next_steps_strip`, Part 3; the header's `settings.next_steps`). Nobody else sees it, and a board without it loads nothing for it.
- **Purpose:** Tell a hunter, especially a new one, which step of the work comes next, and give one button for it.
- **Layout:** A band under the header, a region named "What's next":
  - A toggle, **What's next**, that collapses the strip to that one line. Collapsed, it is followed by where the board is: **: Tag (step 2 of 5)**, or **: every step is done**. Collapsed or not is remembered in this browser (`bluemeld.board.nextSteps`, for every board).
  - The five steps in order, each marked done (a tick), next (the current step, `aria-current="step"`) or to do: **Collect**, **Tag**, **Timeline**, **Report**, **Submit**. The current step is the first one not done; a later step can be done before it.
  - One line saying why the next step matters, then its button, then the extras. In the lines for Collect, Timeline and Report, the words evidence, events and technique are glossary terms (Part 7).
- **The steps**, worked out from what the board already loads (its cards, events, evidence, observables and TTP reports, and the header):

  | Step | Done when | The line, and the button |
  |---|---|---|
  | Collect | some evidence is not tombstoned | "Paste what a search or a tool found: …". **Add findings** opens the Add findings dialog. |
  | Tag | some value is tagged on the board | "N values on your cards aren't tagged. Select one in a card to tag it." (each value the cards show that no card has tagged counts once; a check's values don't count, since it found nothing), or "Tag the values that matter: …" when there are none. No button. |
  | Timeline | some event exists | "Turn the times in your cards into events, …". **Make events** opens the card chooser (**Suggest events from which card?**); **Add an event** opens New event. |
  | Report | some TTP report is not withdrawn | "Report a technique you have seen: …". **Report a technique** opens Report as TTP, seeded from the TTP selection, or else the selected card. |
  | Submit | a report exists and none is a draft or returned | A returned report comes first: "The {intel_cell} returned {KEY} with questions." and **Answer the {intel_cell}'s questions on {KEY}**. Otherwise, for the first draft: "{KEY} is still a draft." and **Finish {KEY}: N things left** (the required items not met, or the blocking gaps if more), or "{KEY} is ready to check and submit." and **Finish {KEY}**. Each opens the report's drawer, which in Steps opens at its first open gap. |

  When every step is done the line reads **Every step is done. Keep adding what you find; the steps follow the board.**, with no button.
- **Extras** (ghost buttons after the main one):
  - **Set your hypothesis**, while the board has no hypothesis and no TTP report that isn't withdrawn: as a click on the hypothesis bar.
  - **Write the summary for {management}**, once a report is with Management or accepted and the summary for Management is blank: switches the side pane to **Summary**.
- **Interactions:** Every control is a button in the tab order; Enter and Space use it.
- **States:** Nothing shows until the five lists have loaded. A list that fails to load shows its error in its own tab, and the strip stays away.
- **Live updates:** It follows the board's refreshes, since it reads the same queries. A change to the organization's switch shows when the header next reloads.

<!-- src: investigator/board/page/NextSteps.tsx, investigator/board/page/huntSteps.ts, investigator/board/page/BoardBanners.tsx, investigator/board/styles/board-next-steps.css, backend boards/views.py (board_header) -->

### Show advanced tools (the simpler view)

- **Who:** Each person, for themselves: the **Show advanced tools** switch in the user menu (Part 7) or in the board's More menu, saved on the server (`PATCH /me`, 1.1). A new person starts with it off; people who used BlueMeld before it existed have it on.
- **Purpose:** Keep the board plain for someone learning it, without taking anything away.
- **With it off**, these fold away. Each is still reachable, every key still works, and nothing is deleted:
  - the header's **Adjacent (N)** and **Replay** buttons, which move into the More menu;
  - the quick bar's **Adjacent (N)** and **Link investigation** (both in More);
  - the key hints on buttons, menus and the quick bar, in every area;
  - an overlap card's **Hop**, **Peek**, **Link** and **Consolidate**, replaced by **Open board** (linking and consolidating stay in More);
  - the workspace's **Mind map** view, behind **More views** (Part 8).
- The TTP report drawer opens in Steps rather than Full form, until the person picks a view in this browser (TTP report drawer).
- The switch's tooltip reads **Off keeps the board simpler: adjacency, replay and linking move into More, key hints and the mind map are hidden. Keys still work.** It shows the new choice at once; a failed save is toasted and the switch goes back.

<!-- src: shared/useAdvancedTools.ts, shared/AdvancedToolsSwitch.tsx, shared/ui/KeyHint.tsx, shared/ui/Button.tsx, investigator/board/page/BoardHead.tsx, investigator/board/page/BoardMenu.tsx, investigator/board/page/QuickBar.tsx, investigator/board/stream/cardActions.tsx, investigator/board/stream/CardMenu.tsx, investigator/board/ttp/useReportLayout.ts (useReportView), investigator/space/SpaceView.tsx -->

### Hypothesis bar and merged notice

- **Who:** Everyone. What a click does depends on permissions.
- **Purpose:** Keep the current hypothesis in view. On a merged board, point to the board that survived.
- **Layout:**
  - A one-line bar under the header with a lightbulb and the latest hypothesis text, cut off with an ellipsis.
  - On a merged board, an info callout: **Consolidated. Open the surviving board**.
- **Interactions:**
  - **Hypothesis bar** (tooltip **Current hypothesis (H to change)**):
    - For team on a draft or open board, a click opens **Change the hypothesis**.
    - For everyone else, a click switches the side pane to **Summary**.
  - **Open the surviving board** link goes to `/w/{wsId}/i/{merged_into_id}`.
- **States:**
  - The bar is hidden when no hypothesis exists.
  - The callout shows only when the board's status is `merged` and it has a merge target.
- **Live updates:** Both refresh with the board header.

<!-- src: investigator/board/page/BoardBanners.tsx, investigator/board/InvestigationPage.tsx (onHypothesis) -->

### Stream

- **Who:** Everyone sees it.
  - Selecting cards for a TTP report needs can edit.
  - Card actions depend on permissions (see Stream cards).
- **Purpose:** The chronological board of every card: notes, excerpts, queries, screenshots, files, events, hypothesis changes, Intel and Management comments, Gold replies, coach output, and system lines.
- **Layout:**
  - **Pinned strip** (only when any card is pinned), titled **Pinned**, at most 140 px tall and scrolling beyond that. One row per pinned card, oldest first: **author name** followed by the first 140 characters, or the file name.
  - A virtualized, scrolling list of all cards, oldest at the top. Pinned cards also stay in their chronological place.
  - The user's own unfinished composer card is hidden from their own stream until they finish it.
- **Interactions:**
  - **Pinned row:** click selects that card and scrolls it into view.
  - **Click a card:** selects it. The card is highlighted, and T, X, M, O, and G act on it. J and K move the selection to the next and previous card (with none selected, J picks the first card and K the last); Escape clears it when Peek and the TTP drawer are closed and nothing is selected for a TTP report.
  - **Ctrl+click or Cmd+click a card** (can edit; not system, Management or check cards): adds the card to the TTP selection or removes it, instead of selecting it. On a card it can't pick, Ctrl+click just selects the card. A picked card is outlined and shows a **selected** badge, unless it is already anchored to a TTP report. Ctrl+click, the **X**, **T** and **O** keys, and the card's `…` menu follow one set of rules (see Stream cards), so a key never does more than the menu offers.
  - **Scroll:**
    - When new cards arrive and you are within 160 px of the bottom, the list sticks to the bottom.
    - Otherwise your position is kept.
    - On first load it jumps to the bottom.
  - **Text selection** inside a card body shows the floating **Tag** pill (see Tag pill and tag menu).
- **States:**
  - Loading: a spinner and **Loading…** in the stream pane.
  - Load failure: **Could not load the cards** with the reason and **Try again**. A refetch that fails keeps the cards on screen.
  - Empty: **This is the board.** **Everything the team finds lands here as a card, oldest first.** Then three numbered steps, whose words evidence, observable, events and TTP report are glossary terms (Part 7):
    1. **Add what you found.** **Paste what a search or a tool showed you into Add findings, or drop a screenshot below. It is kept as evidence, exactly as it arrived.**
    2. **Tag the values.** **Click a value BlueMeld spotted, or select text and press I, to tag it as an observable.**
    3. **Build the timeline.** **Timestamps become events; report each technique you see as a TTP report.**

    Then **Add findings** (primary; can edit), which opens **Add findings**.
- **Live updates:**
  - Cards refetch on the messages that refetch the board (see the page's Live updates), on `card` messages, and after the user's own changes.
  - Lock badges refresh on `lock` messages.
  - Presence avatars on cards refresh on `presence` messages.

<!-- src: investigator/board/stream/Stream.tsx, investigator/board/stream/StreamItem.tsx, investigator/board/stream/PinnedCards.tsx, investigator/board/stream/useStreamScroll.ts, investigator/board/page/StreamPane.tsx, investigator/board/page/useCardCursor.ts, investigator/board/page/boardKeys.ts, investigator/board/page/ttpSelection.ts, investigator/board/ctx.tsx (cardRules) -->

### Stream cards (anatomy and per-card actions)

- **Who:**
  - Everyone sees cards.
  - **Reply** needs can post.
  - The card `…` menu needs team and can post.
  - Items in the menu have their own gates, listed below.
- **Purpose:** One item of work, with the controls to act on it.
- **Layout (a regular card):**
  - **Header:**
    - avatar (a bot icon for the coach);
    - author name (**Coach** for the coach; **Unknown** when the name is missing);
    - a role badge for non-investigators: the org's Intel cell label, Gold label, **Integration**, or the Management label (none for the coach, whose name says it);
    - a kind tag:
      - **excerpt**, **screenshot**, **file**, **event**, **hypothesis**;
      - for coach cards, **rewrite draft**, **question bank**, or `{mode} mode`;
      - **reply** for Gold;
      - **query** or `query · {platform}`;
      - `check · {platform}` for a check;
      - **suggestion** or **comment** for Management;
      - **on report** for Intel cards that are anchored to a report;
    - an anchor: a TTP key button if the card is anchored to a report, else **selected** if picked;
    - a pin icon if pinned;
    - presence avatars of teammates whose unfinished draft this is (tooltip `{names} here`);
    - a lock badge `🔒 {name}` (tooltip `{name} is editing`) while someone holds the card's edit lock;
    - relative time (tooltip: exact time with seconds);
    - **edited**, when the card's text has changed since it was posted (`revision_count` above 0; tooltip **Edited {n} time(s): see the earlier text**): a button that opens **Edit history** (Dialogs and drawers), from the keyboard too. A click on it, or in the dialog, does not select the card. Every view of a board's cards shows it: Intel's board reader, Management's live view and Gold's board too;
    - actions.
  - **Reply context** (if the card replies to another): `↪ {author}: {first 120 chars}…`.
  - **Body:**
    - A tombstoned evidence card shows a callout in place of its content: **Evidence tombstoned: {reason}. Hash {16 chars}… and the audit trail remain.** It has no evidence footer.
    - An event card shows the event summary. On one line, wrapping only when the pane is narrow: the kind, the UTC time at the event's precision, source → target system pills (a `?` pill for an unknown end; "on" the one system for an execution, persistence, discovery, containment or other event with a target and no source), `as {principal}`, and **in review** (tooltip **Cited by a TTP report under review; edit it after the report is returned**) while a report under review cites the event. Then the description, **For management** with the management description when there is one, and the event's observables as pills. Until the board's events load, or once the event is deleted, the card shows its text instead.
    - Other cards show the text with highlighted observable spans. Excerpts, queries, and text files use a monospace block.
    - A screenshot shows its image. Clicking the image opens it full size in a new tab.
    - A file shows a download link with the file name and size.
    - A check (4.24) sits back from the cards that hold findings: flat, on the page's second surface, with a grey left border. Under its text: the outcome as a badge (**Nothing found**, grey; or, amber, **Couldn't check: no data**, **Couldn't check: no telemetry**, **Couldn't check: no access**, or **Couldn't check** for another reason), then the data source and the span searched, joined by ` · ` (`2026-10-01 09:00Z to 2026-10-02 06:30Z`, `from …` or `until …`); then the words given for the reason, muted; then its query in a monospace block.
    - A query card with search details ends with **Searched {span}** and **Open the search**, which opens the link in a new tab (an address that isn't http or https is not shown).
  - **Suggestion line** for Management suggestions (see Management suggestion cards).
  - **Evidence footer** for evidence cards that are not tombstoned: **Evidence** `{last 8 of id}` · caption · `sha256:{10}…` (tooltip `SHA-256 {full hash}`) · **management-visible** badge when set.
  - **Why these questions** (folded, under a question-bank answer, only when the organization shows the reasons, 5): the reason for each question in order ("The question asks about persistence.").
  - **A coach card's text** is formatted from the part of Markdown the coach writes: paragraphs, bulleted and numbered lists (a numbered list keeps its first number; blank lines between items keep one list; an item's indented next line joins it), **bold**, *italics* (a star, or underscores around a whole word: `user_name` stays as it is), `inline code`, and fenced code blocks (shown like a query). A heading shows as a bold line; a horizontal rule is dropped. A card, evidence item or event cited by id (`[crd_…]`, `[ev_…]`, `[evt_…]`, or a whole id written without the brackets) shows as a small tag, **card …{last 6 of the id}** (**evidence …**, **event …**), with the whole id as its tooltip. **On the investigation board, what the answer cites or names opens**: a cited id that is on the board is a button, and so is a value on the board (an address, a host, an account, a hash: any of the board's observables, in any case, as a whole word and three characters or longer, in the text, or as a whole `code` span: a value inside a longer code span, or in a fenced code block, stays text) and a TTP report's key (`BLUE1-T7`). A card opens in the stream (selected and scrolled to); an event opens in the Events tab, a value in the Observables tab (clearing its filter and **IOCs** box when they hide the value), and evidence that came from no card in the Evidence tab, each scrolled to and highlighted for a moment; evidence that came from a card opens that card; a report opens in its drawer. Opening one doesn't select the coach card. An id or value that isn't on the board stays a tag or text, and so does everything in a coach card shown anywhere else (a closed board's review, the {intel_cell}'s board reader; {management} never receives coach cards). A link or an image shows as its words with its address beside them in brackets, as text: nothing in the coach's answer is a link, and no image loads. Markup in an answer shows as text. Above it, when the asker's model allowance was used: "The model allowance for this hour is used, so these questions come from the question bank." ("for today" for the day's).
  - **Chip row:** one button per unique type and value on the card, in order of appearance: ✓ when tagged on the board or + when not, the type, the value, and **IOC** when it is flagged as one. Coach cards have none, and the row is hidden while the card is edited in place.
    - While the board has no observable yet, a card with untagged chips ends the row with **Click a value to tag it as an observable.** (observable is a glossary term), for whoever can edit. The first tag on the board removes it from every card.
- **Interactions:**
  - **Highlighted span in the text:** click opens the tag menu on that span, without selecting the card (tooltip `{type}: {value}`, then ` · IOC` or ` · IOC candidate` when flagged, and ` (click to tag)` until tagged).
    - If you cannot edit, it toasts **Tagging is for the team while the board is open**.
  - **Chip button** (tooltip on a confirmed chip: the span's tooltip followed by **: change type, flag IOC, or remove**; otherwise **Tag as an observable on this investigation**): click opens the tag menu on that chip, and also selects the card.
    - A confirmed chip shows ✓; an unconfirmed one shows +.
    - Unconfirmed chips are disabled when you cannot edit. A confirmed chip stays clickable, and its click then toasts **Tagging is for the team while the board is open**.
  - **TTP key anchor** (`BLUE1-T7`, tooltip `Open {key}`): opens that TTP report in the drawer. It shows **TTP** when the report is not in the board's list, for example a withdrawn report.
  - **Make events** (ghost; tooltip **Make events from the timestamps in this card (M)**).
    - Shown when: can edit, the card is not an event or a check, and the card body contains a timestamp (an ISO date-time, syslog `Sep 25 08:41:12`, an RFC 2822 date `25 Sep 2026 08:41:12`, an Apache access-log time `01/Oct/2026:10:00:00`, month first with a year `Oct 01 2026 10:00`, or epoch seconds or milliseconds after a time key such as `ts=` or `"_time":`), or the card's evidence has readable text and is not tombstoned: pasted text, or an uploaded `.log`, `.txt`, `.csv`, `.json` or `.eml` (or other `text/*`) file that decoded as UTF-8. The server says so with `evidence.has_text` on the card.
    - Opens **Make events from this card**.
    - The button also shows on the other kinds with such text (a hypothesis, a screenshot, a coach, Gold, Intel or Management card). The card chooser (**Suggest events from which card?**) lists only notes, excerpts, queries and files with such text. The **M** key opens **Make events from this card** on the selected card whatever its kind, whenever you can edit; on a card with no timestamps the dialog says **No timestamps found in this card**.
  - **Use this draft** (ghost; can edit). Shown on coach rewrite cards that carry a draft. It applies the draft:
    - to the event's management description, toast **Draft applied to the event**;
    - to the TTP report's management text, toast **Draft applied to the TTP report**;
    - or to the board's management summary, summary, or assessment, toast **Draft applied; edit it further in the Summary tab**.
    - Errors toast. For example, 409 when the event is frozen, or when the report is no longer editable.
  - **Reply** (icon; can post): sets the composer's reply target and focuses the composer. On a card being written that was already saved, the reply applies to it at its next save: the composer posts it again as that reply and deletes the first, unfinished copy (not when the coach was already asked about it, which would ask twice). Cancelling the reply does the same the other way.
  - **`…` menu** (aria **More**; team and can post; not system cards). A closed or merged board has none, so a lead tombstones its evidence there from the Evidence tab. Each item closes the menu first. The X, T and O keys and Ctrl+click do exactly what these items allow, on the selected card.
    - **Select for a TTP report** / **Unselect**, with hint key **X** (can edit; not Management cards or checks): toggles the card in the TTP selection.
    - **Pin** / **Unpin**, with hint key **T**: `PATCH /cards/{id} {pinned}`, with no toast.
    - **Promote to evidence**, with hint key **O** (cards that are not evidence, of kind note, excerpt, or query, with a non-empty body).
      - The body is stored as hashed text evidence. A note becomes an excerpt.
      - Toast **Promoted to evidence: hashed and immutable** (the same from the O key).
    - **Ask {Gold} about this**: opens **Ask {Gold}** with this card as the subject.
    - **Edit** (your own cards that are not evidence, of kind note, excerpt, hypothesis, query, or check): turns the body into the inline card editor.
    - **Search details…** (your own query cards, evidence or not): opens **Search details**.
    - **Delete card** (your own card, or, if you are a lead, any card a team member wrote, never one another cell, an integration, the coach or BlueMeld wrote; not evidence; not event cards).
      - Deletes immediately. There is no confirmation and no toast.
      - Server errors: 403 **Only the author or a lead can delete a card**; 403 **A lead can delete only cards the team wrote; only its author can delete this card**; 409 **Evidence cards cannot be deleted; tombstone the evidence instead**.
    - **Tombstone evidence…** (evidence cards; can tombstone; not already tombstoned): opens the Tombstone confirmation.
- **States:**
  - A selected card has a highlight ring.
  - A pinned card has the pin icon.
  - A card under someone's lock shows the lock badge. The badge also shows your own name while you edit.
  - There is no "during review" badge: boards are never submitted for review (the badge was removed; nothing set it).
- **Live updates:** As for the stream.

<!-- src: investigator/board/stream/StreamItem.tsx, investigator/board/stream/Stream.tsx (useChipHint), investigator/board/stream/useStreamLookups.ts, shared/board/CoachText.tsx, shared/board/coachLinks.tsx, investigator/board/page/reveal.ts, investigator/board/common/revealEvents.ts, investigator/board/side/ObservablesTab.tsx, investigator/board/stream/CardMenu.tsx, investigator/board/stream/cardActions.tsx, investigator/board/stream/applyRewrite.ts, investigator/board/ctx.tsx (cardRules), shared/board/CardView.tsx, shared/board/CheckDetails.tsx, shared/board/CheckOutcomeBadge.tsx, shared/board/SearchLine.tsx, shared/board/checks.ts, shared/board/checks.css, shared/board/ChipRow.tsx, shared/board/KindTag.tsx, shared/board/ChipText.tsx, shared/board/EventSummary.tsx, shared/board/EditedLabel.tsx, shared/board/roleBadge.ts, shared/board/chips.ts, investigator/board/stream/runCardAction.ts, investigator/board/page/boardKeys.ts (M), investigator/board/page/BoardModals.tsx (ChooseCardDialog), investigator/data.ts (hasTimestamp), backend boards/routes/cards.py, boards/cards.py (update_card, delete_card), boards/evidence.py (promote_evidence) -->

### System cards and overlap (deconfliction) cards

- **Who:** Everyone sees system lines. An overlap card's shared-system pills and actions need team, and **Consolidate** also needs can merge.
- **Purpose:** System lines record what the platform did:
  - status changes: the board closed or reopened; a TTP report submitted, held, returned, recalled, sent back by Management for more information, accepted, or moved to another threat actor;
  - what the Intel lead's version check changed on the board (2.6), one line per save with a line below it per change;
  - action-request steps;
  - merges;
  - overlaps with other boards.
- **Layout:**
  - A thin line with an icon: a merge icon for merges, a warning icon for overlaps, a dot otherwise.
  - The first paragraph of the text, then further paragraphs below it.
  - A numbered list of questions on "returned" lines.
  - Actions, then the relative time.
  - Styles differ for returned, overlap, action-request, and merge lines.
- **Interactions (overlap cards only).** The text reads **This board overlaps #N Title (shared: …).**
  - **Shared system pills:** click opens the system panel.
  - **Hop** (tooltip **Go to that board (Alt+← comes back)**): goes to the other board and pushes a breadcrumb.
  - **Peek** (tooltip **See only the overlap without leaving**): opens the Peek drawer.
  - **Link**: `POST /investigations/{id}/links {to_id, relation: "related"}`. Toast **Linked as related**. It is disabled while the link is sent and the board reloads, and hidden once the board lists a link to the other board (either direction, any relation).
  - **Consolidate** (can merge): opens **Consolidate two boards**.
  - With advanced tools hidden, the card offers only **Open board** (tooltip **Go to that board**), which hops as **Hop** does. Linking and consolidating stay in the header's More menu.
- **States:**
  - The server posts at most one overlap card per other board.
  - It posts none when the boards are already linked, or when the other board is merged, and none on a closed or merged board.
  - It posts none for noise: an observable marked common, or one on so many boards that it counts as noise (4.6).
- **Live updates:** These are cards, so they arrive with card refreshes.

<!-- src: shared/board/SystemCard.tsx, investigator/board/stream/cardActions.tsx (deconflictionActions), investigator/board/page/boardActions.ts (linkBoard), backend boards/cards.py (notify_overlaps), boards/overlaps.py, boards/adjacency.py (workspace_noise), boards/merge.py, actions/trail.py (status_card), reports/pipeline/flow.py (origin_card, origin_record) -->

### Management suggestion cards

- **Who:**
  - Team or Intel see **Decline…**.
  - Only team see **Apply**.
  - Everyone sees the suggestion line.
- **Purpose:** Management can suggest tying an observable to a TTP report, or untying it. The team applies the suggestion or declines it with a reason.
- **Layout:**
  - A suggestion line: **Tie** `{value}` ({type}) ` as {field}` or ` as supporting`, or **Untie** `{value}` ({type}).
  - A status badge: **open**, **applied**, or **declined**.
  - The decline note in quotes, if any.
  - For open suggestions, an action row below.
- **Interactions:**
  - **Apply** (team, on a board they can edit; not offered on a closed or merged board, where the server refuses it with 409 **The board is closed**):
    - Disabled unless the report is draft or returned; a report missing from the board's list (a withdrawn one) counts as neither. While disabled, the tooltip reads **The report is under review**, whatever the report's state.
    - Applying ties or unties the observable on the report. Toast **Applied to {key}**.
    - Server 409: **The report is under review; the suggestion waits until it is returned (the {Intel cell} or {Management} can return it now)**.
  - **Decline…** swaps in a reason box, placeholder **Why not (Management sees this)**, with **Decline** (disabled until text is typed; Enter also submits) and **Cancel**. The server takes a decline whatever the board's status, so it works on a closed board too.
    - Toast **Declined; Management sees your reason**.
    - Server 422: **Say why, so Management sees the reasoning**.
  - **Open {key}** link (a report in the board's list): opens the report in the drawer.
  - Hint, once the board's TTP reports have loaded and whenever the report is not draft or returned (also where Apply isn't offered): **Applying waits until {key} is returned to the team; you can decline now.** It names "the report" for a report missing from the board's list.
  - Until the board's TTP reports load, Apply is disabled with no tooltip and no hint. If they fail to load, **Could not load the TTP reports** with the reason and **Try again** shows under the buttons instead of the hint; **Decline…** still works.
- **States:** Applied and declined suggestions show their status only, with no actions.
- **Live updates:** These are cards.

<!-- src: investigator/board/stream/SuggestionActions.tsx, shared/board/SuggestionLine.tsx, backend ttp/service.py (resolve_suggestion), reports/router.py (/cards/{id}/suggestion) -->

### Card editor (inline)

- **Who:** The author of a note, excerpt, hypothesis, query, or check card that is not evidence, on a board they can post to. You open it from the card's **Edit** menu item.
- **Purpose:** Fix a card's text in place.
- **Layout:**
  - An auto-growing textarea that replaces the card body, from two rows. It is monospace for excerpts and queries. The card's chip row is hidden meanwhile.
  - A hint: **Autosaves. Others see your name on this card while you edit. Manual tags stay attached to their text.**
  - **Done**.
- **Interactions:**
  - Opening takes the card's edit lock (`POST /cards/{id}/lock`). An editing session begins when the lock is taken afresh (the editor held no live lock, or it had lapsed) or takes over the lock the author got when posting the card. The editor's renewals and autosaves continue the session, and the card's edit history keeps one earlier text for it, the text from before it began, once its text changes (2.2).
    - If someone else holds the lock, it toasts **{name} is editing this card** and closes the editor.
    - The lock is renewed every 20 s and released when the editor closes. The lock itself lasts 30 s.
  - Typing autosaves 500 ms after the last keystroke (`PATCH /cards/{id} {body}`). The server re-runs observable extraction. Manual tags move with their text, or are dropped if their text disappears.
  - **Escape**, or **Ctrl/Cmd+Enter**: saves now and closes.
  - **Done**: saves and closes.
  - A second press while that save is in flight does nothing. If the save fails, the editor stays open with the text (and the lock).
  - Errors toast, an autosave's too. For example, 409 **This card is evidence; its content is immutable (edit the caption instead)**, 422 **Write the hypothesis** when a hypothesis is emptied, and 422 **Say what you checked** when a check is emptied.
  - Closing reloads the board. A click inside the editor does not select the card.
- **States:** Others see the lock badge with your name on the card.
- **Live updates:** `lock` messages refresh the badge for everyone.

<!-- src: investigator/board/stream/CardEditor.tsx, investigator/board/constants.ts (LOCK_RENEW_MS), backend boards/routes/cards.py (lock/unlock), boards/card_locks.py (lock_card, keep_lock), boards/cards.py (update_card, extract_card), boards/history.py -->

### TTP selection bar

- **Who:** Appears when anything is selected for a TTP report. Selecting needs can edit.
- **Purpose:** Collect events and cards that show one technique, then report them as a TTP or add them to an open draft.
- **Layout:**
  - A status bar above the composer: a crosshair icon and **`N events, M cards`** selected, leaving out a part that is zero ("2 cards selected", "1 event selected").
  - Then **Add to {key}**, **Report as TTP** (with key hint ⇧T), and **Clear**.
- **Interactions:**
  - **Add to {key}**. Shown when a TTP report the team can still edit (a draft, or one returned to the team) is open in the drawer and you can edit. One at a time, in order, it adds each selected event, then for each selected card its event (an event card) or its evidence (if not tombstoned).
    - Selected cards with neither (plain notes) are skipped silently.
    - Toast **Added to {key}**, then the selection is cleared. The button stays busy until the board has reloaded.
    - If an add fails, it toasts why and stops; what was already added stays, and so does the selection.
  - **Report as TTP** (can report TTP; Shift+T): opens the **Report as TTP** dialog with the selection.
  - **Clear**: empties the selection. Escape also clears it when neither Peek nor the TTP drawer is open.
- **States:**
  - Hidden when nothing is selected.
  - The selection resets when you move to another board.
- **Live updates:** None.

<!-- src: investigator/board/page/SelectBar.tsx, investigator/board/page/ttpSelection.ts, investigator/board/page/boardActions.ts (addSelectionToDraft, reportAsTtp), investigator/board/page/boardKeys.ts (escape), investigator/board/page/useBoardPage.ts (draft) -->

### Composer

- **Who:** Needs can post. When you cannot post, it is replaced by the read-only reason text.
- **Purpose:** The capture box. Typing becomes a card. Pasting logs becomes an excerpt card at once. Pasting or dropping files makes evidence.
- **Layout:**
  - A reply banner, when replying: **Replying to {name}:** {first 80 chars} **cancel**.
  - **The coach line**, above the textarea (not while the coach is paused), from `GET /me/coach` (5), read every 2 seconds while the coach is answering the person's question and every 30 seconds otherwise, and again whenever a card changes on the board. The page counts the coach as answering only until the time `busy` gives (`until`; the line clears then, even with no new read) and not while the status can't be read (a failed read keeps the last one); this holds for the line, the badge below and the **@coach** dialog:
    - while it is answering their question: a spinner and **The coach is answering your question… You can ask again once it has answered.** (**…your question on another board…** when it is another board's);
    - when a model may answer: **Coach answers from** and a switch **Model** / **Question bank** (their choice, saved at once with `PUT /me/coach`), then, for Model, **Model answers left: {n} of {limit} this hour · {n} of {limit} today** (a part without a limit left out; **No limit on model answers** with neither), or, for Question bank, **No model is asked**;
    - when no model may answer: **The coach answers from the question bank.**
  - The textarea (aria "New card"). It grows with its lines from 2 to 10 rows, and is monospace in Excerpt and Query modes.
  - The footer:
    - the mode switch **Note** / **Excerpt** / **Query**;
    - the platform select (Query mode only);
    - **Attach**;
    - the save state: blank until the first save and again after Enter, then **Saving…**, **Saved**, or **Not saved** (in red, after a failed save, which also toasts why; the text stays in the box);
    - the **coach will answer** badge (**the coach is paused** while the Intel cell has paused it; **the coach is still answering your last question**, amber, while it is, 5), beside the save state, when the text contains `@coach`;
    - on the right: **Log a check** (team, can post; tooltip **Record a search that found nothing, or couldn't be run, so nobody runs it again**): opens **Log a check**.
    - **Add findings** (team, can edit; tooltip **Paste what a search or a tool found, review it, save it all (F)**): opens **Add findings**. It is filled, the footer's main action, while the box is empty, and plain once there is text (**Done** then takes over). Pasting into the box itself works as described below.
    - **Done ↵**, when there is text.
- **Interactions:**
  - **Typing:**
    - The first pause of 500 ms creates the card (`POST /investigations/{id}/cards` with the current mode, the query platform, and the reply target). Later pauses update it. Those saves write the new card, so its edit history keeps none of them (2.2). Emptying the box saves the empty text: the card stays on the board, blank, and Enter lets it go as it is.
    - While the card is unfinished, the composer keeps its lock: every 20 s it renews it as the lock of a card still being written (`POST /cards/{id}/lock` with `{"writing": true}`), so a long pause does not let it lapse and make the next save an edit. It renews nothing before the card exists or once it is finished.
    - Other people see the unfinished card with your avatar and a lock badge. You do not see it in your own stream yet.
    - If the first saved text contains `@coach` (at the start or after a space), the server queues the coach.
    - The card is always saved. When the coach can't run (paused, rate limited, or still answering the person's last question), the server skips it and says why in the reply (`coach_skipped`); the composer toasts **Your card is saved; the coach won't answer it.** followed by the reason, once.
  - **Enter** (not Shift, not during IME composition), or **Done**: finishes the card.
    - It saves any pending text, releases the lock, and clears the box. If that save fails, it toasts why and keeps the text and the card (still locked) for another Enter. A save still in flight is waited for, so Enter during the first save, or Enter twice, makes one card.
    - It resets Excerpt mode to Note, and clears the reply target. On an empty box with no card, that is all Enter does.
    - If `@coach` was added after the first save, it asks the coach explicitly (`POST /investigations/{id}/coach`). If that is refused, it toasts the same **Your card is saved; the coach won't answer it.** with the reason.
  - **Shift+Enter**: new line.
  - **Escape**: leaves the box (blur). The text and the unfinished card stay.
  - **Paste** (into the box):
    - If the clipboard has files, each file is uploaded as evidence (see Attach).
    - In Query mode, text pastes normally.
    - Otherwise, if the box is empty, no card is in progress, and the pasted text has two or more non-empty lines (or has a timestamp and is longer than 30 characters):
      - an **excerpt** card is created at once and unlocked; it is not a reply, even while the reply banner shows, and the banner stays;
      - the new card is selected;
      - if it has a timestamp and you can edit, a toast reads **Timestamps found: Make events on the card (M) turns lines into events**.
    - Any other paste just inserts text.
  - **Drop files** on the composer: each file is uploaded as evidence. Dragging non-file data is ignored.
  - **Mode switch Note / Excerpt / Query.** Locked once the card has been saved; the tooltip then reads **The card's kind is set once it is saved; finish it to switch**.
  - **Query platform** select (aria "Query platform"). Options: **Splunk**, **Elastic**, **Security Onion**, **Sentinel**, **CrowdStrike**, **Defender**, **Active Directory**, **pfSense**, **Other**.
    - Disabled once the card is saved.
    - The choice is remembered in `localStorage` (`bluemeld.query.platform`). Default Splunk.
  - **Attach** (tooltip **Attach a file or screenshot (S)**): opens a file picker that accepts any file type, with multiple selection. The S key's picker offers only the types listed under the quick bar's **Screenshot or file**.
    - Each file is posted to `POST /investigations/{id}/evidence`. It is hashed and creates an image or file card.
    - Toast per file: **Screenshot added as evidence (hashed)** or **File added as evidence (hashed)**.
    - Per-file errors toast and the rest continue. 413 reads **Files are limited to 25 MB** (default `max_upload_mb`).
  - **Reply banner cancel:** clears the reply target. A card already saved as a reply is posted again without it on its next save, as for **Reply** (Stream cards).
- **States:**
  - Placeholders by mode:
    - Note: **Type a note, paste logs or a screenshot, drop files… (Enter to finish, Shift+Enter for a new line, @coach to ask)**
    - Excerpt: **Paste log lines or tool output; kept verbatim (Enter to finish)**
    - Query: **Paste or write the query you ran (Enter to finish, Shift+Enter for a new line)**
  - Read-only: one line with the read-only reason, or **This board is read-only.**
  - Leaving the page with unsaved text saves it, but does not finish the card or release its lock. The lock expires after 30 s.
- **Live updates:** None of its own. Each save invalidates every board query and every workspace query.

<!-- src: investigator/board/stream/Composer.tsx, investigator/board/stream/ComposerFoot.tsx, investigator/board/stream/CoachLine.tsx, investigator/data.ts (useMyCoach), investigator/board/stream/useCardDraft.ts, investigator/board/page/StreamPane.tsx, investigator/board/page/text.ts (readOnlyReason), investigator/board/constants.ts (PLATFORMS, LOCK_RENEW_MS), investigator/data.ts (hasTimestamp), shared/latestSave.ts, backend boards/routes/cards.py (create_card, lock_card), boards/card_locks.py (lock_posted_card, keep_lock), boards/routes/evidence.py (upload_evidence), agents/coach.py (detect_mention), agents/router.py -->

### Tag pill and tag menu

- **Who:** Needs can edit. Without it the floating pill never shows, **I** and **Alt+T** do nothing, **Tag selection** in the quick bar is disabled, and a click on a chip or a highlighted value toasts **Tagging is for the team while the board is open**.
- **Purpose:** One keyboard-driven gesture to turn selected text into a typed observable on the board. The menu also offers follow-ups that fit the value:
  - make an event at this time;
  - say this value identifies a system;
  - import a system from the COP;
  - file the value into the open TTP draft;
  - flag it as an IOC;
  - remove it.
- **Layout:**
  - **Floating Tag pill:** a small **Tag I** button (**Tag** while advanced tools are hidden), just right of and a little above the end of any non-empty text selection inside a card body in the stream, not in a text box (tooltip **Tag the selection (I)**). It does what **I** does. It hides on scroll and while the menu is open.
  - **Tag menu:** a popover (a dialog named "Tag as an observable") next to the selection. It opens below the selection if it fits, or on the roomier side, and is at most 72vh or 540 px tall. It has:
    - a head: the value plus a badge.
      - ✓ and the type's label, such as ✓ **IPv4** (tooltip **Already on this investigation**), for a confirmed chip. The head then shows the chip's stored value.
      - **suggested** for an unconfirmed chip.
      - In free mode, a text box instead (placeholder **Type or paste a value to add**).
    - a list of type rows, then action rows;
    - a footer hint.
- **Interactions:**
  - **Ways to open:**
    - **I** or **Alt+T**, the Tag pill, **Tag selection** in the quick bar, or **Add** in the Observables tab.
      - If focus is in a text box (a text area, or a text or search input), where a plain I types the letter, **Alt+T** opens the menu on that field's selection, or on the word at the caret. The menu sits at the caret. When it closes with Escape or after it acts, focus returns to the field with the selection restored.
      - Otherwise it uses the page selection (up to 2,000 characters). Surrounding whitespace, quotes, trailing commas or semicolons, and one wrapping bracket pair are trimmed. If the selection is inside a card's text, the menu also knows the card, the character span, the 40 characters before it, and, in an excerpt or query card, the CSV, TSV, or pipe column header above it (the card's first line).
      - With no selection, or from **Add**, it opens in free mode with an empty value box: near the stream's lower-left corner, or by the **Add** button.
    - Clicking a chip or a highlighted span opens it on that chip.
  - **Type rows:**
    - One row per taxonomy group, ordered by best guess. Groups: Address, Name, Hash, Web, Email, Path, Command line, Timestamp, Other.
    - The best candidate is first and badged **best guess** (when anything matched). The row matching a confirmed chip is badged **current**. Opened on a chip, the menu starts on the chip's type, with that type's group open when it is not the group's best guess.
    - A row names the subtype, then its type when that differs (**IPv4 · IP address**). A row that matched also shows the value as that type stores it, when that differs from the selection.
    - The first nine rows are numbered 1–9.
    - A group with no match shows `{Group}…`. The Other group shows **Other…** *find any type, or add one*.
    - Groups with subtypes show a caret.
    - Clicking, Enter, or the row's number accepts that type:
      - A group with no match opens its subtypes instead of guessing. The open group lists its types after the first; its own row then accepts the first type (for Address, IPv4).
      - **Other…** with no match opens the type finder: **Choose a type for {value}**, with a back arrow.
      - Picking **Timestamp** (not stored as an observable) does **Make event at this time** instead, with no time filled in when the value does not parse as one.
    - Accepting creates or confirms the observable on the board with mark "observed", the IOC flag if you ticked it, the card's evidence (if the card is evidence and the evidence is not tombstoned), and the card span. Toast **Tagged {type label} {value}**. Then the menu closes.
    - A value the chosen type can't hold is refused before anything is sent, with a toast saying why. Only IP addresses are checked: **10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range**. A write that fails toasts the reason. Either way the menu stays open.
    - The menu sends one write at a time. While one is in flight, further picks do nothing.
    - On a confirmed chip:
      - Choosing another subtype of the same type changes the subtype.
      - Choosing a different type removes the old observable from the board, then adds the new one.
      - Choosing the current type again closes the menu with no toast.
    - Your choice is remembered per value shape in `localStorage` (`bluemeld.tag.recent`) to boost future guesses.
  - **Action rows** (shown when you can edit):
    - **Make event at this time.** Shown when the value parses as a timestamp and the Timestamp group matched (or the Timestamp type is picked).
      - The hint shows the time in UTC, as `2026-03-14 08:14:05Z`.
      - It opens **New event** with the time, precision (day for a date only, otherwise second), and the source card.
      - Accepted formats: 10-digit epoch seconds, 13-digit milliseconds, ISO (`-` or `/` in the date, `T` or a space before the time, seconds optional, a `.` or `,` fraction, then an optional `Z`, `UTC` or offset such as `+02:00`, `+0200` or `+02`; with no zone it is UTC), syslog `Mon DD HH:MM:SS` (current UTC year), or a date: the same forms the event suggestions read. A date or time the calendar doesn't have (Feb 30, 24:00) is no timestamp. Anything else falls back to browser date parsing, read as UTC unless it names a zone (`GMT`, `+0200`, `PST`).
    - **This identifies… a system** (hint →). Shown for IP, MAC, host, and domain values. It opens the sub-panel **Which system does {value} identify?** with a system search (placeholder **Search systems**; existing systems only) and **New system named by {value}**.
      - Picking a system tags the value, then adds it as that system's identifier. Toast **{value} now identifies {system}**.
      - If the value already identifies another system (409), the panel shows the server message (**{value} already identifies {other}**) and **Merge {other} into {picked}? They become one system; the merge is an alias you can undo from the system panel.**
        - **Merge**: toast **{other} merged into {picked} (undo from the system panel)**.
        - **Open {other}**: opens that system's panel.
        - **Back**.
      - **New system named by {value}** tags the value, closes the menu, and opens the new-system form pre-filled with the identifier.
    - **Import {label} from the COP** (up to 3; hint `release #N · role`). Shown when the workspace's COP releases contain a system with this identifier. It tags the value and imports that COP system. Toast **Imported {label} from the COP**. If the COP lookup fails, the menu shows "Could not look the value up in the COP" with the reason and **Try again** under the rows.
    - **Add to draft as {field}** (up to 3), and **Add to draft as supporting** (hint: the draft's key). Shown when the TTP report open in the drawer can still be edited (a draft, or one returned to the team; the rows say "draft" either way) and the picked type is stored (not Timestamp).
      - The field rows list empty observable fields that accept this type and subtype.
      - Each tags the value, then files it in the report. Toasts **Filed under {field} in {key}** / **Added to {key}**.
    - **Flag as IOC** (or **Flag as IOC candidate** when the org's IOC mode is `fusion_confirms`). A checkbox row with hint **I**. It is not shown while the picked type is not stored (Timestamp).
      - For a new value it ticks a flag that is applied when you accept a type. The footer then shows **counts as an IOC**, or **IOC candidate: {Intel cell} confirms**.
      - For a confirmed chip it acts at once, and the menu closes. The row reads **Remove the IOC flag** when flagged. Toasts:
        - **IOC flag removed**
        - **Flagged as an IOC candidate for the {Intel cell}**
        - **Flagged as an IOC**
      - When the Intel cell has decided a confirmed chip's value (IOC or Not an IOC), the row is hidden, the footer drops **I IOC**, and a note reads **IOC: The {Intel cell} set this IOC decision; ask them to change it.** (or **Not an IOC: …**). **I** then toasts that sentence instead of flagging. The Observables tab follows the same rule, and the server refuses a team flag or unflag there with 403 **The {Intel cell} set this IOC decision; ask them to change it**.
      - On a confirmed chip, if the board's observables (where the decision is read) fail to load, the menu shows "Could not load the board's observables" with the reason and **Try again**.
      - Tagging a new value with the flag ticked tags it either way; a flag never overrides the Intel cell's decision.
    - **Remove from this investigation** (danger; confirmed chips only). Removes the observable from the board, with the chips tagged by hand for it, at once and with no confirmation. Toast **Removed {value}**.
    - Resting the mouse on an action row explains its glossary term beside the menu (Part 7): **Make event at this time** (Event), **This identifies… a system** (System), **Import {label} from the COP** (COP), **Add to draft as …** (TTP report), the IOC row (IOC, or IOC candidate in `fusion_confirms` mode), and **Remove from this investigation** (Observable). While that explanation is open, Escape closes it and leaves the menu open.
  - **Keyboard in the menu** (keys do not reach board shortcuts while focus is in the menu):
    - **↓/↑** move.
    - **Enter** runs the highlighted row.
    - **1–9** pick a numbered type.
    - **1–9**, **→**, **←** and **I** count only outside the value box and without Ctrl, Alt or Cmd. In free mode, where focus stays in the box, they type into it. **↓/↑**, **Enter** and **Escape** work from the box too. In a sub-panel only Escape belongs to the menu.
    - **→** opens subtypes, or opens the system sub-panel on the "identifies" row. **←** closes subtypes.
    - **I** toggles the IOC flag.
    - **Escape** goes back from a sub-panel, else closes.
    - The pointer only highlights rows. The type that action rows apply to changes only with the keyboard.
  - **Closing:** Escape, a click outside, a window resize, or moving to another board.
  - **Type finder** (the Other… sub-panel; see Dialogs and drawers): pick any type, or **Add the type {name}** *for everyone*.
- **States:**
  - Empty value: **Type a value: IP, domain, hash, account, URL…**
  - Footer:
    - **↵ accept · 1–9 pick · → subtypes · I IOC · Esc cancel**
    - **Esc back** in a sub-panel
    - **Saving…** while busy
  - If the board turns read-only while the menu is open, accepting toasts **The board is read-only right now**.
- **Live updates:**
  - The COP lookup is cached for 60 s.
  - The known-value index used to boost guesses is cached for 60 s and refreshes with the workspace's queries (see the page's Live updates).

<!-- src: investigator/board/tag/TagMenu.tsx, investigator/board/tag/selection.ts, investigator/board/tag/actionRows.tsx, investigator/board/tag/TagMenuList.tsx, investigator/board/tag/useTagActions.ts, investigator/board/tag/useMenuKeys.ts, investigator/board/page/SelectionPill.tsx, investigator/board/tag/useTypeChoice.ts, investigator/board/tag/model.ts, investigator/board/tag/TypeRow.tsx, investigator/board/tag/TagMenuHead.tsx, investigator/board/tag/useTagContext.ts, investigator/board/tag/tagging.ts, investigator/board/tag/useMenuFocus.ts, investigator/board/tag/useMenuPlacement.ts, investigator/board/tag/IdentifySystemPanel.tsx, investigator/board/tag/MergeConflictPanel.tsx, investigator/board/tag/OtherTypePanel.tsx, investigator/board/page/BoardOverlays.tsx, investigator/board/page/boardKeys.ts, investigator/board/page/useTagging.ts (tagSelection, tagChip), shared/observables/classify.ts, shared/observables/labels.ts, shared/observables/TypeFinder.tsx, backend observables/routes/board.py, observables/service.py, environment/systems.py, environment/routes/systems.py (add_identifier, merge_systems), cop/router.py (team_lookup, team_import), observables/routes/observable.py (set_ioc), boards/cards.py (confirm_observable, remove_observable) -->

### Quick-action bar

- **Who:** Everyone sees it. Buttons are disabled per the rules below.
- **Purpose:** One-click and one-key access to the main actions.
- **Layout:**
  - A vertical column of icon buttons. A small key letter sits in each button's bottom-right corner. The label pops out to the left of the bar on hover or keyboard focus.
  - Eight buttons also explain their glossary term beside the bar, on hover and focus (Part 7): **Screenshot or file** (Evidence), **Tag selection** (Observable), **Event** (Event), **Report as TTP** (TTP report), **Adjacent (N)** (Adjacent board), **Hypothesis** (Hypothesis), **Ask {Gold}** ({Gold}), **Request action** (Action request). Their explanation starts with the button's label and key (for example **Tag selection (I)**), and they have no browser tooltip; the other buttons keep the browser tooltip `{label} ({key})`.
  - At 860 px or less it becomes a horizontal row at the top with no labels.
- **Interactions** (label, key, enabled when):
  - **Add findings** (F; filled, the bar's main action): can edit. Opens **Add findings**.
  - **Note or paste** (V): can post. Focuses the composer.
  - **Screenshot or file** (S): can post and team. Opens the composer's file picker, offering images, `.log .txt .csv .json .pcap .pcapng .evtx .eml .pdf`.
  - **Tag selection** (I): can edit. Opens the tag menu on the current selection.
  - **Event** (E): can edit. Opens **New event**.
  - **Report as TTP** (⇧T): can edit and can report TTP. Opens **Report as TTP**, seeded from the TTP selection, or else from the selected card. ⇧T where this is disabled toasts **Reporting TTPs is for the team while the board is open**.
  - **Adjacent (N)** (N): team or Intel. Opens **Adjacent {investigations}**.
  - **Hypothesis** (H): team and can post. Opens **Change the hypothesis**.
  - **@coach** (C): team, can post, and the coach is not paused. Opens **@coach**. Disabled on a closed or merged board, where the server refuses it (409).
  - **Ask {Gold}** (G): team and can post. Opens **Ask {Gold}**, about the selected card if one is selected.
  - **Request action** (A; red on hover): can raise action. Opens **Request action**.
  - **Link investigation** (L): team or Intel. Opens **Link another investigation**.
- **States:**
  - Disabled buttons are dimmed.
  - With advanced tools hidden, **Adjacent (N)** and **Link investigation** are left out (the header's More menu has both) and the key letters are hidden. N and L still work.
- **Live updates:** The **Adjacent (N)** count and enabled states follow the header refresh.

<!-- src: investigator/board/page/QuickBar.tsx, investigator/board/page/abilities.ts, investigator/board/page/boardKeys.ts, investigator/board/page/boardActions.ts (reportAsTtp), investigator/board/page/ttpSelection.ts (ttpSeed), shared/ui/KeyHint.tsx, shared/ui/useTermTip.tsx, investigator/board/styles/board-side.css, investigator/board/styles/board-page.css, investigator/board/styles/board-tagmenu.css -->

### Side pane tabs

- **Who:** Everyone.
- **Purpose:** The structured view of the board.
- **Layout:** A pane named **Investigation details**, with a tab strip: **Summary**, **Events** (count), **TTP reports** (count, excluding withdrawn), **Observables** (count), **Systems**, **Evidence** (count). The active tab's body scrolls below. Every tab but **Summary** explains its glossary term (Event, TTP report, Observable, System, Evidence) under it, on hover and focus (Part 7).
- **A narrow pane:** the strip never scrolls. The tabs that don't fit its width go under **More** at its end, a button named for them (`More tabs: Systems, Evidence`) whose menu lists each with its count. The open tab always stays on the strip, in the last place when it would not fit in order; picking one from **More** opens it there and moves the focus to it. Below 860 px the pane takes the full width and every tab fits.
- **Interactions:**
  - Click a tab, or press **1**–**6**.
  - The last tab is remembered in `localStorage` (`bluemeld.board.tab`). The default is Summary.
  - Clicking the header's TTP counts selects **TTP reports**.
  - Clicking the hypothesis bar (when you can't change the hypothesis) selects **Summary**, and so does the what's-next strip's **Write the summary for {Management}**.
- **States:** Each tab is described below.
- **Live updates:** The events, observables and evidence counts refresh with their lists; the TTP reports count comes from the board header (`ttp_counts.total`) and refreshes with it.

<!-- src: investigator/board/side/SideTabs.tsx, investigator/board/page/useSideTab.ts, investigator/board/page/BoardSidePane.tsx, investigator/board/InvestigationPage.tsx (onHypothesis), investigator/board/page/NextSteps.tsx (SummaryButton), shared/ui/Tabs.tsx, shared/ui/tabFit.ts -->

### Summary tab

- **Who:**
  - Everyone reads it.
  - Writing the summary, management summary, and assessment needs can edit.
  - **Change** (hypothesis), **Log a check** and **Ask** need team and can post.
  - **Link** and the Questions section need team or Intel. Removing a link needs team.
  - **Request action** needs can raise action.
  - Remediations need can edit; a remediation's **Request action** also needs can raise action.
  - **Rewrite for management** needs the coach enabled (a model usable under the model policy, 3.3), not paused, and can edit.
- **Purpose:** The board's own writing, its hypothesis history, the checks already run, links, action requests and remediations, and questions to Gold.
- **Layout:** Sections:
  - **Technical summary**, with the hint "For the team, Intel and the coach. Hosts and indicators are fine here."
  - **Summary for {Management}**, with the hint "{Management} sees this on the live board. Plain language, no indicator values." and, while **Rewrite for management** is offered, " Rewrite for management drafts it from the technical summary."
  - **Assessment**
  - **Hypothesis** (count)
  - **Checks** (count)
  - **Links** (count)
  - **Actions and remediations** (count)
  - **Questions to {Gold}** (count)
  - Seven section titles are glossary terms (Part 7): **Technical summary**, **Summary for {Management}**, **Assessment**, **Hypothesis**, **Checks** (Check), **Actions and remediations** (Action request) and **Questions to {Gold}** ({Gold}).
- **Interactions:**
  - **Technical summary**, **Summary for {Management}**, **Assessment** text areas. The two summaries have different readers: the technical summary is the team's own account (the board list, deconfliction, the coach and the Intel cell read it), and only the summary for {Management} reaches {Management}, on its live view of the board. They autosave 700 ms after typing stops, and on blur. They show **Saving…** then **Saved**. Errors toast, for example 409 **The board is closed**; the field then keeps the typed text and shows **Not saved** until a save succeeds (leaving the field again retries).
    - Placeholders:
      - **Two to five sentences: what was observed, on what, when, and what it appears to be.**
      - **Impact, scope, current status, next steps, in plain language. No indicator values.**
      - **What the adversary is doing and why you believe it; what would change your mind.**
    - Read-only viewers see the text, or the placeholder as a muted prompt.
    - Updates from others appear only while you are not in the field.
  - **Rewrite for management** (ghost; tooltip **The coach drafts a plain-language version from your summary and assessment**).
    - Queues a coach rewrite. Toast **The coach is drafting a plain-language version; it will appear as a card**.
    - The draft arrives as a coach card with **Use this draft**.
    - Errors:
      - 409 **The coach is paused by the {Intel cell}**
      - 429 **The coach is rate limited on this board; try again in a few minutes**
      - 409 **The plain-language rewrite needs a model; this organization's model policy is off**
      - 409 **The coach is still answering your last question; ask again once it has answered**
      - 429 **You have used your model allowance ({n} coach answers in this hour); the plain-language rewrite needs a model, so try again later** ("in the last 24 hours" for the day's)
  - **Assessment confidence:** a field labelled **Confidence** (hint "How sure the team is of this assessment.") with **Low** / **Medium** / **High**. Clicking the active value clears it. Read-only viewers see a badge `{x} confidence`.
  - **Hypothesis:**
    - The list is newest first; the current one is highlighted. Each entry shows its time.
    - **Change** opens **Change the hypothesis**.
    - Empty: **What do you think is happening? Write down your best guess, then test it against what you find.** and, for team who can post, **Set your hypothesis** (key hint H), which opens **Change the hypothesis**. While the hypotheses load, a spinner (**Loading…**) instead; if they fail, **Could not load the hypotheses** with **Try again**.
  - **Checks** (4.24):
    - One row per check, oldest first, read from the board's cards: the outcome badge (as on the card), the text, then `{platform} · {data source} · {span}` and the words for the reason, muted.
    - Clicking a check's text (tooltip **Show the check in the stream**) selects its card in the stream.
    - **Log a check** opens **Log a check**.
    - Empty: **No checks yet. When a search finds nothing, or can't be run, log it so nobody runs it again.** While the cards load, a spinner (**Loading…**); when they fail, **Could not load the checks** with **Try again**.
  - **Links:**
    - Each row, for links in either direction, has a relation badge (**related**, **same campaign**, **duplicate of**) and a link `#N Title` to the other board. A board in another workspace shows **(another workspace)** as plain text to the team; the Intel cell sees it by name.
    - **×** (aria and tooltip **Remove the link**). Shown to team on outgoing links that are not `duplicate_of`. Deletes the link with no confirmation. Server 409 for merges: **Merges cannot be undone by deleting the link**. (The server also lets the Intel cell remove a link; the page offers it only to the team.)
    - **Link** opens **Link another investigation**.
    - Empty: **Boards that share systems or observables show under Adjacent (N); link the ones that belong together.**
  - **Actions and remediations:**
    - **Request action** opens **Request action**.
    - Each action request row shows:
      - a status badge (green for executed; red for failed, denied, or declined; amber for returned; blue otherwise);
      - **urgent** if urgent;
      - the action label (**Action** when the catalog entry is gone);
      - the target: a system pill (opens the system panel) or text;
      - **History** / **Hide**, which toggles the history list (time to the second, action, `by {name}`, note);
      - **Approved with a narrower scope: …** when set;
      - on returned requests, the Intel note in an amber callout with **Add evidence and resubmit** (team who can edit, so while the board is open: on a closed board the team resubmits once a lead reopens it), which opens **Resubmit action request**;
      - the outcome text, when there is one.
    - If the requests fail to load, **Could not load the action requests** with **Try again**.
    - **Remediations** (can edit only), oldest first:
      - Rows show the text · target, **Request action** (can raise action), and **×** (aria **Remove remediation**). × deletes with no confirmation. While they load, nothing shows; a failed load shows **Could not load the proposed remediations** with **Try again** above **+ Propose a remediation**.
      - **Request action** opens Request action pre-filled with the remediation, its text as the justification, and its system.
      - **+ Propose a remediation** opens:
        - a text box, placeholder **Proposed remediation (context for the reports)**. Enter adds when it is not empty.
        - a system picker, placeholder **On which system (optional)**;
        - **Add** (disabled until there is text);
        - **Close**.
      - Server 422: **Write the remediation**. An edit (`PATCH /remediations/{id}`) is checked as adding is: the text is trimmed and can't be emptied, and its observable or system must be the board's workspace's (422 **That observable is not in this workspace**, **That system is not in this workspace**).
    - Read-only with no requests: **No action requests.** While the requests load, a spinner (**Loading…**) instead.
  - **Questions to {Gold}** (team or Intel):
    - Rows show a status badge (**open** amber, **answered** blue, **resolved** green), a platform badge, a time, and the question.
    - **Ask** opens **Ask {Gold}**, about the selected card.
    - Empty: **Tool specialists answer platform questions in the stream (G).** While the questions load, a spinner (**Loading…**) instead; if they fail, **Could not load the questions to {Gold}** with **Try again**.
- **States:** Closed or merged boards are read-only, and the remediations block is hidden entirely.
- **Live updates:** Header fields, hypotheses, remediations, action requests, and assistance requests refresh on the messages that refetch the whole board (see the board page's Live updates). The header, hypotheses, remediations and questions to {Gold} sit under the board's query key, so they also refetch on `card` messages; the checks refresh with the stream's cards.

<!-- src: investigator/board/side/SummaryTab.tsx, investigator/board/side/SummaryField.tsx, investigator/board/side/HypothesisSection.tsx, investigator/board/side/ChecksSection.tsx, shared/board/CheckList.tsx, investigator/board/side/LinksSection.tsx, investigator/board/side/ActionsSection.tsx, investigator/board/side/ActionRequestItem.tsx, investigator/board/side/Remediations.tsx, investigator/board/side/GoldSection.tsx, investigator/board/common/AutoText.tsx, investigator/board/common/ConfidenceSeg.tsx, backend boards/routes/boards.py, boards/routes/links.py, boards/routes/techniques.py, boards/routes/remediations.py, actions/routes/requests.py, actions/routes/assistance.py, agents/router.py -->

### Events tab

- **Who:**
  - Everyone reads it.
  - **Event**, **Suggest events**, the checkboxes, **Edit**, delete, and **Rewrite** need can edit. **Rewrite** also needs the coach enabled and not paused.
  - **Report N as TTP** also needs can report TTP.
- **Purpose:** The board's timeline of events, with selection for TTP reports.
- **Layout:**
  - A toolbar: **Event** (E), **Suggest events**, the **all** checkbox (only when there are events), and **Report N as TTP** (⇧T; only while events are selected).
  - The list: timed events in time order, then events with no time. Each row has:
    - a checkbox;
    - the event summary: kind, UTC time at its precision (**time unknown** without one), source → target system pills (a host-local event with only a target reads "on {target}"; a missing end is a **?** pill), `as {principal}`, an amber **in review** badge while a report under review cites it (tooltip **Cited by a TTP report under review; edit it after the report is returned**), and the analyst description;
    - a meta row: evidence refs `E#`, badges, and actions.
- **Interactions:**
  - **Event** opens **New event**.
  - **Suggest events** (tooltip **Turn the timestamped lines of an excerpt into events (M on a card)**).
    - If the selected card is one Make events reads (an excerpt, note, query or file card with a timestamp in its text, or with readable evidence text that is not tombstoned), it opens **Make events from this card** for it.
    - Otherwise it opens **Suggest events from which card?**
  - **all** checkbox (tooltip **Select all for a TTP report**): selects or clears every event.
  - **Row checkbox** (aria **Select for a TTP report**): toggles one event in the selection.
  - **Report N as TTP**: opens **Report as TTP** with the selection.
  - **System pills** open the system panel.
  - **E# buttons** (tooltip **Show the evidence**): select the evidence's card in the stream and scroll to it.
  - **cited by a report in review** (lock icon; tooltip **Cited by a TTP report under review; it unlocks when the report comes back**): opens that report in the drawer.
  - **Add to {key}**: shown when the report open in the drawer is a draft or returned (whichever board it belongs to), you can edit (not on a closed board, not to a reader outside the team), and the report does not yet cite this event. Toast **Added to {key}**.
  - **Rewrite** (tooltip **The coach drafts the management description**). Not for containment events or frozen events. Toast **The coach is drafting a management description; it will appear as a card**. Errors as in the Summary tab.
  - **Edit** (tooltip **Edit**): opens **Edit event**. Disabled while frozen; the tooltip then reads **Frozen while a report that cites it is under review**.
  - **Delete** (trash; tooltip **Delete**): opens **Delete this event?**. Disabled while frozen, with the same tooltip.
  - Containment events have no Rewrite, Edit, or Delete.
- **States:**
  - Loading spinner. A failed load shows **Could not load the events** with **Try again**.
  - Empty: **No events yet**; **Event: one thing that happened at a known time, such as a sign-in, a connection or a program starting.** (Event is a glossary term); **They come from timestamps in your cards: Make events turns a card's timestamped lines into events, and the tag menu makes one from a selected timestamp. You can also add one yourself.** Then, for can edit, **Make events** (primary), which does what **Suggest events** does, and **Add an event** (E), which opens **New event**.
  - **no management text** badge (amber): shown when an event has a source or target but no management description.
  - Picked rows are highlighted.
- **Live updates:** Events refetch on the messages that refetch the whole board (see the board page's Live updates).

<!-- src: investigator/board/side/EventsTab.tsx, investigator/board/side/EventsToolbar.tsx, investigator/board/side/EventRow.tsx, investigator/board/common/EvRefs.tsx, investigator/board/page/boardActions.ts (suggestFromPane), investigator/board/ctx.tsx (suggestsEvents), shared/board/EventSummary.tsx, backend boards/routes/events.py (list_events), boards/events.py (require_event_editable, delete_event) -->

### TTP reports tab

- **Who:** Everyone reads it. **New TTP report** needs can edit and can report TTP.
- **Purpose:** The TTP reports that originate on this board.
- **Layout:**
  - A toolbar: a summary line, then **New TTP report** (⇧T).
  - One row per report. Top line: key, technique and tactic (or **No technique yet**), and the status pill. Bottom line: title, actor badge, **N gaps**, and the completeness bar with its percent.
- **Interactions:**
  - **New TTP report** opens **Report as TTP**. It uses the current selection, or the selected card when nothing is selected.
  - **Row:** click opens the report in the drawer. The open report's row is highlighted.
- **States:**
  - Summary line: the count, then each stage that has reports, in the order draft, returned, in review, accepted, for example `4 reports · 1 draft · 1 returned · 1 in review · 1 accepted`. With none: **One report per technique occurrence.** (technique is a glossary term)
  - Status pill labels:
    - **Draft**
    - **Under review: {stage}** (**Under review** without a stage)
    - **Returned by {stage}** (**Returned** without one)
    - **Accepted (vN)** (**Accepted** without a version)
    - **Withdrawn**
  - **N gaps** (amber): blocking gaps, shown only on draft or returned reports.
  - Loading spinner. A failed load shows **Could not load the TTP reports** with **Try again**.
  - Empty: **No TTP reports yet**; **TTP report: a report of one technique the attacker used, once: where, when, and the proof.** (TTP report is a glossary term); **Select the events (Events tab) and cards (X or Ctrl+click) that show one technique, then Report a technique. The report fills itself from what you selected.** Then, for can edit and can report TTP, **Report a technique** (primary, ⇧T), which opens **Report as TTP** as **New TTP report** does.
  - Withdrawn reports are listed below the others in a collapsed group, **Withdrawn (N)** (shown only when there are some; `GET …/ttp-reports?include_withdrawn=true`). Opening it lists them like the other rows; a click opens the report, where a lead can **Reopen for an update**. If that list fails to load, **Could not load the withdrawn TTP reports** with **Try again** shows in the group's place. The summary line, the tab count, and the header counts leave withdrawn reports out.
- **Live updates:** The list refetches on the messages that refetch the whole board (see the board page's Live updates).

<!-- src: investigator/board/side/TTPTab.tsx, shared/ttp/TtpStatusPill.tsx, shared/ttp/ActorBadge.tsx, shared/ttp/CompletenessMeter.tsx, backend ttp/routes/reports.py (board_ttp_reports), reports/stages.py (team_status) -->

### Observables tab

- **Who:**
  - Everyone reads it.
  - **Add**, IOC flags, remove, and Mark need can edit.
  - **Mark common** / **Not common** need lead or Intel.
  - **Link…** and removing a link to another value need can edit.
- **Purpose:** What the team has tagged, grouped by kind. It shows IOC flags, where else each value appears, the system it names, and how it relates to other values.
- **Layout:**
  - A toolbar: the filter box, the **IOCs** checkbox, and **Add** (I).
  - Groups (Address, Name, Hash, …) in the order their first value appears, each with a count, then rows. Each row has:
    - type, value (monospace, tooltip with the full value), IOC badge (none while the value is not assessed), and flag / unflag / remove buttons;
    - a meta row: Mark, evidence refs, system pill, **also on N other board(s)** (a link or a button), **common**, **Link…** and **Mark common**;
    - the value's links to other values, one line each, as on the mind map ("resolves to {value}", "{value} is the parent of it"), then the note in brackets.
- **Interactions:**
  - **Filter observables:** matches the value or the type label as you type.
  - **IOCs** checkbox: shows only IOC and IOC candidate values.
  - **Add**: opens the tag menu in free mode, under the button.
  - **IOC badge:** **IOC**, **IOC candidate**, or **Not an IOC**. The tooltip shows the IOC note, or **Set by the {Intel cell}**, or **Flagged by the team**.
  - **Flag** (aria **Flag as IOC**). Tooltip **Flag as an IOC candidate; the {Intel cell} confirms it** in `fusion_confirms` mode, otherwise **Flag as an IOC; it counts as one right away**.
    - Toast **Flagged as an IOC candidate; the {Intel cell} confirms it** or **Flagged: it counts as an IOC now**.
  - **Unflag** (aria **Remove the IOC flag**). Toast **IOC flag removed**.
  - Flag and unflag are hidden when Intel set the value to IOC or Not an IOC; the row says **set by the {Intel cell}** instead (tooltip **The {Intel cell} set this IOC decision; ask them to change it**). The tag menu follows the same rule, and the server refuses a team flag or unflag on such a value with that 403. The IOC state belongs to the observable across the whole workspace, not to this board.
  - **×** (aria **Remove**; tooltip **Remove from this investigation**): removes the value and its manual tags from this board. No confirmation. Toast **Removed {value} from this investigation**.
  - **Mark** select: **observed** / **derived** / **hypothesized**. Saves at once. Someone who can't edit sees the mark as text.
  - A value's changes (flag, remove, mark, common, removing a link) run one at a time: its controls are disabled until the board has reloaded after the last one.
  - **E#** (tooltip **Show the evidence**): selects the evidence card.
  - **System pill** (tooltip **Names the system {label}**): opens the system panel.
  - **also on N other board(s)** badge, for the other boards the reader may read that have the value:
    - **One board:** a link to it (name **also on 1 other board: open #n {title}**, tooltip **Open #n {title}; Alt+← comes back**). A click hops there, as Hop does in Adjacent, so Alt+← comes back; a click with a modifier key (Ctrl, Shift, Cmd) is left to the browser, which opens a new tab or window.
    - **Several:** a button (name **also on N other boards: choose one to open**) that opens a menu. Each board is a link, "#n {title}" with its status badge; picking one closes the menu and hops there. The menu lists at most 20 (open boards first, then the most recently active); when the count is larger it ends with plain **and N more** (Adjacent can't list the rest: a value on that many boards is noise there). The menu opens over the page (7, Dialogs and drawers: Menu), so the pane doesn't clip it, and closes on Escape, a press outside it, or a scroll; Tab reaches its links.
  - **Link…** (tooltip **Record how this value relates to another, such as the address a domain resolves to**): opens **Link to another value** (Part 8, Mind map side panel). Saved: toast **Linked: {sentence}**, and the board reloads.
  - A link's **×** (aria **Remove the link: {sentence}**; tooltip **Remove this link**): removes it at once. Toast **Removed the link**.
  - **common** badge (tooltip **Marked common: ignored for adjacency and overlaps**).
  - **Mark common** / **Not common**. Toasts **Marked common: it no longer links boards** / **No longer marked common**. Server 403: **Only a lead or the {Intel cell} marks observables as common**. It stays available on a closed board: it changes how boards link (adjacency), not the board's content.
- **States:**
  - Loading spinner. A failed load shows **Could not load the observables** with **Try again**.
  - Empty: **No observables yet**; **Observable: a value you found and tagged on the board, such as an IP address, a domain, a file hash or an account.** (Observable is a glossary term); **BlueMeld spots values in what you add and shows them as chips under each card. Click one, or select text and press I, to tag it. Add findings tags the values you pick as it saves.** Then, for can edit, **Add findings** (primary), which opens **Add findings**.
  - If a filter matches nothing, the list is just blank.
  - Rows marked common are styled differently.
- **Live updates:** Refetch on the messages that refetch the whole board (see the board page's Live updates). IOC changes publish on `ws:`.

<!-- src: investigator/board/side/ObservablesTab.tsx, investigator/board/side/ObservableRow.tsx, investigator/board/side/observableGroups.ts, shared/board/OtherBoards.tsx, shared/ui/Menu.tsx, shared/observables/labels.ts, shared/observables/RelationList.tsx, shared/observables/LinkValueDialog.tsx, shared/observables/relations.ts, shared/format.ts (IOC_LABEL), backend observables/routes/board.py, observables/views.py (other_boards, relations_of), observables/routes/observable.py, observables/service.py (set_ioc), observables/relations.py -->

### Systems tab

- **Who:** Everyone reads it. **Add system** needs can edit.
- **Purpose:** The systems this board touches: event endpoints, observables that name a system, and systems on its TTP reports.
- **Layout:**
  - A hint line, **Click a system for its hub: identifiers, other boards, events, and TTP reports.** (system is a glossary term), then **Add system**.
  - Rows: system pill (colored by band), kind, then `N events · N identifiers · KEY, KEY`.
- **Interactions:**
  - **Row:** click opens the system panel (`?system=`).
  - **Add system:** opens the new-system form in the system panel.
- **States:**
  - Rows are sorted by event count, then TTP count, then label.
  - Loading spinner while the events, the observables, the workspace's systems, the TTP reports, or any one report load. If the events, the observables, the TTP reports, or any one report fail to load, **Could not load the systems** with **Try again** shows instead of the rows.
  - Empty: **No systems yet**; **System: a machine or service on a network: a laptop, a server, a firewall, or an attacker's server.** (System is a glossary term); **Events name a source and a target system, and tagging a host name or IP address that identifies a system links it here. The systems your team already knows are on the Environment page.** Then, for the team, the link **Open the Environment page** (`/w/{wsId}/environment`).
- **Live updates:** Events, observables, systems, and each TTP report's detail refetch on messages. Report details are cached for 15 s.

<!-- src: investigator/board/side/SystemsTab.tsx, investigator/board/side/systemUses.ts, investigator/systems/context.tsx -->

### Evidence tab

- **Who:**
  - Everyone reads it.
  - **Upload** needs team and can post.
  - Captions need can edit.
  - Evidence type needs can post (team or Intel, on an open board).
  - On a closed or merged board, captions and the evidence type are read-only; the server refuses both with 409 **The board is closed**. Download, **mgmt** (Intel lead), and Tombstone (lead) still work.
  - **mgmt** needs Intel lead.
  - Tombstone needs can tombstone.
- **Purpose:** Every hashed item on the board, what relies on it, and its handling marks.
- **Layout:**
  - A toolbar: the hint **Hashed on arrival and immutable. Screenshots and files are evidence at once; promote a pasted excerpt from its card menu.** (evidence is a glossary term), then **Upload** (S).
  - One row per item:
    - the `E#` button;
    - a thumbnail for images;
    - the caption and the type select;
    - a meta line: sha256, size, uploader, time, badges;
    - controls on the right.
- **Interactions:**
  - **Upload:** opens the composer's file picker with the evidence file filter. Same toasts as Attach.
  - **E#** (tooltip **Show the card**): selects the item's card in the stream.
  - **Thumbnail:** opens the image in a new tab.
  - **Caption** box (can edit). Placeholder **Caption: what to look at** for images, otherwise the file name, the start of the text, or **Caption**. Saves on blur or Enter when changed. A caption saved meanwhile (by someone else) shows unless something is being typed in the box, which it never replaces; the TTP form's times and number fields behave the same. Anyone else sees the caption (or the file name, or the start of the text) as text.
  - **Evidence type** select (can post): **Log**, **Screenshot**, **PCAP**, **EDR**, **Email**, **SIEM query**, **File**, **Note**. Saves at once. Anyone else sees the type as a badge.
  - A failed caption, type or **mgmt** change toasts.
  - **mgmt** checkbox (tooltip **Management may download this item with the reports that cite it**): marks it management-visible. Server 409 on tombstoned items: **Tombstoned evidence cannot be shown**.
  - **Download** (tooltip **Download**): downloads the original file. The server verifies the hash and audits the download.
    - Errors toast:
      - 410 **This evidence was tombstoned; only its hash and audit trail remain**
      - 500 **Stored evidence failed its integrity check; the event has been audited**
      - 410 **The evidence file is missing from storage; ask an administrator to restore it**
  - **Tombstone** (aria **Tombstone**, tooltip **Tombstone…**): opens **Tombstone this evidence?**.
- **States:**
  - The meta line shows `sha256 {12}…` (tooltip `SHA-256 {full hash}`), size, uploader and time.
  - Badges:
    - **tombstoned** (red);
    - **unreferenced** (amber) when no event, observable, or TTP report uses the item;
    - otherwise the parts that apply of `N events · N observables · N TTP reports` (tooltip **What relies on it**);
    - **management-visible**.
  - Tombstoned rows are dimmed and lose their thumbnail, Download, mgmt, and Tombstone; the caption shows as text and the type as a badge.
  - Loading spinner. A failed load shows **Could not load the evidence** with **Try again**.
  - Empty: **No evidence yet**; **Evidence: a file or text kept exactly as it arrived, so anyone can check later that it was never changed.** (Evidence is a glossary term); **Screenshots and files are evidence as soon as you add them. Add findings keeps what you paste as evidence too, and a pasted card can be promoted from its menu (O).** Then **Add findings** (primary; can edit), which opens **Add findings**, and **Attach a file** (team and can post), which opens the composer's file picker as **Upload** does.
  - E-numbers follow upload order on this board, and the same numbers appear across all tabs and forms.
- **Live updates:** Refetch on the messages that refetch the whole board (see the board page's Live updates).

<!-- src: investigator/board/side/EvidenceTab.tsx, investigator/board/side/EvidenceRow.tsx, shared/api.ts (download), backend boards/routes/evidence.py (patch_evidence, tombstone, download_evidence, list_evidence) -->

### TTP report drawer — `?ttp=<id>`

- **Who:**
  - Everyone on the board can open it.
  - Editing (the form, **Check**, **Submit**) needs:
    - the report to be draft or returned;
    - can edit;
    - the report to belong to this board.
  - **Withdraw…** needs team, and the report not under review and not withdrawn.
  - **Reopen for an update** needs lead and the report accepted or withdrawn.
  - Comments need can post.
- **Purpose:** Author a TTP report while the board stays visible. Check it against its template, submit it to the Intel cell, and follow it through review.
- **Layout:**
  - A right-hand drawer (720 px), a dialog named `TTP report {key}` that takes the focus when it opens. The URL gets `?ttp=`, and opening (or closing) pushes a browser history entry.
  - **Head:** key, status pill, compact completeness meter (bar and percent; a glossary term, Completeness: a button named `Required N/M · recommended N/M`), then, for an editable report, **Steps** | **Full form**, **Check** and **Submit to {Intel cell}**, then the More menu (**More**) and Close. The More menu and Close stay at the end of the key's line; on a narrow window, what comes before them wraps onto a second line. Until the report loads, the head says **TTP report**.
  - **Body:**
    - the returned banner, if returned;
    - a read-only reason callout, if any;
    - then either the editable report (step by step, or the full form and the gaps block), or a read-only report view;
    - the Intel assessment zone;
    - versions;
    - the discussion.
- **Interactions:**
  - **Steps** | **Full form** (a group named **Show the report**; the one showing is pressed): how an editable report shows (see "TTP report, step by step" below).
    - Until the person chooses, **Steps** when they hide the advanced tools (**Show advanced tools** off) and **Full form** when they show them.
    - The choice is remembered in this browser (`bluemeld.ttp.view`), for every report, and wins over the default.
    - A switch first waits for field saves in flight, as **Check** does.
    - A read-only report shows neither: it keeps the read-only view.
  - **Check** (tooltip **Store the gaps so they can be waived**): computes and stores the template gaps. Toast **Checked against the template**.
  - **Check** and **Submit** first wait for field saves still in flight, and for a save waiting behind one (a field that still has focus is saved first), so a click on **High** followed at once by **Submit** submits the new value. They run one at a time: while either is in flight, both buttons are disabled (and **Check to waive** does nothing).
  - **Submit to {Intel cell}:**
    - Success: toast **Submitted to the {Intel cell}**. The report becomes Under review.
    - If required items are missing (409): the gaps block shows **Not submitted: fill or waive the N required item(s) below.** and scrolls into view (step by step, the drawer first shows **Check and submit**). N is the current count of open items, and the line goes away once they are filled or waived.
    - Other errors toast. For example 409 **Only a draft or returned TTP report can be submitted**.
  - **More** menu:
    - **Replay on the map** (always offered): fetches the report replay. Toast **No timed events to replay yet** when there are no steps. Otherwise it opens a replay overlay inside the drawer: title `{key} {title}`, subtitle **Draft replay of this report's events**.
    - **Withdraw…**: opens **Withdraw {key}?**.
    - **Reopen for an update**: opens **Reopen {key}?**.
  - **Close** (×; tooltip **Close (Esc)**), or Escape anywhere inside the drawer: closes the drawer. If its replay is open, Escape closes the replay first. Escape in a field also closes the drawer; pending field saves flush.
  - **Returned banner** (a returned report with feedback): **Returned by {stage}**, `vN`, relative time, the feedback, the numbered questions, and **Fix what they asked, then submit again.**
  - **Reason callout** (read-only), the first that applies:
    - **This report belongs to #N Title; edit it there.** (**another board** when that board isn't named) with **Go there**, which hops to that board with the report open.
    - **Frozen while {Management} decides on it. Comment below; the {Intel cell} can return it to you.**
    - **Frozen while the {Intel cell} reviews it. Comment below; it unlocks if it is returned.**
    - **Accepted as vN. A lead can reopen it to send an update.** (**Accepted.** without a version)
    - **Withdrawn: {reason}.** (**Withdrawn.** without a reason)
    - **Read-only on this board.** (a draft or returned report, for someone who can't edit)
  - **Read-only view:**
    - title;
    - technique · actor badge · time range (**time unknown** without a first seen) · `{confidence} confidence` · TLP;
    - **Behavior** (or **Describe the behavior.**), plus **For {management}** (the label in lower case) with the draft for {Management}, or **Not written yet (the team drafts it; the {Intel cell} lead finalizes).**;
    - **Technique details**, when the template has fields (✓ / ⚠ / ○ per field, an amber **required** badge on a required field still missing, **—** for an empty one);
    - **Systems** by role (source, target, affected);
    - **Observables** table: the field each fills (or **Supporting**), and the value;
    - **Supporting events**, each as on the Events tab with `E#` and `{confidence} confidence`;
    - **Evidence**: `E#`, a thumbnail link for images, the caption (or the file name, or **Pasted excerpt**) and type badge, up to 600 characters of text, `sha256 {20}…`, size, uploader, time, **management-visible**, and a **Download** link for anything but an image;
    - **{Investigations}** (only when there are some).
    - A section with nothing shows **Nothing yet.**
    - System pills open the system panel.
  - **Gaps block** (editable reports only). Titled **Before you submit**, with a badge **N item(s) to fill or waive** or **ready**, then **Each gap is something the technique's template asks for: fill it, or waive it with a reason.** (gap and waive are glossary terms: Gap, Waiver).
    - The rows are the gaps the template computes now, each with its stored copy, then any stored gap the template no longer computes (but not a version check's); open ones first.
    - Each gap row has an icon (⚠ blocking, ! advisory, ✓ waived) and its text.
    - Clicking the text scrolls to the matching field and puts the cursor in it: the core items (technique, tactic, threat actor, first seen, behavior, confidence) and the template fields alike.
    - **Waive** (stored, waivable gaps) opens a reason box, placeholder **Why this does not apply (the {Intel cell} sees it)**, and a **Waive** button. Enter also submits. Server 422: **A waiver needs a reason**.
    - **Check to waive** (tooltip **Check stores the gaps so they can be waived**) on blocking gaps that are not stored yet runs Check.
    - **Pick the ATT&CK technique or sub-technique.** is never waivable: it has neither **Waive** nor **Check to waive**, and the server refuses a waiver with 422 **Pick the technique: a TTP report cannot be submitted without one**. Every other core and template gap keeps its waiver rules.
    - A stored gap closes as soon as an edit fills it (the server re-checks the stored team gaps on every change to the report), so a filled item never stays listed as blocking.
    - Waived rows show **Waived: {reason}** and, on a stored gap, **Undo**, which withdraws the waiver at once.
    - A waiver or an undo runs one at a time, and closes the reason box once the board has reloaded. A failure toasts.
    - Empty: **Every template item is covered.**
  - **{Intel cell} assessment** zone (read-only for the team):
    - the assessment text, or:
      - **No written assessment yet.** (after submission)
      - **The {Intel cell} writes its assessment, final attribution, and marking here when it reviews the report.**
    - **Final attribution** (actor badge, and the attribution confidence in words) and the rationale, when Intel set the attribution;
    - **Marking** (TLP), once there is one.
  - **Versions sent to {Management}** (collapsed; a click toggles it, `aria-expanded`):
    - Rows: `vN`, state badge (**pending**, **accepted**, **returned**, **recalled**, **superseded**), TLP, age, and **PDF** (download the version's PDF export; a failure toasts).
    - Then the change note, **Returned: …**, and **Recalled: …**.
    - Empty: **None yet. The {Intel cell} creates a version when it forwards the report.** While they load, a spinner; if they fail, **Could not load the versions** with **Try again**.
  - **Discussion** (count). This board's cards anchored to the report.
    - Clicking one selects it in the stream (tooltip **Show on the board**).
    - Empty: **Notes here stay with the report; the {Intel cell} and {Management} comment here too.**
    - Loading the board's cards: **Loading the discussion…**, and no count. If they fail: **Could not load the discussion** with the reason and **Try again**, never the empty text.
    - Comment box (can post), placeholder **Comment on {key}… (Ctrl+Enter to post)**, and **Comment** (disabled until text). It posts a note card anchored to the report, with no toast, and empties the box unless more was typed meanwhile. The server takes a comment only on the report's own board: on a report from another board it answers 422 **That TTP report is not on this board**.
- **States:**
  - Loading spinner.
  - Error: 404 **TTP report not found**, **It may have been withdrawn or moved with a merge.** Any other failure: **Could not load this TTP report** with **Try again**.
  - Escape from the page (outside the drawer) closes the drawer when no Peek is open.
- **Live updates:**
  - The report, gaps, and discussion refetch on the messages that refetch the whole board, and on `card` messages (a comment is a card). Every `ttp` query is invalidated.
  - Versions load when the section is first opened, and refetch on messages after that.

<!-- src: investigator/board/ttp/TTPDrawer.tsx, investigator/board/ttp/TTPDrawerHead.tsx, investigator/board/ttp/SubmitButtons.tsx, investigator/board/ttp/TTPDrawerBody.tsx, investigator/board/ttp/useDrawerActions.ts, investigator/board/ttp/useReportLayout.ts, investigator/board/ttp/GapsBlock.tsx, investigator/board/ttp/gapRows.ts, investigator/board/ttp/IntelZone.tsx, investigator/board/ttp/VersionsBlock.tsx, investigator/board/ttp/TTPComments.tsx, investigator/board/ttp/status.ts, shared/ttp/TTPView.tsx, shared/ttp/sectionViews.tsx, shared/ttp/FieldsSection.tsx, shared/ttp/EvidenceSection.tsx, shared/ttp/TtpStatusPill.tsx, shared/ttp/CompletenessMeter.tsx, backend ttp/routes/lifecycle.py, reports/pipeline/submission.py (submit, waive_gap), reports/pipeline/lifecycle.py (withdraw, reopen), reports/gate.py, ttp/assemble.py, boards/cards.py (require_on_board) -->

### TTP report form (editable drawer body)

- **Who:** Team, on an editable report that belongs to this board, while the board is open.
- **Purpose:** Fill in the report against its technique's template.
- **Layout:** Sections (the titles **Technique**, **Events and evidence** and **Supporting observables** are glossary terms: Technique, Evidence, Observable):
  1. **Technique**
  2. Title / **Behavior** / **Draft for {Management}**
  3. **First seen (UTC)**, **Last seen (UTC)**, **Confidence**, **Time precision**
  4. **Attribution (the team's view)**
  5. **Technique details** (template fields)
  6. **Events and evidence**
  7. **Supporting observables**
- **Interactions:**
  - **Technique:**
    - With no technique, a search box opens at once: **Search technique ID or name (T1059, phishing, scheduled task…)**. With nothing typed it says **Type to search ATT&CK.** (there are no hints here); otherwise it behaves as in **Report as TTP**.
    - Picking a result sets the technique (a second pick while the first saves sends nothing). This changes the template and may clear the tactic: the report keeps the new technique's only tactic, or the current one if the technique has it. **Keep {id}** cancels a change.
    - With a technique, its label is shown, with **Change**, which opens the search.
    - When the technique has several tactics, a select (aria **Tactic**) **Pick the tactic…** appears, highlighted while empty. With one tactic, its name is shown.
    - The technique gloss is shown below.
  - **Title** (single line, placeholder **Short name for this occurrence**; Enter saves), **Behavior** (hint **What happened, on which systems, and how the evidence shows it.**, placeholder **Scheduled task UpdateCheck created on WKS-HR-02, running upd.exe as h.ali…**), **Draft for {Management}** (hint **Plain language, no indicator values. The {Intel cell} lead finalizes it.**).
    - They autosave 700 ms after typing stops, and on blur. A failed save toasts, keeps the typed text and shows **Not saved**, as on the Summary tab.
    - **Draft it with the coach**, beside the **Draft for {Management}** label (when the coach is enabled and not paused). Toast **The coach is drafting it; the draft appears as a card**; a failure toasts.
  - **First seen (UTC)** / **Last seen (UTC)**: date-time inputs with seconds, read and written in UTC. They save on blur when changed. Clearing one saves null.
  - **Confidence:** **Low** / **Medium** / **High**. Clicking the active value does not clear it.
  - **Time precision:** second, minute, hour, day, unknown.
  - **Threat actor** select: the catalog's actors the reader may list (proposed ones marked **(proposed)**), the report's own actor if it is not among them, then **Propose a new actor…**. A report always has an actor: a new one starts with **Unknown actor**. It shows once the actors load (**Loading the threat actors…**); if they fail, **Could not load the threat actors** with the reason and **Try again** in its place.
    - Proposing opens a name box (placeholder **Name or cluster label**), a kind select (**Activity cluster** / **Named actor**), **Propose** (disabled until there is a name; Enter also proposes), and **Cancel**.
    - If the name already exists, that actor is used, and the toast says **Using existing actor {name}**.
    - Otherwise toast **Proposed {name}; the {Intel cell} curates it**.
  - **Attribution confidence:** **Unattributed** / **Suspected** / **Likely** / **Confirmed**.
  - **Attribution rationale:** autosave text, placeholder **Why this actor (optional): overlaps, infrastructure, tooling**.
  - **Technique details:** one block per template field. The header has a marker (✓ satisfied, ⚠ required and missing, ○ otherwise), the label, then:
    - **required** (amber while missing), or **recommended**, or *not needed: another option is filled*;
    - **IOC** (tooltip **Values here are usually IOCs**);
    - the help text;
    - **One of: A · B** for one-of groups.
    - Field kinds:
      - **Observable fields:**
        - Filed values are chips. Click a chip (tooltip **Click to change the type**) to change its type, limited to the field's types. **×** removes it (aria `Remove from {field}`).
        - **On this board:** candidate chips `+ value` (tooltip `File under {field}`) file a board observable.
        - A search box (placeholder `Add by value (ip, domain)`, the field's types; `Add by value` when it takes any) offers the board's observables, or **Add {value}** to add a typed value. Adding a typed value also tags it on the board.
        - A single-value field offers no candidates and no search box once it holds a value: remove it to file another. (The server, given another value for it, replaces the old one.)
        - Server 422: `{field} takes {types}, not {type}`.
      - **System fields:**
        - System pills (click opens the system panel), each with **×** (aria `Remove {label}`).
        - A system picker (placeholder `Add a {field in lower case}`) that hides systems already in this role. You can pick a system, or type a host, IP, domain, URL, or MAC to find or create the system. A single-system field hides the picker once it holds one, and offers no subnets.
      - **Text:** autosave line; emptying it clears the value.
      - **Choice:** select with **—** and the options. Server 422 `{field} is one of …`.
      - **Number:** number input, saves on blur when changed, shows a unit. Server 422 `{field} must be a number`.
      - **Event / evidence fields:** `N of M events` (or `N of M evidence items (types)`), then **Add them under Events and evidence below.**
  - **Events and evidence** (with the support field marker):
    - Cited events (as on the Events tab, compact), with **from another board** when cited from Peek, and **×** (aria **Remove the event**).
    - **+ Cite an event from this board…** select (aria **Add an event**; shown while some event is not yet cited; each option `{UTC time} · {description}`). Citing an event also brings its evidence and its source and target systems, and widens the time range.
    - Cited evidence: type badge, then caption, file name or start of the text, with **×** (aria **Remove the evidence**).
    - **+ Cite evidence…** select (aria **Add evidence**; items not tombstoned and not yet cited, each `{type} · {caption}`).
    - A cite or a removal runs one at a time, until the report has reloaded.
    - If the board's events or evidence fail to load, **Could not load the board's events** / **Could not load the board's evidence** with the reason and **Try again** shows where its select would be; the cited items still show.
    - Hint: **Events from adjacent boards can be added from Peek (N).** (adjacent boards and Peek are glossary terms)
  - **Supporting observables** (count): chips with type change and **×** (aria **Remove**), and a search box **Add a supporting observable**.
    - Changing a chip's subtype (here or in a field) changes the observable everywhere in the workspace. Toast **Changed to {label}**.
    - Changing its type files the value as a new observable instead, with the same toast. The old observable stays on the board.
  - Every change saves at once and refreshes the report; a failure toasts.
- **States:**
  - Server rule on every change: 409 **The report is under review or accepted; the team edits it when it is returned or reopened**, 409 **The board is closed** once the board is closed or merged, or 403 **You can't edit these fields at this stage: …**.
  - The completeness meter and gaps update after each change.
- **Live updates:** As for the drawer.

<!-- src: investigator/board/ttp/TTPForm.tsx, investigator/board/ttp/TechniqueSection.tsx, investigator/board/ttp/NarrativeSection.tsx, investigator/board/ttp/TimingSection.tsx, investigator/board/ttp/AttributionSection.tsx, investigator/board/ttp/FieldBlock.tsx, investigator/board/ttp/FieldMarker.tsx, investigator/board/ttp/SupportBlock.tsx, investigator/board/ttp/formCalls.ts, investigator/board/ttp/ttpObservables.ts, investigator/board/forms/TechniqueSearch.tsx, investigator/board/forms/SystemPicker.tsx, investigator/board/forms/ObservablePicker.tsx, shared/observables/TypedChip.tsx, backend ttp/service.py (update), ttp/links.py (add_observable, set_systems, add_event, add_evidence), ttp/editing.py (require_team_edit), ttp/actors.py -->

### TTP report, step by step (editable drawer body)

- **Who:** As for the form. It shows in place of the full form when the drawer's view is **Steps**.
- **Purpose:** Walk a junior hunter through the report one part at a time. The fields, their saves and their rules are the form's (above); only the layout differs. No backend change.
- **Layout:**
  - **The stepper** (a navigation named **Report steps**), on one line: one button per step on a track, numbered, with an amber count of the step's open gaps. Its name says it: `3. Where, 2 items to fill or waive`. The current step is marked (`aria-current="step"`) and shows its name; another step shows its name while hovered or focused. Where the line is too narrow it scrolls sideways, keeping the current step in view.
  - **The step's title** and a one-line hint. In the hints, technique, systems, observables, events, evidence, waive and the {Intel cell} are glossary terms (Part 7).
  - **The step's fields.**
  - **Back** (not on the first step) and **Next: {next step}**; on the last step, **Check** and **Submit to {Intel cell}** in place of Next.
- **The steps:**
  1. **Technique** (hint **Which ATT&CK technique this is. Its template sets what the report needs.**): the **Technique** section with its gloss, then **What a report on {technique} needs**: the template as a checklist (**Required**, with **At least one of:** groups, then **Recommended**), as on the technique page. No checklist before a technique is picked.
  2. **What happened** (**What happened, in your own words, and when.**): **Title**, **Behavior**, **First seen (UTC)**, **Last seen (UTC)**, **Time precision**.
  3. **Where** (**The systems involved: where it came from, where it landed, and what else it touched.**): the template's system fields (source, target, affected), with the system picker and its subnet picks. With none: **This technique's template asks for no systems.**
  4. **Proof** (**What shows it happened: observables, and the board's events and evidence.**): the template's observable, evidence and event fields, then **Events and evidence**, then **Supporting observables**.
  5. **Details** (**The facts this technique's template asks for.**): the template's text, choice and number fields. Skipped (in the stepper, and by Back and Next) when the template has none. If a new technique leaves the step without fields while it shows, the next step shows.
  6. **Who and how sure** (**Who you think did it, and how sure you are of the report.**): **Attribution (the team's view)**, then **Confidence**.
  7. **Check and submit** (**Write the summary for {Management}, fill or waive what is left, then submit to the {Intel cell}.**): **Draft for {Management}**, then **Before you submit** (the gaps block), then **Check** and **Submit to {Intel cell}** (the head's actions).
- **Interactions:**
  - **The step a gap counts in:**
    - a core item by its field: technique and tactic in Technique; behavior and first seen in What happened; threat actor and confidence in Who and how sure;
    - a template gap by its field's kind (a one-of group's gap by its first field);
    - any other gap (on no field, or on a field the template no longer has) in Check and submit.
    - A step counts the gaps that block the submit and are not waived, as **Before you submit** does. Recommended items are not counted.
  - **Where it opens:** the first step with an open gap, else **Technique**. The drawer keeps the step through refetches and live updates, even ones that close or open gaps elsewhere. Another report starts again.
  - **Moving:** a click on a step, **Back** or **Next** first waits for field saves in flight (a field that still has the focus saves first, as before **Check**), then shows the step. So a value saved in one step shows when the person comes back to it. **Back** and **Next** put the focus on the new step's title.
  - **Keyboard:** Tab reaches each step button, **Back**, **Next**, **Check** and **Submit**. In the stepper, ← and → move the focus between the step buttons, and Home and End to the first and the last; Enter (or a click) then shows the step. With Alt, Ctrl or Cmd held they do nothing there (Alt+← stays the board's hop back).
  - The step numbers count the steps the report has, so without **Details** the last two are 5 and 6.
  - **A gap's link** in **Before you submit** shows its step, then scrolls to its field and puts the cursor in it (the full form's `ttp-core-*` / `ttp-field-*` targets). A gap with no field stays on Check and submit.
  - **A refused submit** (from the head or the last step) shows **Check and submit**, with **Not submitted: …** and the gaps scrolled into view.
- **States:** As for the form.
- **Live updates:** As for the drawer; the gap counts follow the report.

<!-- src: investigator/board/ttp/TTPSteps.tsx, investigator/board/ttp/StepNav.tsx, investigator/board/ttp/steps.ts, investigator/board/ttp/useReportLayout.ts, investigator/board/ttp/TTPForm.tsx (step), investigator/board/ttp/GapsBlock.tsx (onGap), investigator/board/ttp/gapRows.ts (focusField), investigator/board/ttp/SubmitButtons.tsx, investigator/TemplateSummary.tsx, shared/useAdvancedTools.ts -->

### Peek drawer

- **Who:** Team or Intel open it (from **Adjacent {investigations}**). **Link** needs team or Intel, and the boards not already linked. **Consolidate…** needs can merge. **Add to TTP draft {key}** needs a draft or returned report open in the TTP drawer, and can edit.
- **Purpose:** See only the overlap with another board without leaving this one, and pull its events into an open draft.
- **Layout:**
  - A right-hand drawer (460 px), a dialog named **Peek at an adjacent board** that takes the focus when it opens. It stacks left of the TTP drawer when both are open.
  - Head: an eye icon, `#N Title` (**Peek** until it loads), **Hop** (once loaded), and Close (aria **Close**).
  - Sections:
    - **Shared**
    - **Their events on the shared systems** (count): the other board's events on a shared system or naming a shared observable, in time order, at most 50.
    - **Their cards mentioning the shared values** (count): its live cards that mention a shared observable or an identifier of a shared system, oldest first, at most 30.
    - **Their TTP reports** (count): its reports, not withdrawn, on a shared system (none when only observables are shared).
- **Interactions:**
  - **Hop:** closes Peek and goes to that board, pushing a breadcrumb.
  - **Close** (×), or Escape inside the drawer, closes it. Escape on the page also closes Peek first.
  - **Shared:**
    - System pills open the system panel. Observable pills are display only.
    - **Link** creates a related link; it stays busy until the board has reloaded. Toast **Linked as related**.
    - **linked: {relation}** badge when the boards are already linked.
    - **Consolidate…** opens **Consolidate two boards**.
  - **Their events:** event summaries, with system pills that open the system panel.
    - With a draft open: **in {key}** (green) when already cited, else **Add to TTP draft {key}** (toast **Added to {key}**; busy until the board has reloaded).
    - Without a draft: hint **Open one of your draft TTP reports to cite these events in it.** (only when there are events). Not shown when the open report failed to load (its drawer says why).
  - **Their cards:** `kind · age · evidence` and up to 600 characters of text. Display only.
  - **Their TTP reports:** rows with key, technique and tactic, status, and actor. Click (tooltip **Hop to that board with the report open**) closes Peek and hops with `?ttp=`.
- **States:**
  - Loading spinner.
  - **Not available**, **That board may have been merged or closed.** when the board is gone (404). Any other failure: **Could not load that board** with **Try again**.
  - Sections with nothing show **None.**
- **Live updates:** Its query key sits under the board's, so it refetches with the board header: on this board's live messages (`card` ones included) and on the workspace messages that refetch the whole board.

<!-- src: investigator/board/adjacency/PeekDrawer.tsx, investigator/board/adjacency/PeekOverlap.tsx, investigator/board/adjacency/SharedValues.tsx, backend boards/routes/links.py (peek), boards/peek.py (peek) -->

### Question card (shared component; not on the board)

- **Who:** Not mounted on the board. It is used by the link chart's Questions tab (`investigator/space/linkchart/questions/QuestionList.tsx`) and Intel's Questions page.
- **Purpose:** One question about a board, observable, or campaign, with its answer.
- **Layout:**
  - A status badge (**open** amber, **answered** green, **can't answer** plain), the anchor label, the age, and the question text.
  - **For the requirement {n. requirement}**, when the host files it under one (Intel's Questions page does).
  - A meta line: `{cell} {name} asked · for {person | everyone in {team} | everyone in the {Intel cell}}`, plus ` · from the {key} review` when present.
  - The answer block, when answered or can't answer: the answer, the attached evidence as badges (paperclip and caption), and `{name} ({cell}) · {age}`.
- **Interactions:**
  - **Anchor:** a button (tooltip **Show it on the chart**) when the host passes a handler, otherwise static text. Intel's Questions page passes one for a board anchor, which opens the board reader; the tooltip is the same.
  - **Answer** opens a box (placeholder **What did you find?**). Optional evidence checkboxes sit under **Attach evidence from the board** (when the host offers evidence; the host may also show that it is loading or failed). Then:
    - **Mark answered** (toast **Answered**; empty text toasts **Write the answer first**);
    - **Can't answer** (toast **Marked as can't answer**; empty text toasts **Say why it can't be answered**);
    - **Cancel**.
  - **Remove** (when the host allows it): deletes the question. Toast **Question removed**.
  - **Reopen** (answered and can't-answer questions).
  - A host showing a past view (the mind map "as of" a date) shows no **Answer**, **Remove** or **Reopen**.
  - The card's actions run one at a time. The one in flight spins, and every action button is disabled until the host has reloaded the question (the mind map waits for its reload), so a second click sends nothing. A failure toasts.
- **States:** Open, answered, or can't answer.
- **Live updates:** The host refreshes it.

<!-- src: shared/questions/QuestionCard.tsx, shared/questions/QuestionAnswer.tsx, shared/questions/AnswerForm.tsx, shared/questions/useQuestionActions.ts, shared/questions/questionText.ts, intel/Questions.tsx -->

### Dialogs and drawers

Every dialog closes on Escape, on a click on the backdrop, or on its × button. Board shortcuts are off while a dialog is open.

- **New event / Edit event.**
  - Opened from: **Event** (E; the Events tab and the quick bar), **Add an event** (the Events tab's empty state and the what's-next strip), **Make event at this time** (tag menu), **Edit first** (suggestions), and **Edit** (Events tab). A new event starts as **Other**, **Medium** confidence, to the second.
  - Fields:
    - **When (UTC)**: a date-time input with seconds, plus a **Precision** select (second, minute, hour, day). **Time unknown** disables both; an existing event without a time opens with it ticked.
    - **What happened**: Delivery, Connection, Execution, Authentication, Persistence, Lateral movement, Discovery, Exfiltration, Other. Containment is not offered.
    - **Source**: system picker, placeholder **Where it came from (optional)**.
    - **Target (or the system where it happened)**: system picker, placeholder **System, hostname, or IP**.
    - A typed source or target is offered as an IP, host name, domain, or URL only. A MAC address is not an event endpoint: pick the system it identifies instead (a typed MAC gets no **Use** row, and the server refuses one with 422).
    - **Principal (optional)** (hint **The account or process that acted.**): a **User** / **Process** select and a picker with placeholder `CORP\j.moreno` / `powershell.exe`. Once set, it becomes a chip that can switch between user and process, with a clear × (aria **Clear the principal**).
    - **Confidence**: Low / Medium / High.
    - **Observables in this event** (hint **Click an observable to change its type.**): chips with type change and × (aria **Remove**), plus a picker (placeholder **Search the board's observables or type a value**).
    - **Analyst description**: placeholder **What the evidence shows, in your words**.
    - **Management description** (hint **Plain language for the replay and Management. No indicator values.**). **Draft it with the coach**, beside the label, appears only when editing an existing event and the coach is on. It queues a rewrite (toast **The coach is drafting it; the draft appears as a card**) and then closes the dialog. If the request fails, an error toast says why and the dialog stays open with its edits. A second click while the request is in flight sends nothing.
    - **Evidence**: `E#` checkboxes for items that are not tombstoned. If the evidence fails to load, **Could not load the evidence** with **Try again** in their place.
  - Footer: **Source and target are systems: pick one, or type a hostname or IP and the system is found or created.** **Cancel**, and **Add event** or **Save** (Ctrl+Enter).
  - Typed endpoints and principals create or confirm observables on the board.
  - An event made from a card cites the card's evidence, first promoting the card to evidence when it is a note, excerpt or query with text that is not evidence yet. A check holds no events: 422 **A check records a search that found nothing, so no events are made from it**.
  - Server errors toast:
    - **"…" is not a time BlueMeld can read; write it in ISO 8601, such as 2026-09-20T10:00:00Z**, **The precision must be one of …**, **The event kind must be one of …**
    - **Source and target must be a system, or an ip, host, domain, or url**
    - **That system is not in this workspace**, **Evidence … is not on this board**, **That card is not on this board**
    - 409 frozen: **A TTP report under review cites this event; it is frozen until the report comes back**
    - 409 **The board is closed**
  - Success closes the dialog with no toast.
- **Add findings.** Opened from **Add findings** in the quick bar and the composer's footer (F), and from the what's-next strip and the empty states. Two steps; nothing is saved before **Save to board**.
  - **First step**:
    - **Where did you find this?** (**Where did you look?** with I found nothing): Splunk, CrowdStrike Falcon, Kibana / Elastic, Host analysis, Email, Other. Other asks **Name the source**.
    - **The search or command you ran (optional)**, hint **Saved as a query card; the findings reply to it.** (with I found nothing, **Kept with the check.**)
    - Once there is a search (and always with I found nothing): **Time span searched, in UTC (optional)**, two date-time inputs (named **Searched from, in UTC (optional)** and **Searched to, in UTC (optional)**; hint **Leave an end empty when the search had none.**). A span that ends before it starts says **The time span ends before it starts.** and holds the step's button. With a search and findings: **Link to the search (optional)**, hint **An http or https address, such as the search's page.** Both go on the query card (4.24).
    - **I found nothing** (a checkbox): what was found gives way to **What did you look for?** (hint **It is logged as a check, not evidence, so nobody runs the search again.**, check a glossary term) and **Data source (optional)** (hint **Proxy logs, EDR telemetry, mail gateway, …**), and the footer's button becomes **Log the check**.
    - **What you found**, a paste area six lines tall (resizable), hint **Paste the results, the detection, the log lines or the email, as they are. It is kept as evidence.** (evidence is a glossary term, Part 7). Ctrl+Enter reviews.
    - **Caption (optional)**, hint **Left empty, BlueMeld writes one from what it reads.**
    - Footer: **Cancel**, **Review** (disabled until there is text and a source). Review reads the text (`POST /investigations/{id}/findings/preview`, 4.23). A failure shows **Could not read the findings: {reason}** in the dialog and keeps everything typed.
  - **Review**:
    - **Evidence (always saved)** (Evidence is a glossary term): the evidence type, the source and the caption (the one typed, else BlueMeld's). With a search: **The search is saved too, as a query card the evidence replies to.**
    - **Values to tag as observables ({ticked} of {n})** (observables is a glossary term), then, when there are values, **Untick a value to leave it untagged; switch on IOC for one that points to the attacker.** (IOC is a glossary term): one row per value: a checkbox with its type and value (ticked unless the value is common); badges **on the board**, **known system**, **common**, **usually an IOC**; and an **IOC** switch (aria **Flag {value} as an IOC**), off at first and disabled while the value is unticked. Empty: **No values found in the text.**
    - **Events ({ticked} of {n})** (Events is a glossary term): one row per suggested event (kind, UTC time, source → target, and the line under it), each ticked. Empty: **No timestamped lines, so no events.** Under them: **Each event is made from the evidence card, and its source and target are tagged with it.** An unticked value is left out of every event's principal and observables; an event keeps its source and target, which it needs.
    - Footer: **Back** (to the first step with everything kept; reviewing again reads the text afresh and ticks again; disabled while saving), **Save to board**.
  - **Save to board** sends `POST /investigations/{id}/findings` (4.23), with the span and the link when there is a search. Success toasts **Findings saved as evidence: {n} values tagged, {m} events**, refreshes the board and closes. A failure saves nothing and shows **Nothing was saved: {reason}** in the dialog (an event's reason starts **Event {n}:**), keeping everything typed and ticked.
  - **Log the check** (I found nothing; disabled until there is what was looked for and a source) sends `POST /investigations/{id}/checks` (4.24) with the outcome nothing found, the source as its platform, the search and the span. Success toasts **Logged as a check: nothing found**, refreshes the board and closes; a failure shows **Nothing was logged: {reason}** in the dialog and keeps everything typed.
- **Log a check.** Opened from **Log a check** in the composer's footer and the Summary tab's Checks. The hint: **A search that found nothing, or one you couldn't run, is worth keeping: the team, the coach and {Management} see it, so nobody runs it again.**
  - Fields: **What did you check?** (hint **What you looked for, and where: a value, a behaviour, some hosts.**); **Where did you look?** (Add findings' sources: Splunk, CrowdStrike Falcon, Kibana / Elastic, Host analysis, Email, Other; Other asks **Name the source**); **Data source (optional)**; **The search or command you ran (optional)**; **Time span searched, in UTC (optional)**, as in Add findings; **What came of it**: **Nothing found** / **Couldn't check**. Couldn't check asks **Why couldn't you check?** (**No data**, **No telemetry**, **No access**, **Other**) and **What stopped you?**, which is optional (**What stopped you? (optional)**) for every reason but Other. The reason and its words are shown, and sent, only for a check that couldn't be run.
  - Footer: **Cancel**, **Log check** (disabled until there is what was checked, where (a name for Other), the words for the reason Other, and a span that doesn't run backwards). It sends `POST /investigations/{id}/checks` (4.24), with a reason only for a check that couldn't be run. Success toasts **Check logged on the board**, refreshes the board and closes; a failure shows **Nothing was logged: {reason}** in the dialog and keeps everything typed.
- **Search details.** Opened from **Search details…** in the menu of your own query card. **When the query searched, and where to open it again.** The span (as in Add findings) and **Link to the search (optional)**, filled with the card's. **Cancel**, **Save** (disabled while the span runs backwards) sends `PATCH /cards/{id} {search}` (4.24); emptied fields clear. Success toasts **Search details saved**, refreshes the board and closes; a failure shows **Not saved: {reason}** in the dialog.
- **Make events from this card** (wide). Opened from **Make events** (on a card, or the Events tab's empty state), M, the Events tab's **Suggest events**, or the chooser. It reads the card afresh each time it opens (a spinner until that answer is in), so a line added a moment ago shows as added. If the read fails: **Could not read this card's timestamps** with **Try again**.
  - It lists one suggestion per timestamped line. Each shows the kind, UTC time, source → target, `as {principal}`, and the line text.
  - **Edit first** opens New event pre-filled, in place of this dialog.
  - **Add event** adds it as it is (busy until done; a failure toasts); the row turns **✓ added**.
  - Rows already made from this card show **✓ added** too.
  - Header text: **One event per timestamped line. The card becomes evidence for each event you add.**
  - Empty: **No timestamps found in this card**, **Use the event form instead (E).**
- **Suggest events from which card?** (chooser). Lists the board's excerpt, note, query, and file cards that have a timestamp in their text or readable evidence text, newest first (never a check). Each row is the card's first line (or its file name) with `{kind} · {author}`. Picking one closes the chooser and opens Make events. The Events tab's **Suggest events** opens Make events on the selected card when it is one of these, and the chooser otherwise.
  - Empty: **No card has timestamps yet. Paste log lines into the composer first.**
- **Change the hypothesis.** Shows **Current:** {text} (when there is one) and a box with placeholder **What do you now think is happening, and why?** (Ctrl+Enter saves).
  - Note under the box: **The history is kept; the Summary tab shows how the read evolved.**
  - **Cancel** / **Record hypothesis** (disabled until there is text).
  - Saving adds a hypothesis card to the stream and closes the dialog, with no toast; a failure toasts.
  - Ctrl+Enter checks what **Record hypothesis** checks: with an empty box it sends nothing. (The server would answer 422 **Write the hypothesis**.)
- **@coach.** A box with placeholder **What are you stuck on? (Leave empty for the next evidence questions.)** (Ctrl+Enter sends).
  - Footer: **Mode: {mode}. The coach asks before it tells and stays inside this board.** **Cancel** / **Ask**.
  - Under the box, who will answer: **A model will answer. Model answers left: …** (as the coach line says it), **The question bank will answer.** (no model may answer, or the person chose the question bank), **The model allowance for this hour is used, so the question bank will answer.** (**…for today…** for the day's; the person chose a model, but has used the hour's or the day's allowance: a limit of 0 is no limit, and the hour's is checked first, as the coach card's note says it), or, with **Ask** disabled (and Ctrl+Enter sending nothing), **The coach is still answering your last question; you can ask again once it has answered.**
  - Toast **The coach will answer on the board**.
  - Errors: 409 **The coach is paused by the {Intel cell}**, 409 **The board is closed; the coach answers only on an open board** (the dialog can't open there, but the server also refuses), 429 **The coach is rate limited on this board; try again in a few minutes**, 409 **The coach is still answering your last question; ask again once it has answered**. The limit is 12 coach runs asked for per board in 10 minutes.
- **Ask {Gold}.**
  - **Platform** select, default CrowdStrike, with the same list as the query platforms.
  - **Question** (hint **Tool specialists answer in this thread.**).
  - **Cancel** / **Send** (disabled until there is a question).
  - It posts the question as a note card. The card replies to the selected card when there is one.
  - Toast **Question sent to {Gold}**. Server 422 **Write the question**.
- **Request action.**
  - Opened from **Request action** (Summary tab), A, and a remediation's **Request action**, which pre-fills the target system and the justification.
  - **Action**: **Choose from the catalog…**, then `label (platform)` for enabled types. If the catalog fails to load, **Could not load the action catalog** with **Try again** shows in the select's place.
  - **Urgency**: **Routine** / **Urgent**.
  - **Target**: **A system** / **An observable**. Once an action is chosen, the hint reads `This action targets a {kind}.` A system picker (placeholder **System, hostname, or IP**), or a select **Choose one of the board's observables…** with `{value} ({type})` options (if they fail to load, **Could not load the board's observables** with **Try again** in its place).
  - **Scope**: placeholder **e.g. perimeter firewall, all egress; 24 hours**.
  - **Justification**: placeholder **What the evidence shows and what the action will stop**.
  - **Evidence**: `E#` checkboxes for items that are not tombstoned. If the evidence fails to load, **Could not load the evidence** with **Try again** in their place.
  - Footer: `{Intel cell} endorses, {Management} approves, {Gold} executes. The board stays open throughout.` Once an action is chosen, its executor group stands where {Gold} is, as stored (for example `gold`). **Cancel**, and **Raise request** or **Raise urgent request** (red). Disabled until there is an action and a target. A failure toasts.
  - Toasts **Urgent request raised; the reviewers are paged** / **Action request raised**.
  - Server errors:
    - 409 **Action requests are raised from an open investigation** (draft, closed, merged)
    - **Pick an action from the catalog**, **A target is required**, **Evidence … is not on this board**, **That remediation is not on this board**
- **Resubmit action request.** The Intel note callout, **Justification** (filled with the request's), and evidence checkboxes for items that are not tombstoned, named by caption or file name, the request's own ticked (if the evidence fails to load, **Could not load the evidence** with **Try again**; the request's evidence is kept). **Cancel** / **Resubmit**. Success refreshes the board and closes, with no toast; a failure toasts.
  - Server 409 **Only a returned request can be resubmitted**.
- **Link another investigation.**
  - **Related** / **Same campaign** switch.
  - A search box (placeholder **Search by title or #**; it matches a title, or a number with or without `#`) and a list of up to 50 of the workspace's boards, excluding this one and merged boards. Each shows `#N`, title, and status; a click picks it (highlighted). While the boards load, **Loading…**; if they fail, **Could not load the {investigations}** (the label in lower case) with the reason and **Try again** in place of the list.
  - **Why (optional)** box.
  - Footer: **To fold one board into another, use Consolidate.** **Cancel** / **Link** (disabled until a board is chosen). Success refreshes the board and closes, with no toast; a failure toasts.
  - Server: **A board cannot be linked to itself**, **The relation must be one of related, same_campaign, duplicate_of**. Linking twice with the same relation returns the existing link.
- **Adjacent {investigations} (N)** (wide; the label in lower case, and the count once the list has loaded). Opened with N, the header's **Adjacent (N)**, the quick bar or the More menu (team or Intel).
  - Intro: **Boards in this workspace that share a system or a meaningful observable with this one, closest first. Common values (marked by a lead) do not count.**
  - At most 50 boards. While they load, a spinner; if they fail, **Could not load the adjacent boards** with **Try again**.
  - Rows show `#N`, title, status, **linked: …**, and the score badge (tooltip **Overlap score**: 3 per shared system, 2 per shared IOC, 1 per other observable).
  - Then shared system pills (they close the dialog and open the system panel), observable pills, and buttons:
    - **Hop** (tooltip **Go there; Alt+← comes back**);
    - **Peek**;
    - **Link** (team or Intel; disabled when already linked);
    - **Consolidate…** (can merge).
  - Each button closes the dialog first.
  - Empty: **Nothing adjacent**, **No other open board shares a system or an observable with this one.**
- **Consolidate two boards.**
  - Switch: **#N into this board** (default) / **This board into #N**. An amber callout explains what moves:
    - **#N Title closes as merged; its cards, evidence, events, observables, members, action requests, and TTP reports move here.**
    - or **This board closes as merged; everything on it, TTP reports included, moves to #N Title.**
    - Plus: **Draft TTP reports that look like duplicates are flagged afterwards.**
  - A note box: **Why these are one investigation (optional, recorded on both boards)**.
  - **Cancel** / **Consolidate** (red).
  - Success: toast `Consolidated[; N TTP reports moved]`, then a result dialog **Consolidated**: **The cards, evidence, events, observables, and members now live on the surviving board.** then `N TTP reports moved with them.` or **No TTP reports had to move.**, and, when there are any, **These drafts look like duplicates (same technique, overlapping systems). Withdraw one of each pair:** with their keys. Then **Open the surviving board** (when this board was merged away) or **Done**.
  - Server errors (toasted; the dialog stays open):
    - **Boards must be different and in the same workspace**
    - 409 **This board is already merged**
    - **The board to keep was merged into this one, so this one cannot go into it**
    - 409 **Someone else merged one of these boards at the same moment; reload them and try again**
    - 403 **Only a lead or Intel can merge**
- **Report as TTP.**
  - A technique search (autofocus). With a selection, it first lists **Suggested from the selection** hints, each with a reason. Hints are not offered in training coach mode. While the hints load, "Loading the suggested techniques…" stands in their place; if they fail, "Could not load the suggested techniques" with the reason and **Try again** (the search still works).
    - Arrow keys and Enter pick. Enter picks only from the results for the text typed: during the pause before the search runs, or while its results load, it picks nothing. **Type to search ATT&CK.** and `No technique matches "…"` when relevant. A search that fails shows **Could not search the techniques** with the reason and **Try again** instead (never "No technique matches", nor an earlier search's results).
  - The picked technique and its gloss, with **Clear** (drops the pick).
  - **Tactic** select (multi-tactic techniques, picked from search or from a hint; hints carry the technique's tactics; hint **This technique serves more than one tactic; which one is it here?**): **Pick…**. A technique with one tactic takes it.
  - **Title (optional)**: placeholder **Filled from the technique and target when empty**.
  - Footer: `From {2 events and 1 card}. Systems, time range, evidence, and the observables it can place fill in from the selection.` (naming only what was selected) or **Nothing selected: you start from an empty report.**
  - Buttons: **Without a technique** (disabled while a technique is picked; tooltip `{id} is picked: clear it to start without a technique`), and **Create {technique id | report}** (Ctrl+Enter; disabled until a technique, and a tactic when required).
  - Success toast `{key} created: {met}/{total} required items filled`. The selection clears and the new report opens in the drawer. A failure toasts.
  - Server errors: 409 **Open the investigation to report from it**, **… is not an ATT&CK technique BlueMeld knows**, **Event … is not on this board**, **Card … is not on this board**.
- **Edit history** (wide). Opened from **edited** on a card, in the stream and in every other view of a board's cards (Parts 10 to 12). `GET /cards/{id}/revisions`.
  - The text **Each edit, newest first: the text before it and the text it left. The lines it changed are marked.**
  - A table **Edited | Before | After** (the table of the version check's **Changes since vN**, Part 10), one row per editing session: the editor's name as shown then and the time; the text before the session, dimmed; and the text it left (the next session's earlier text, or the text now). Texts keep their lines; a line the other side lacks is red and struck through under **Before**, and green and underlined under **After**, and a screen reader hears "removed:" or "added:" before it.
  - A spinner while it loads; if it fails, **Could not load the card's history** with the error and **Try again**. With no earlier text left (a tombstone took it, or a lead forgot it meanwhile): **No earlier text** **The card's earlier text is no longer kept.**
  - It has no live updates of its own; it reloads when the card it was opened from changes.
  - For a lead of the card's team (`can_forget`), while an earlier text is kept: **Forget this history** (danger) in the footer. It asks **Forget this card's history?** **Its earlier texts go for good; the card keeps the text it has now. Do this for text that should never have been kept, such as personal data. It is audited.** with **Cancel** and **Forget the history** (danger), which sends `DELETE /cards/{id}/revisions`, toasts **The card's earlier texts are forgotten** and closes the history. A refusal (409 under legal hold) shows in the confirmation, which stays open.
- **Tombstone this evidence?** (danger). Opened from the card menu or the Evidence tab.
  - Body: **The file becomes unrecoverable through BlueMeld. Its SHA-256 {16}… and the audit trail remain. Legal hold blocks this.**
  - Required box **Reason (recorded in the audit log)**.
  - **Cancel** / **Tombstone** (disabled until there is a reason).
  - Server errors: 409 **Legal hold is in effect; evidence cannot be tombstoned**, 403 **Only a lead can tombstone evidence**, 422 **A reason is required**.
  - The card's text and tags are cleared.
- **Close this board?**
  - Body: **Work stops on it; its TTP reports and action requests carry on, and a lead can reopen it.**
  - Box **Why (optional, recorded on the board)**. It may stay empty: **Close** is always enabled.
  - Posts the system card **Closed. {reason}**. Server 409 **Only an open board can be closed** (shown in the dialog, which stays open).
- **Reopen this board?** Body: **The board opens for editing again.** **Cancel** / **Reopen**. Posts **Reopened.** Server 409 **Only a closed board can be reopened**.
- **Place this board on legal hold?** Body: **Retention keeps the board, and its evidence can't be tombstoned, until a lead or an admin lifts the hold. This is audited.** **Cancel** / **Place on hold**. Sends `PUT /investigations/{id}/legal-hold {legal_hold: true}`; the header then shows the **legal hold** badge.
- **Lift the legal hold?** (danger). Body: **Retention may then remove the board once it has been closed longer than the organization keeps boards, and its evidence can be tombstoned again. This is audited.** **Cancel** / **Lift the hold**. Sends `{legal_hold: false}`.
- **Withdraw {key}?** (danger).
  - Body: **Withdrawn reports leave the pipeline and the map (a lead can reopen them). Use this for duplicates and reports that turned out wrong.** When the report's current version is accepted, it adds "Its accepted vN is recalled from {Management}, with your reason." (2.6).
  - Required box **Why (for example: duplicate of BLUE1-T4)**. **Cancel** / **Withdraw**.
  - Toast `{key} withdrawn`. Server 409 **Only a report that is not under review can be withdrawn**.
  - Works on a closed board too (withdrawing and reopening reports organizes the work; it doesn't change the board's content).
- **Reopen {key}?**
  - Body: **It becomes a draft again. When you submit it, the {Intel cell} reviews the change and {Management} receives the next version; earlier versions stay readable.**
  - **Cancel** / **Reopen**. Toast `{key} reopened`. Server 409 **Only an accepted or withdrawn report can be reopened**.
- In these confirmations (Withdraw, Reopen, Tombstone, Delete this event, Close, Reopen the board, the legal hold), a server refusal shows inside the dialog, which stays open; it is not toasted.
- **Delete this event?** (danger).
  - Body: **It disappears from the timeline, the map, and any draft TTP report that cites it. The card it came from stays.**
  - **Cancel** / **Delete**. Server 409 for frozen events, and for containment events from action requests: **Containment events are recorded from executed action requests**.
- **Keyboard** (help). Two tables: board shortcuts, then **In the tag menu**; then **Glossary**: every glossary term (Part 7), in the order of its table, with its plain meaning and its longer explanation, in the organization's labels. Opened with ? or More → **Keyboard shortcuts**.
- **Draft replay** (board). Opened with P, or the header's **Replay** (tooltip **Draft replay of this board's events (P)**; shown with the advanced tools). With no timed events it opens nothing and toasts **No events to replay yet**.
  - A full-screen overlay with the shared replay player: title `#N Title`, subtitle **Draft replay of in-progress events**, and a **DRAFT REPLAY** watermark.
  - Controls:
    - zoom in/out and fit all (tooltip **Fit everything**, or **Follow the action** while on);
    - **First** (Home), **Step back** (←), **Play/pause** (space), **Step forward** (→), **Last** (End);
    - the scrub slider, with clickable ticks;
    - speed **Slow** / **Normal** / **Fast**;
    - **Loop**, **Pause on each step**, **Time-proportional slider**;
    - **First contact** (when there is one);
    - move the description card;
    - **Presentation mode** (F);
    - close (tooltip **Close replay (Esc)**).
  - A press on the backdrop closes it.
- **TTP report replay.** The same player inside the TTP drawer, subtitle **Draft replay of this report's events**.
- **Type finder** (Other… in the tag menu, or a click on a typed chip in forms; the latter shows **Type of** {value}).
  - A search box: **Find a type, or name a new one**, or **Find a type** when the types are restricted.
  - The list starts with **Best guesses**, then every type by group. The current type is badged **current**; custom types are badged **custom**.
  - **Add the type {name}** *for everyone* (two or more characters; only when types are not restricted and no type is called that; **Adding…** while it saves). If the name matches a built-in type, it toasts `There is already a type called {label}: pick it from the list` and fills the search with that type.
  - Picking a type that can't hold the value (an IP type for something that is no address) toasts why and picks nothing.
  - Keys: arrows, Enter, Escape (it closes the finder only).
  - Empty: **No type matches.** Hint: **No type fits? Type a name to add one for everyone.**
- **System picker and observable picker** (used in many forms).
  - A search box with a keyboard list (↑/↓, Enter picks, Escape closes the list and nothing else). The list shows while the box has the focus.
  - Systems match on label or identifier, up to 8, each with its first two identifiers (or its kind); merged-away systems are left out. **Use {value}** rows are offered (`… · finds or creates the system`, or `as {type}`) unless a system has that exact label or identifier, and except for a range of addresses: then none is, and the box says **A range of addresses is a subnet, not a system: pick the systems in it instead.** A value that is plainly of a type the field doesn't take (a MAC address for an event) gets no **Use** row.
  - In a TTP report's system field that takes several systems, the workspace's subnets are offered too, matched by name or range: **Subnet {name} {range}** with `Adds its N systems` (only subnets holding systems not yet picked). Picking one adds each of its systems in the field's role; the hint under a typed range then ends **, or the subnet above.** Systems added to the subnet later are not added to the report.
  - Observables match on value, up to 8. **Add {value}** rows are offered (`… · click the chip to change`) unless an observable has that exact value.
  - If the workspace's systems or the board's observables fail to load, **Could not load the systems** / **Could not load the board's observables** with the reason and **Try again** shows under the box; a typed value still works.
  - A picked system shows as its pill, a typed one as a chip whose type can change, each with × (aria **Clear**).
- **System panel** (`?system=`). Owned by the workspace layout. Opened from system pills, **Add system**, and **New system named by …**. Escape closes it before any board Escape handling.
- **TTP report drawer** and **Peek drawer**: see their sections above.

<!-- src: investigator/board/forms/, investigator/board/modals/, investigator/board/adjacency/, investigator/board/ttp/NewTTPModal.tsx, investigator/board/ttp/TTPDrawer.tsx (Confirms, replay), investigator/board/page/BoardModals.tsx (Confirms, replay), investigator/board/page/boardActions.ts (openReplay), investigator/board/side/EventsTab.tsx (Delete this event), investigator/board/side/EvidenceTab.tsx (TombstoneDialog), investigator/board/common/ReplayOverlay.tsx, shared/board/EditedLabel.tsx, shared/board/cardHistory.ts, shared/ui/Modal.tsx, shared/ui/Confirm.tsx, shared/replay/ReplayPlayer.tsx, shared/observables/TypeFinder.tsx, shared/observables/TypeMenu.tsx, shared/observables/TypedChip.tsx, investigator/systems/SystemPanel.tsx, backend boards/merge.py, boards/links.py, boards/events.py, actions/service.py -->

### Keyboard shortcuts

The board keys act when no dialog is open, neither Ctrl nor Cmd is held, and the focus is not in a text field (a focused checkbox or button doesn't count). With Alt held they act while typing too (Part 7, `useHotkeys`); Alt+T is the one the help lists. Each acts only when its button would be enabled, and does nothing otherwise unless the row says so.

| Key | Where | Action |
|---|---|---|
| V | Board (not typing) | Focus the composer (can post). |
| S | Board | Attach a screenshot or file through the composer's picker (can post and team). |
| I | Board | Tag the selection, the word at the caret, or open the value box (can edit). |
| Alt+T | Board, also while typing | Tag menu on the selection (can edit). |
| E | Board | New event (can edit). |
| F | Board | Add findings (can edit). |
| Shift+T | Board | Report as TTP from the selected events and cards, or from the selected card (can edit and can report TTP). Anyone else gets the toast **Reporting TTPs is for the team while the board is open**. |
| T | Board | Pin or unpin the selected card (as the card menu's **Pin**: team, can post, not system cards). Holding the key acts once. |
| X | Board | Add the selected card to the TTP selection or remove it (as **Select for a TTP report**: can edit; not system, Management or check cards). |
| N | Board | Adjacent {investigations} (team or Intel). |
| H | Board | Change the hypothesis (team, can post). |
| C | Board | @coach (team, can post, coach not paused). |
| G | Board | Ask Gold about the selected card (team, can post). |
| A | Board | Request action (can raise action). |
| L | Board | Link investigation (team or Intel). |
| P | Board | Draft replay; with no timed events, the toast **No events to replay yet**. |
| J / K | Board | Select the next / previous card, skipping the card being written; with none selected, J selects the first and K the last. |
| M | Board | Make events from the selected card (can edit). |
| O | Board | Promote the selected card to evidence (as **Promote to evidence**: team, can post; a note, excerpt, or query with text that is not evidence yet). Holding the key acts once. |
| 1 … 6 | Board | Summary, Events, TTP reports, Observables, Systems, Evidence tab. |
| ? | Board | Keyboard help. |
| Esc | Board (not typing) | Close Peek, else close the TTP drawer, else clear the TTP selection, else clear the selected card. While a menu, a picker's list, the type finder, a term's explanation, the system panel or a replay is open, Escape goes to that instead (Part 7). |
| Alt+← | Board (not typing, no dialog) | Back to the board you hopped from. |
| Ctrl/Cmd+click | Stream card | Toggle the card in the TTP selection. |
| Enter | Composer | Finish the card. |
| Shift+Enter | Composer | New line. |
| Esc | Composer | Leave the box. |
| Esc / Ctrl+Enter | Card editor | Save and close. |
| Enter / Esc | Title box (rename) | Save the rename / cancel it. |
| ↓ / ↑ | Tag menu | Move the highlight. |
| Enter | Tag menu | Accept the highlighted row. |
| 1 … 9 | Tag menu | Pick a numbered type. |
| → / ← | Tag menu | Show / hide a group's subtypes. → on "This identifies…" opens its sub-panel **Which system does {value} identify?** |
| I | Tag menu | Toggle the IOC flag. |
| Esc | Tag menu | Back from a sub-panel, else close. |
| Esc | TTP drawer (focus inside) | Close the drawer replay, else close the drawer. |
| Esc | Peek drawer (focus inside) | Close Peek. |
| Ctrl+Enter (or Cmd+Enter) | Report as TTP, New/Edit event, Change the hypothesis, @coach, Add findings' paste area (Review), TTP comment box | Submit, as the dialog's button would: not while a submit is in flight, and not when the button is disabled. |
| Enter | Waive box, Decline box, remediation box, actor name box, caption box, pickers, technique search | Submit or pick, likewise once at a time. In a picker, Enter picks only from the open list (after a pick it is closed). |
| Enter | A single-line field of the TTP form (title, a text field) | Save it (it leaves the field). |
| Space, ←, →, Home, End, F, Esc | Replay overlay | Play/pause, step back, step forward, first, last, presentation mode, close. |

<!-- src: investigator/board/page/boardKeys.ts, investigator/board/page/useBoardHotkeys.ts, investigator/board/page/boardActions.ts (reportAsTtp, openReplay), investigator/board/page/abilities.ts, investigator/board/ctx.tsx (cardRules), investigator/board/page/useCardCursor.ts, investigator/board/page/useHopTrail.ts, investigator/board/modals/Help.tsx (boardShortcuts, TAG_KEYS), investigator/board/tag/useMenuKeys.ts, investigator/board/stream/Composer.tsx, investigator/board/stream/CardEditor.tsx, investigator/board/stream/StreamItem.tsx, investigator/board/page/BoardTitle.tsx, shared/ui/hotkeys.ts, shared/replay/useReplay.ts -->

---

## 10. Intel console

The Intel bundle is served under `/intel/` (React Router `basename="/intel"`). Every path below is relative to it, so `/queue` means `/intel/queue`.

**Conventions used in this section**

- **Analyst** means a user with the org role `intel`. **Lead** means a user with `intel_lead`. Both open the bundle (`/v1/me` lists the `intel` app for either role). The UI decides "lead" from `me.org_roles` containing `intel_lead` (`useIsLead`).
- There are no route guards inside the bundle. Analysts can reach every route, including lead-only pages; the page then hides or disables the lead controls, and the server refuses the action.
- Data defaults: queries are fresh for 5 s, refetch on window focus, and retry twice except on 4xx. A failed refetch of something already on screen keeps it there; only a first load that fails shows an error panel.
- Moving from one report, version check, board, actor, version, or {bulletin} to another (a link, Back, Forward) opens that page afresh: unsaved edits, a reply target or anchor, and open dialogs stay with the page they were made on.
- Live updates: the shell subscribes to the SSE topic `intel`. Any message on it invalidates every query whose key starts with `intel` (the {workspaces} list and board queries are not among them). Pages that show one board also subscribe to `inv:<id>`. While the stream is down, these hooks poll every 20 s, and when it comes back they refetch once.

<!-- src: intel/main.tsx, intel/IntelApp.tsx, intel/common/hooks.ts (useIsLead), shared/auth.tsx, shared/live.ts, shared/toast.tsx, shared/ui/ -->

### Shell and navigation (`/*`)

**Who:** analysts and leads. A user without an Intel role who opens `/intel/` is redirected to their first app; while redirecting the page says "You do not have access to this area."

**Purpose:** frame and top navigation for every Intel screen.

**Layout:** a top bar with the brand, the nav links, a live-status icon, an area switcher, a theme button, and the user menu. The page body is below.

**Interactions:**
- **BlueMeld {intel_cell}** brand: full page link to `/intel/`.
- Nav links, in order: **Overview**, **Plans**, **Queue**, **{Investigations}**, **Actors**, **IOCs**, **Overlaps**, **COP**, **Versions**, **Actions**, **Requirements**, **Questions**, **{bulletins}**, **Libraries**. The active link is highlighted (Overview matches `/` exactly).
  - **Plans** shows a count: the {workspaces} with something on their plan waiting for approval (Part 8).
  - **Queue** shows a count: reports with status `submitted` or `intel_review` that are not held.
  - **Actions** shows a count: action requests with status `raised`.
  - **Questions** shows a count: open questions addressed to the Fusion cell (`for_kind=intel`).
  - A count of 0 is hidden.
- Live-status icon: a Wifi icon. Hover text "Live updates connected", or a warning-coloured WifiOff with "Live updates reconnecting; polling meanwhile".
- Area switcher (grid icon, title "Switch area"): shown only when the user has more than one app. Opens a menu **Switch to** with one link per app; the current one is marked "(here)".
- Theme button: cycles system → dark → light. The title shows the current theme ("Theme: system").
- User menu (avatar): shows name, email, **Clearance** with the user's TLP, the organization name, the **Show advanced tools** switch (Part 7), **Profile picture…**, and **Sign out**. Sign out posts `/auth/logout`, ends the live stream in every tab, and goes to `/`.
- The page body sits inside an error boundary keyed on the path, so a render error shows an error panel and moving to another page clears it.
- Any unknown path redirects to `/` (replace).

**States:** "Loading…" while `/v1/me` loads; "Could not load your account" with **Try again** if it fails (401 sends the user to `/?next=…`).

**Live updates:** the nav counts come from `/intel/queue`, `/intel/action-requests?status=raised`, and `/intel/questions?status=open&for_kind=intel`; they refresh on any `intel` topic message.

<!-- src: intel/IntelApp.tsx, shared/shell.tsx, shared/auth.tsx, shared/live.ts, shared/AdvancedToolsSwitch.tsx -->

### Overview (`/`)

**Who:** analysts and leads; no differences.

**Purpose:** the cell's dashboard: what is waiting and where to go next.

**Layout:** page title `{intel_cell}` with the subtitle "Vet every TTP report before it reaches {management}, curate actors and IOCs, and endorse action requests fast." Below: a grid of number tiles, then two panels side by side: **Urgent action requests** and **Oldest in the queue**.

**Interactions:**
- Tiles. Each tile is a link showing a number and a label. Each counts what the screen it opens shows under the same definition:
  - **TTP reports waiting for review** (`submitted` + `intel_review`, not held: the Queue's **Waiting** filter and the nav count) → `/queue`.
  - **Held TTP reports** (`submitted` + `intel_review`, held) → `/queue?filter=held`.
  - **With {management}** (`with_management`) → `/versions`.
  - **With the {external_stage}** (lowercased label; "With an external stage" if the label is empty) (`external_review`) → `/queue?filter=external`.
  - **Accepted TTP reports** → `/queue?view=all&status=accepted`.
  - **Urgent action requests** (raised and urgent) → `/actions`. Red when above 0.
  - **Awaiting endorsement** (raised) → `/actions`.
  - **Endorsed, awaiting {management}** (endorsed) → `/actions?tab=endorsed` (the **With {management}** tab).
  - **IOC candidates to vet** → `/iocs`. Highlighted when above 0.
  - **Proposed actors to curate** (proposals not merged) → `/actors?show=proposed`. Highlighted when above 0.
  - **Open {investigations}**, the label in lower case ("Open investigations") (`open` and `draft` boards: the {Investigations} page's **Open** filter) → `/investigations`.
  - **{bulletin} drafts** (drafts and scheduled) → `/bulletins`.
- **Urgent action requests** panel: **All requests →** link to `/actions`. One row per raised urgent request: action label, target, workspace, board number and title, "raised … ago by …", and a red **Review** link to `/actions`.
- **Oldest in the queue** panel: **Queue →** link to `/queue`. Up to 6 reports with status `submitted` or `intel_review`, oldest submitted first: key and title (link to `/t/:id`), technique, workspace, "submitted … ago", a **held** badge if held, and the actor badge.

**States:** a spinner until `/intel/overview` returns; if it fails, an error panel "Could not load the {intel_cell} overview" with the server's message and **Try again**. Each panel has its own spinner and error panel ("Could not load the action requests", "Could not load the review queue", with **Try again**). Empty panels say "No urgent requests waiting" and "The queue is empty".

**Server:** `GET /intel/overview` returns `waiting_for_review` and `held` (reports with the Intel cell, not held and held), `open_investigations` (open and draft boards), and the status counts.

**Live updates:** all three queries refresh on `intel` topic messages.

<!-- src: intel/Overview.tsx, intel/overview/tiles.ts, intel/overview/UrgentRequests.tsx, intel/overview/OldestInQueue.tsx, reports/routes/intel_lists.py (intel_overview), reports/console.py (overview_counts) -->

### Queue: TTP reports (`/queue`, `/queue?view=all`)

**Who:** analysts and leads; no differences.

**Purpose:** the review queue across workspaces, and the full list of TTP reports in the organization.

**Layout:** title **TTP reports**, with the subtitle "Submitted TTP reports across {workspaces} (lower case), oldest first. Open one to review it." on the review queue and "Every TTP report in the organization, newest activity first." on all reports. Two tabs: **Review queue** and **All TTP reports**. A filter row, then the results.

**Interactions:**
- Tabs. **Review queue** clears the query string. **All TTP reports** sets `?view=all`. Switching tabs drops any `filter` or `status` parameter.
- Review queue (data: `GET /intel/queue`, every report under review, oldest submitted first):
  - Status segment: **Waiting (n)** (submitted or intel_review, not held; the default), **Held (n)**, **External (n)** (`external_review`), **{management} (n)** (`with_management`), **All (n)**. The initial value comes from `?filter=` (read once on mount).
  - Workspace select: **All {workspaces}** or one workspace (client-side filter). If the {workspaces} fail to load, "Could not load the {workspaces}" with **Try again** in its place (as on every Intel workspace filter).
  - Search box "Key, title, technique, actor": case-insensitive match on title, key, ATT&CK ID, technique name, or actor name (client-side).
  - **Group by** segment: **{workspace}** (default) or **Actor**. Results show one panel per group with a count badge. Inside each panel, sub-groups by the other dimension (actor badge or workspace name) with a count, each followed by a report table.
  - Report table columns: **Report** (key and title, link to `/t/:id`; below it "from #n title" linking to `/b/:id`), **Technique**, **Status** (status pill; external stage label; "latest vN"), **Flags** (**held**, "**n waived**" with hover "Gaps the team waived at submit" (the team's waivers only; the Intel lead's version-check waivers are not counted), TLP), **Submitted** ("… ago", full time on hover, or "—"). The workspace and actor columns are hidden here because the grouping shows them.
  - Empty: "Nothing here".
- All TTP reports (data: `GET /intel/ttp-reports`, newest activity first, at most 1000):
  - Status select: **Any status**, **Draft (with the team)**, **With the {intel_cell}**, **External stage**, **With {management}**, **Returned**, **Accepted**, **Withdrawn**. Initial value from `?status=`.
  - Workspace select **All {workspaces}**; a load error with **Try again** in its place if the {workspaces} fail to load.
  - Actor select with placeholder **Any actor** (a **Catalog** group, then a "Proposed by teams" group whose names end "(proposed)"; up to two aliases follow a name in brackets); "Could not load the threat actors" with **Try again** in its place if the actors fail to load (as on every Intel actor select). A chosen actor the catalog no longer lists (merged away) shows as "An actor no longer in the catalog".
  - ATT&CK input (placeholder `T1566`): the server matches the technique and its sub-techniques.
  - Search box "Search titles": server-side title match.
  - Every filter change refetches immediately (no debounce); the previous rows stay on screen while loading.
  - The table shows all columns, including **Actor** and **Workspace**. Empty: "No TTP reports match".

**States:** spinner while the first load runs; if a list fails, an error panel ("Could not load the review queue" / "Could not load the TTP reports") with **Try again** instead of "Nothing here".

**Live updates:** both lists are `intel` queries and refresh on `intel` topic messages (every pipeline change publishes `intel/queue`).

<!-- src: intel/Queue.tsx, intel/queue/ReviewQueue.tsx, intel/queue/group.ts, intel/queue/QueueGroups.tsx, intel/queue/AllTtpReports.tsx, intel/common/TtpTable.tsx, intel/common/ActorSelect.tsx, reports/routes/intel_lists.py:29-83, reports/console.py (ttp_rows) -->

### TTP report review (`/t/:id`)

**Who:** analysts and leads. Differences:
- **Version check** link: lead only.
- **Text for {management}** field: editable by the lead only.
- While the report is `with_management`: the analyst's Intel zone is read-only; the lead can still edit assessment, TLP, and management text.
- **Re-attribute…** is disabled for analysts once {management} has the report (`with_management` or `accepted`).
- **Recall** on the Versions tab: lead only.

**Purpose:** review one TTP report with its origin board, and run the Intel decisions: claim, attribute, assess, mark, vet IOCs, comment, return, hold, forward.

**Layout:**
- Header: back button, key and title, then a meta line: status pill, stage badge, **held** badge, TLP, workspace name, origin board link ("#n title", or "Origin investigation"), "· submitted … ago", "· by <author>". Action buttons on the right.
- Callout bar (depends on status, see States).
- Main column with tabs **Report**, **Investigation stream**, **Versions**.
- Right column: the Intel zone.

**Interactions (header):**
- Back (arrow): browser back.
- Origin board link → `/b/:investigation_id`.
- **Replay**: always shown. Opens the replay overlay with the report's draft replay on the workspace map (`GET /ttp-reports/:id/replay`), subtitle "The report in context on <workspace>'s map (draft)".
- **Claim**: shown only when status is `submitted`. Posts `/intel/ttp-reports/:id/claim`; status becomes `intel_review`; the review records who claimed it. Toast "Claimed: the report is in {intel_cell} review". The team sees "Under review" either way. Audited (`ttp_report.claimed`). Claiming an already-claimed report is a no-op and records nothing.
- The next four controls show only while status is `submitted` or `intel_review`:
  - **Return** → Return dialog.
  - **Hold** / **Release hold** (label depends on `held`) → Hold dialog.
  - **Version check** (lead only): link to `/t/:id/version`.
  - **Forward** (primary) → Forward dialog.

**Interactions (Report tab):**
- Completeness meter ("n/n required · n/n recommended", plus "(n to strengthen)") and the author line.
- The read-only report (shared TTP view, Intel audience): technique, actor badge, time range, confidence, TLP; **Behavior** with a "For {management}" line; **{intel_cell} assessment** (only when there is an assessment or rationale); **Technique details** with satisfied/required markers; **Systems** by role; **Observables** (section header says "click one to see where else it is seen"); **Supporting events** with evidence refs (E1, E2…); **Evidence** with thumbnails, text excerpts (600 chars), **Download** links, and a **management-visible** badge; **{Investigations}**.
  - Click the actor badge → `/actors/:actorId`.
  - Click an investigation → `/b/:id`.
  - Click an observable pill → Observable dialog.
  - Image thumbnails open the image in a new tab.

**Interactions (Investigation stream tab):**
- Segment **On this report** (default; cards anchored to the report or carrying a suggestion for it), **All cards**, **Events**, **Observables**.
- **Open the board** link → `/b/:investigation_id`.
- "Also drawn from:" links to other boards the report draws on.
- Note: "Read-only: the team owns its board. Comment on the report from the Intel zone, or post a note from the board."
- Cards show author, role badge, kind tag, the report key when anchored, time, body, evidence, and suggestions. Chips are not clickable. No reply buttons here.
- **Events** shows a note "Events this report cites are frozen while it is under review.", then the events the report cites (from any of its boards, with confidence and author), or "The report cites no events." when it cites none. Other events on the board are not listed (the board reader's Events tab shows them).
- **Observables**: the board's observables with IOC state, mark, the system it names, and "on n other boards", which leads to those boards as in the board reader's Observables tab. Clicking a pill opens the Observable dialog.
- Empty: "No cards on this report yet" or "The board is empty".

**Interactions (Versions tab):** (`GET /ttp-reports/:id/versions`, superseded versions excluded, newest first; an error panel with **Try again** if it fails)
- Each version: **vN** link to `/versions/:vid`, state badge (**awaiting decision**, **accepted**, **returned**, **recalled**), TLP, created time and author, change note, "Returned: …", "Recalled: …".
- **Replay**: replay overlay with the version's frozen replay, subtitle "As {management} sees it".
- **Export** → Export dialog.
- **Recall** (lead, state `pending` or `accepted`) → Recall dialog.
- Empty: "No versions yet. A version is created when the report is forwarded to {management}."

**Interactions (Intel zone):**
- Heading **Intel zone** with the `{intel_cell}` badge; the status callouts (see States) sit under it.
- **Claim** again inside an info callout when status is `submitted`: "Submitted and not yet claimed. Claim it to start the review; the team sees "Under review"."
- **Attribution** section:
  - **Re-attribute…**: hidden for withdrawn reports. Disabled for analysts when {management} has the report, with the hover "{management} has this report: the {intel_cell} lead re-attributes it". Otherwise hover "Move this report to another threat actor". Opens the Re-attribute dialog for this report. After it finishes, the report reloads.
  - When {management} has the report, a note: "{management} has this report: use Re-attribute to move it. A new version with the new actor goes to {management} for a decision."
  - "Team attribution: <actor badge>" when the current attribution was set by the team.
  - **Final actor** select (catalog actors, including the default "Unknown actor"; then team proposals marked "(proposed: curate it first)", listed but not choosable; while the select is enabled, the hint "Catalog actors only: curate a team's proposal before attributing to it."). There is no empty choice: "Choose an actor…" shows only while the report has no actor and can't be picked back (to drop an attribution, pick "Unknown actor"). Enabled only while the report is `submitted`, `intel_review`, or `external_review`. If the actors fail to load, "Could not load the threat actors" with **Try again** in its place.
  - Server (`PATCH /intel/ttp-reports/:id`): an Intel change of actor must name a catalog actor or the default; a team proposal gets 409 "<name> is a team proposal: curate it before moving reports to it" (the same rule and message as Re-attribute). Teams may still attribute their own drafts to their proposals. While {management} has the report (`with_management` or `accepted`), any change to the actor, attribution confidence, or rationale gets 409 "{management} has this report: use Re-attribute to move it to another actor (a new version goes to {management} for a decision)".
  - **Attribution confidence** select: **Unattributed**, **Suspected**, **Likely**, **Confirmed**. Same enablement.
  - **Rationale** (hint "Why this actor: shared infrastructure, tooling, timing, targeting."). Same enablement.
- **Assessment and marking** section:
  - **{intel_cell} assessment** (hint "Shown to the team and, once forwarded, to management."). Enabled for anyone while `submitted`/`intel_review`/`external_review`; for the lead also while `with_management`.
  - **TLP** select: **Not set**, **TLP:CLEAR**, **TLP:GREEN**, **TLP:AMBER**, **TLP:AMBER+STRICT**, **TLP:RED**, with the TLP chip beside it. Same enablement as the assessment.
  - **Text for {management}**: lead only, while under review (including `with_management`). Lead hint: "Plain language, no indicator values. You finalize it; the version check needs it." Analyst hint: "Drafted by the team; the {intel_cell} lead finalizes it."
  - Save row (shown when the zone is editable): "n unsaved change(s)", **Discard** (when there are changes; restores the last server values), **Save** (disabled without changes). Save sends only the changed fields to `PATCH /intel/ttp-reports/:id`. Toast "Intel zone saved". Server errors (red toast): 403 "You can't edit these fields at this stage: …", 409 "The Intel cell edits a report only while it is under review", 422 "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED".
  - When the report reloads, the fields you edited keep your edits and every other field takes the fresh server value, so Save never sends back a stale value over someone else's change. After a save, a field edited while the save was in flight keeps the edit (and stays unsaved).
- **IOC vetting** section: header with "n candidate(s)" badge. One row per distinct observable on the report: pill (opens the Observable dialog), IOC state badge, the field label (or "Supporting"), and icon-only IOC decision buttons (see IOC decision dialog). These work in every status, including when the rest of the zone is read-only. Empty: "The report cites no observables."
- **Comment to the team**: note "Posted on the origin board, anchored to <key>. To send the report back, use Return." A note composer (placeholder "Ask for context, suggest a pivot… (Ctrl+Enter to post)") with **Canned questions** and **Post**. Posts `/intel/ttp-reports/:id/comments`; toast "Comment posted on <key>". Fails with "The board is closed" if the origin board is closed or merged.
- **Gaps** section: the template's open gaps (blocking ones highlighted); waived items under "Waived", each with a **waived** badge, the reason, and who waived it at which stage: "Waived by <name> (team) at submit" for the team's template waivers, "Waived by <name> ({intel_cell} lead) in the version check" for the lead's version-check waivers (the server sends `waived_by_name` on `stored_gaps`; without a name, "Waived by the team at submit" or "Waived by the {intel_cell} lead in the version check"); or, with nothing open or waived, "The template is satisfied."

**Dialogs on this page:**
- Return dialog, title "Return <key> to the team":
  - Text: "The team sees "Returned by {intel_cell}" on the report and a card on the board with your feedback and questions. The report becomes editable again and its events unfreeze."
  - **Feedback** (placeholder "What needs more work, in a sentence or two").
  - **Questions**: numbered list starting with one empty row. Each row has a remove button. **Add question** adds a row. Placeholder "Ask for the evidence you need…".
  - **Cancel**, and **Return with n question(s)** (counts non-empty questions). Disabled until there is feedback or one question.
  - On success: status `returned` (and no longer held), a system card on the origin board (none if the board was merged), the origin board reopens if it was closed, webhook `ttp_report.returned`. Toast "Returned to the team".
  - Errors: 422 "A return needs feedback or at least one question"; 409 "This report is with an external stage", "The report is not in review", "The report is not with the Intel cell" (it went on to {management}), or "Someone else decided on this report at the same moment; reload it to see where it is now".
- Hold dialog, title "Hold <key>" or "Release the hold":
  - Text when holding: "The report stays with the {intel_cell}, flagged as held (for example, waiting on another team's report). A card on the team's board says it is on hold; your note stays internal." When releasing: "The report returns to the waiting queue."
  - **Internal note (optional)**.
  - **Cancel**, **Hold** / **Release**. Toast "Report held" or "Hold released". Holding a report that was not held posts a system card on the origin board, "<key> is on hold with {intel_cell}; it stays under review." (without the note; see 2.6), unless the board is closed or merged; releasing posts none. No webhook; audited. The same errors as Return apply (409 when the report is not with the {intel_cell}).
- Forward dialog, title "Forward <key>":
  - Text: "<key> leaves the {intel_cell} queue for the next pipeline stage. Into {management}, forwarding creates an immutable version (management text, TLP, change note, event descriptions, and the replay); only the {intel_cell} lead can do that, after the version check passes."
  - When a version exists: "Latest version: vN (state). The next forward creates the next version."
  - **Cancel**; **Open the version check** (lead only; closes and goes to `/t/:id/version`); **Forward now**.
  - Outcomes:
    - Next stage is {management} and the user is the lead and the check passes: a version is created and the report becomes `with_management`. Toast "Forwarded to {management} as vN". Webhooks `version.created` and `ttp_report.stage_changed`.
    - Next stage is external: status `external_review`. Toast "Forwarded to the next stage".
    - No stage after Intel: the report is accepted directly with a new version (no lead check, no version check). Toast "Accepted as vN".
    - Version check fails (409 with gaps): toast "The version check has open items; fix them on the version check page"; the dialog closes; a lead is taken to the version check.
    - Analyst forwarding into {management} (403): toast "Only the Intel lead forwards to Management. Ask the {intel_cell} lead to run the version check and forward."
    - Any other refusal (the errors listed under Return) shows as a red toast and the dialog stays open.

**States:**
- Loading spinner; "TTP report not found" plus the error text for a 404. Any other failure: "Could not load this TTP report" with the error and **Try again**.
- `returned`: warning callout "Returned by <stage>" (or "vN recalled by <stage>"), time, feedback, and the numbered questions.
- `withdrawn`: callout "Withdrawn: <reason>."
- `with_management`: info callout "With {management} as vN (link), forwarded … ago." For leads it adds "Recall the version from the Versions tab if it needs correction."
- Intel zone not under review (`draft`, `returned`, `accepted`, `withdrawn`): callout "The report is <status>; the Intel zone is read-only until it is submitted again."
- `with_management` for an analyst: callout "With {management}: only the {intel_cell} lead can change the Intel zone now."
- A previous return when the report is no longer `returned`: callout "Last returned/recalled by <stage> … (vN)" with feedback and questions.

**Live updates:** subscribes to `inv:<origin board>`; any board message refetches the report and the board data. The shell's `intel` subscription also refetches the report.

<!-- src: intel/TtpReview.tsx, intel/review/, intel/common/stream/, intel/common/, intel/common/ReattributeDialog.tsx, shared/ttp/TTPView.tsx, shared/ttp/CompletenessMeter.tsx, reports/routes/intel_review.py, reports/routes/common.py (require_with_intel), reports/pipeline/decisions.py, reports/pipeline/flow.py (origin_card), ttp/service.py (update, require_catalog_actor), ttp/assemble.py (stored_gaps) -->

### Version check (`/t/:id/version`)

**Who:** reachable by analysts and leads. Leads edit and forward. Analysts see it read-only (the page is only linked for leads; analysts reach it by URL), and opening it writes nothing. In read-only mode, IOC decisions still work.

**Reading versus storing the check:** `GET /intel/ttp-reports/:id/version-draft` (any Intel member) computes the check without storing anything: items are matched to stored ones so their ids and waivers show, and an item never stored has `id: null`. Only the lead's save (`PUT …/version-draft`) and a forward store the items (a forward that fails the check keeps them). Each item appears once; if an item was ever stored twice, the extra row is closed on the next save. The draft also says where a forward goes: `next_stage` (key, label, kind) and `creates_version` (false when the next stage is external).

**Purpose:** the lead prepares everything that becomes the immutable version for {management}, clears the version check, previews the replay, and forwards.

**Layout:**
- Header: link back to the report ("← key title"), title "Version check: vN for {management}", subtitle "Everything here becomes part of the immutable version: the management text, TLP, change note, event descriptions, the evidence you release, and the replay compiled from them." and, when there is one, "Previous: vN" (link to `/versions/:vid`) with its state badge. Buttons on the right: **Replay preview** for everyone, **Save changes** and **Forward** for the lead.
- Left column: the text/TLP/change-note panel, **Events in the replay**, **Evidence released to {management}**, and **Changes since vN** (when a previous version exists).
- Right column: the **Version check** panel.

**Interactions:**
- **Replay preview**: if the lead has unsaved changes, saves first, then opens the replay overlay (`GET /intel/ttp-reports/:id/replay-preview`, watermarked draft) with subtitle "Preview of vN as {management} will see it".
- **Save changes** / **Saved** (lead): disabled without changes. Sends only what changed to `PUT /intel/ttp-reports/:id/version-draft`. Toast "Saved; version check updated". The check re-runs on the server.
- **Save changes** and **Forward** run one at a time: while either is in flight, both are disabled, so a save finishing never re-enables a forward still under way.
- **Forward as vN** (lead, primary). The label follows the next stage: **Forward as vN** into {management}; **Forward to <stage label>** when the next stage is external (a callout then says "The next stage is <label>. Forwarding sends the report there and creates no version; the version for {management} is made from this draft when the report reaches {management}."); **Accept as vN** when the {intel_cell} is the last stage.
  - Disabled when the report is not `submitted`/`intel_review` (hover "The report is not with the {intel_cell}"), or when the check has open items and nothing is unsaved (hover "Clear the version check first"; the hover stays while there are unsaved edits, which enable the button). This applies to the external case too.
  - On click: saves unsaved changes; if the saved check still has open items, toast "The version check still has open items" and stops. Otherwise forwards. Toast "Forwarded to {management} as vN" (or "Forwarded to <stage label>", or "Accepted as vN") and goes to `/t/:id`.
  - On 409: error toast with the server message; the draft reloads.
- **Text for {management}** (hint "What happened, where, and why it matters, in plain language. No indicator values."). Writes the report's live management text.
- **TLP marking** select (with **Not set**).
- **Change note** input (placeholder "What this version adds or corrects"). Hint for v1: "For v1, a short note such as 'Initial report.'"; otherwise "What changed since vN".
- **Events in the replay** ("n events" beside the heading): per event, the analyst summary on the left (under "Analyst") and a **For {management}** text box on the right (placeholder "Plain language: what happened, where, and why it matters").
  - **Start from analyst text** (lead; only when the box is empty and analyst text exists) copies the analyst description.
  - Events with an open, unwaived check item are highlighted, and their items are listed under the event with **Waive** where allowed.
  - Edits change the live event's management description (the team sees it). Each save that changes the text for {management}, an event's description or an evidence release posts one card on the team's board saying what changed (2.6).
  - Empty: "The report cites no events. The replay will be a single card without movement."
- **Evidence released to {management}** ("{management} sees no raw evidence unless you release it here"): non-tombstoned evidence with thumbnail or kind tile, caption (or file name, or "Pasted excerpt"), first text line. A toggle button **Released** / **Withheld** sets the live evidence's management-visible flag (saved with Save). Empty: "The report cites no evidence."
- **Changes since vN** (state badge; "{management} returned it: …" or "Recalled: …" in the header): a table **Field | vN | This version** with rows only for what changed: Text for {management}, TLP, Technique, Actor (with confidence), First seen, Last seen, Assessment, Systems, Observables, Events, Evidence (+ added / − removed), Event descriptions ("n reworded"). Empty: "Nothing has changed since vN. Write the change note to explain why you are forwarding again." Spinner while vN loads; if it fails, the panel shows "Could not load the previous version" with the error and **Try again**.
- **Version check** panel (lists only open items, each once; the badge counts the unwaived ones among them):
  - Header badge "**n open**" (red) or "**ready**" (green).
  - "Unsaved changes; save to re-run the check." when there are unsaved edits.
  - When nothing is on the list: "Every event has a management description, IOCs are vetted, and the text, TLP, and change note are set."
  - General items (warning icon, text, "Cannot be waived" for unwaivable ones, "Waived: <reason>" for waived ones, **Waive** for a lead on waivable open items).
  - IOC candidate items, each with the observable pill and icon-only IOC decision buttons. After a decision the draft reloads (unsaved lead edits are saved first).
  - "n item(s) on events (shown inline)."
  - Footer: "The management text, TLP, and change note cannot be waived. Other items can be waived by the {intel_cell} lead with a reason that travels with the version." and "Current marking: <TLP>".
- **Waive** opens a confirm dialog "Waive this item" with the item text, "Waivers are recorded with your name and travel with the version.", a required **Reason** box, **Cancel** and **Waive**. Saves first when there are unsaved edits or the item has no id yet (the save stores it), then `POST /ttp-reports/:id/gaps/:gap/waive`, then reloads. If the save shows the item no longer open, the dialog says "This item no longer applies; the version check was updated." If the waiver fails, the dialog stays open with the error. There is no un-waive control.

**Version check items (server), in this order:**
- Each cited event without a management description: 'Event "<analyst description, or the kind, first 60 characters>" has no management description.' (waivable).
- "The report names no system; its replay will be a card without movement." (waivable).
- Each observable still an IOC candidate: "IOC candidate <value> is not vetted yet (confirm or reject it)." (waivable; or resolve it with an IOC decision).
- "The management text is empty." (not waivable).
- "Set the TLP marking." when neither the draft nor the Intel zone has a TLP (not waivable).
- "Write the change note." (not waivable).

**States:**
- Spinner while loading; an error panel "Could not load the version draft" (or "Could not load the TTP report") with the error text and **Try again** on failure.
- Read-only callout for analysts: "Read-only: only the {intel_cell} lead prepares versions and forwards to {management}. You can still vet the IOC candidates listed here." All inputs are disabled, and Save, Forward, Waive, and "Start from analyst text" are hidden.
- When the report is not with Intel: "The report is <status>; it can be forwarded only while it is with the {intel_cell}." Leads can still save the draft (except for withdrawn reports: 409 "The report is withdrawn").

**Live updates:** the draft is deliberately kept out of the `intel` query space, so live messages never reload it (and it does not refetch on window focus). It reloads after save, waive, IOC decisions, and failed forwards. A reload keeps every unsaved edit (the text, TLP, change note, each event description and each evidence release) and takes the fresh value elsewhere, so what the lead typed while a save or waiver was in flight stays.

<!-- src: intel/VersionEditor.tsx, intel/version/, shared/ui/DiffTable.tsx, shared/diff.ts, reports/console.py (preview_version_draft, stored_version_draft, save_version_draft), reports/pipeline/live_edits.py, reports/keyframes.py (version_keyframes), reports/routes/version_drafts.py, reports/gate.py (compute_version_gaps, sync_gaps, preview_gaps), reports/pipeline/decisions.py:152-212, reports/pipeline/versions.py:29-146 -->

### Investigations (`/investigations`)

**Who:** analysts and leads; no differences.

**Purpose:** read-only list of every team's boards.

**Layout:** title **{Investigations}**, subtitle "Every team's boards across {workspaces}, read-only. TTP reports are what the teams submit; open a board for the context behind them." Filter row, then a table.

**Interactions:**
- Status select: **Open** (default; open and draft boards), **Any status**, **Closed**, **Merged**.
- Workspace select **All {workspaces}**; a load error with **Try again** in its place if the {workspaces} fail to load.
- Search box "Search titles" (server-side, refetches on every keystroke; previous rows stay while loading).
- Table: **Investigation** ("#n title", link to `/b/:id`; hypothesis below), **{workspace}**, **Status** (pill; a red "n action(s)" badge for open action requests), **TTP reports** (total, "n in review", "n accepted", "n returned", "n draft", and technique IDs; or "none"; withdrawn reports are not counted), **Observables**, **Events**, **Activity** ("… ago", full time on hover).

**States:** spinner; an error panel "Could not load the {investigations}" with **Try again** if the list fails; empty "No {investigations} match". At most 500 rows, newest activity first.

**Live updates:** refreshes on `intel` topic messages.

<!-- src: intel/Investigations.tsx, intel/common/InvestigationsTable.tsx, reports/routes/intel_lists.py:86-112, boards/views.py (ttp_counts) -->

### Board reader (`/b/:id`)

**Who:** analysts and leads; no differences.

**Purpose:** read a team's board; post Intel notes; merge duplicate boards.

**Layout:** header with board number, title, and meta; stream column (hypothesis, cards, note composer); side panel with tabs.

**Interactions:**
- Back button: browser back.
- Header meta: workspace, status pill, "opened … ago by …", member names, "active … ago".
- **Replay**: overlay with the board's draft replay (`GET /investigations/:id/replay`), subtitle "Draft replay of the board as it stands · <workspace>".
- **Mind map** (hidden when the board has no workspace): a link to `/w/<workspace id>/mindmap`, the team's mind map, read-only.
- **Merge as duplicate** (hidden when the board is already merged) → Merge dialog.
- Stream: the current hypothesis first ("Hypothesis <text>", when there is one), then cards oldest first, scrolled to the newest on load and kept at the bottom when you are near it. A card edited since it was posted shows **edited**, which opens its **Edit history** (Part 9). Each non-system card has a reply button (title "Reply in thread") while the board is open or draft. If the cards fail to load: "Could not load the board's cards" with **Try again**; an empty board says "The board is empty".
- Note composer (shown only while the board is not closed or merged):
  - Placeholder "Post a note as {intel_cell}: a question, a pivot, context (Ctrl+Enter to post)".
  - When replying: "Replying to <name>: <excerpt>" with a cancel (X) button. Choosing reply focuses the box.
  - **Canned questions** menu, over the page (7, Dialogs and drawers: Menu), so it opens above the button when there is no room below: header "Insert", one entry per canned question (appended on a new line), or "No canned questions yet (Libraries)." A spinner while they load; if they fail, "Could not load the canned questions" with the error and **Try again**.
  - Anchor select (only when the board has TTP reports): **Not on a report** or **On <key>**. The choice stays after posting.
  - `{intel_cell}` badge; **Post** (disabled when empty). Ctrl+Enter or Cmd+Enter also posts.
  - Posts `/intel/investigations/:id/cards` as an Intel card. Toast "Posted to the board as {intel_cell}". The reply target clears, and so does the posted text (anything typed after **Post** while it was posting stays in the box).
- Side tabs, which keep to the pane's width as an investigation's do, the rest under **More** (Side pane tabs) (each list shows a spinner while it loads, and on failure an error panel with **Try again**: "Could not load the TTP reports", "Could not load the events", "Could not load the observables", "Could not load the evidence"):
  - **TTP reports** (count): key, title link to `/t/:id`, status pill, technique, actor, compact completeness. Empty "No TTP reports on this board yet".
  - **Events**: every event with confidence and author ("system" when none) and time. Empty "No events".
  - **Observables**: pills (click opens the Observable dialog), IOC state, mark, named system ("names <label>"), "on n other boards". Empty "No observables tagged".
    - "on 1 other board" is a link to that board's reader (`/b/:id`; name "on 1 other board: open #n {title}").
    - "on n other boards" is a button ("on n other boards: choose one to open") that opens a menu over the page (the table doesn't clip it): each board a link to its reader, "#n {title}" with its status badge, at most 20 (open boards first, then the most recently active), then **and N more: see the observable** when the count is larger, which opens the Observable dialog (it lists every board with the value).
  - **Evidence**: thumbnails (open in a new tab; none for tombstoned items), caption (or file name, or "Pasted excerpt"), evidence-type badge, **management-visible** badge, text excerpt (400 chars), "sha256" and the hash's first 16 characters, size, uploader, time, a "tombstoned" marker, **Download** for non-image items that are not tombstoned. Empty "No evidence".
  - **Actions** (count of raised/endorsed/approved): status badge, **urgent** badge, action and target, "raised … by … · routed to …", and **Endorse or return →** (link to `/actions`) for raised ones. Empty "No action requests from this board". A spinner while they load; if they fail, "Could not load the action requests" with the error and **Try again**.
  - **Summary**: **Technical summary** ("No summary yet." when empty), **Summary for {Management}** ("Not written."), **Team assessment** (with confidence badge; "Not written."), **Links** (count badge; each with its relation badge, the linked board link and the link's note; "No linked boards."), **Origin** (origin and its detail), **Adjacent boards** ("n in the same {workspace}", lower case).
- Merge dialog, title "Merge as a duplicate":
  - Text: "#n is marked a duplicate of the board you pick. Its cards, evidence, events, observables, TTP reports, and requests move to the surviving board; nothing is deleted."
  - **Surviving board (same workspace)** select ("Choose…" until one is picked): other non-merged boards in the same workspace, any status, "#n title (status)". If the boards fail to load, "Could not load the workspace's boards" with the error and **Try again** in its place.
  - **Note (optional)**.
  - **Cancel**, **Merge into selected** (danger; disabled until a board is chosen). Toast "Merged; cards, evidence, and TTP reports moved to the surviving board", then goes to the survivor.
  - A closed survivor is allowed: the merge goes ahead and is recorded on its stream (2.1).
  - Errors (red toast, dialog stays open): 409 "This board is already merged"; 409 "Someone else merged one of these boards at the same moment; reload them and try again"; 422 "The board to keep was merged into this one, so this one cannot go into it"; 422 "Boards must be different and in the same workspace".

**States:**
- Spinner; "Investigation not found" plus error text for a 404. Any other failure: "Could not load this investigation" with the error and **Try again**.
- Merged board: callout "Merged into another investigation." (link to the survivor). No composer, no reply buttons, no merge button.
- Closed board: no composer and no reply buttons; merge still offered.

**Live updates:** subscribes to `inv:<id>`; every board query refreshes.

<!-- src: intel/BoardReader.tsx, intel/boards/, intel/common/stream/, shared/board/CardView.tsx, shared/board/EditedLabel.tsx, shared/board/OtherBoards.tsx, reports/routes/intel_boards.py:26-69, boards/guards.py:41-48, boards/merge.py:78-132 -->

### Team mind map (`/w/:wsId/mindmap`)

**Who:** analysts and leads; no differences.

**Purpose:** read a team's mind map (its link chart, `GET /workspaces/:id/chart`) as the team sees it, and name or edit its campaigns (2.15). The way in is **Mind map** in the board reader's header.

**Layout:** a header with Back, the title "Mind map · <team>", and the subtitle "The team's mind map as the team sees it: its campaigns, the boards that connect, and the observables that join them. Name a group as a campaign, or write its theory; the team sees who did." Then three sections in order, each left out when it is empty:
- **Campaigns:** one panel per named group, with the name, a confidence badge, **open** or **closed**, and "Suspected actor: <name>". Then "What the team thinks is happening · The team's theory | Drafted from the boards | Outline from the boards" and the theory, or nothing when there is no theory or a draft is being written.
- **Connected groups:** one "Unnamed group" panel per group the team has not named.
- **Boards on their own.**

Each group panel shows "n boards" and two lists: **Boards**, and **Joined by** ("<type>: <value>" for each joining observable, or "Links set by people").

**Interactions:**
- Back button: browser back.
- Each board is "#n title" (link to `/b/:id`), with a **closed** badge for a closed board. Under it is one line per link people set to another of the team's boards: "same campaign as #n" or "related to #n" (link to `/b/:id`), then ": <note>".
- A named group shows "Named by {name} ({the team | {intel_cell}})" and "· theory by …" when someone wrote the theory by hand, with **Edit the campaign** and **Forget the name…**; an unnamed one offers **Name it as a campaign**. The form: **Campaign name** (required), **Confidence** (suspected, likely, confirmed), **Suspected actor** (**No suspected actor** or a curated actor), **State** (open or closed, for a named one), **Theory (optional): what you think is happening**, the line "The team sees on its mind map that the {intel_cell} named it, or wrote the theory.", **Name the campaign** / **Save** and **Cancel**. Naming posts the group's boards with the theory in one request (so a retry never names the group twice); saving sends only what changed, and emptying the theory takes it back to the assistant's draft (`theory_mode: ai`). The actor list holds the curated actors, the team's own proposals and the campaign's current actor. A theory the cell wrote reads "What the team thinks is happening · The {intel_cell}'s theory". Toasts "Campaign named", "Campaign saved"; a refusal is a red toast and the form stays. **Forget the name…** asks "Forget "{name}"?" ("The boards stay connected on the team's mind map as an unnamed group. The theory and the campaign's questions are removed.") with **Forget it** (danger); toast "Campaign forgotten". If forgetting fails, the error is a red toast and the dialog closes.
- Nothing else changes here: no dragging, pins, suggestions or "as of" (the API refuses Intel's writes on positions and suggestions with 403 or 404).

The page also follows the team's own updates (`ws:<id>`), so a group the team names meanwhile shows named at once.

**States:** spinner; "Mind map not found" plus the error text for a 404; any other failure: "Could not load the mind map" with the error and **Try again**; "No {investigations} yet" (lower case) with "The team's boards, and what connects them, appear here once it opens some." when the team has no boards.

**Live updates:** refreshes on `intel` topic messages.

<!-- src: intel/MindMap.tsx, intel/mindmap/, intel/boards/ReaderHeader.tsx; backend linkchart/router.py (get_chart, get_campaign, create_campaign, patch_campaign, delete_campaign) -->

### Threat actors (`/actors`)

**Who:** analysts and leads; no differences.

**Purpose:** the organization's actor catalog and the team proposals waiting to be curated or merged.

**Layout:** title **Threat actors**, subtitle "The organization's actor catalog. Teams attribute TTP reports to these, or propose new actors that only their {workspace} (lower case) and the {intel_cell} see until you curate them."; **New actor** button; filter row; table.

**Interactions:**
- **New actor** → Actor form dialog (create). On success goes to the new actor's page.
- Segment **All (n)**, **Catalog (n)**, **Proposed (n)**. Writes `?show=curated|proposed` (All clears it).
- Search box "Name, alias, ATT&CK group" (client-side).
- Table: **Actor** (actor badge, click → `/actors/:id`; "aka …"; "proposed by <workspace>" for proposals, "a team" when the name is unknown; description), **Kind** ("default" for the default actor, otherwise named/cluster; ATT&CK group ID), **Reports**, **Accepted**, **With {management}**, **Updated** ("… ago"), actions.
  - Counts are live TTP reports by their current actor (withdrawn excluded): **Accepted** counts `accepted` reports, **With {management}** counts `with_management` ones.
  - A `?show=` value other than `curated` or `proposed` matches no actor.
- **Curate** (proposals only; hover "Accept the proposal into the catalog; every team can then attribute to it"): `PATCH /threat-actors/:id {curation: "curated"}`. Toast "<name> is now in the catalog".
- **Merge…** (not on the default actor) → Merge actor dialog.

**States:** spinner; an error panel "Could not load the threat actors" with **Try again** if the list fails; empty "No actors match".

**Live updates:** refreshes on `intel` topic messages (actor changes themselves publish nothing; the page invalidates its own data after each action).

<!-- src: intel/Actors.tsx (Actors), intel/actors/ActorCatalogTable.tsx, intel/actors/CurateButton.tsx, intel/actors/ActorFormModal.tsx, intel/actors/MergeActorModal.tsx, ttp/actors.py (report_counts), ttp/routes/actors.py:39-121 -->

### Actor page (`/actors/:id`)

**Who:** analysts and leads. Differences: **Publish…** on the Brief tab is lead only; analysts see "Only the {intel_cell} lead publishes briefs to {management}."

**Purpose:** one actor: its reports, its live brief and published briefs, and its replay.

**Layout:** back link **Threat actors**; title with colour dot, name, and "proposed by <workspace>" badge; subtitle (the kind, "Named actor", "Activity cluster", or "Default actor for unattributed activity"; then "· <ATT&CK group>", "· aka …", "· updated … ago"); buttons; description; four stat tiles (**TTP reports**, **Accepted**, **With {management}**, **Blue systems touched**); tabs **Overview**, **Brief**, **Published briefs** (count), **Replay**.

**Interactions (header):**
- **Curate** (proposals only), as on the list.
- **Edit** → Actor form dialog (edit).
- **Merge…** (not the default actor) → Merge actor dialog; on success goes to the surviving actor.

**Interactions (Overview tab):**
- Summary of accepted versions: **Techniques (accepted)** (ID, name, tactics, report count), **Where** (workspaces and report counts), "Systems: …", first and last seen.
- **TTP reports** panel (count badge; "Live reports attributed to this actor (and actors merged into it), by first seen"):
  - Row checkbox (disabled for withdrawn) and a header checkbox "Select every report".
  - **Move n to another actor…** (shown when there are rows; disabled until something is selected; hover "Some of these belong to another actor") → Re-attribute dialog for the selected reports. Selection clears afterwards. A selected report that has left this actor since (someone moved it) no longer counts.
  - Columns **Report** (link to `/t/:id`), **Technique**, **Status**, **Workspace**, **First seen**, **Completeness**.
  - Empty "No TTP reports attributed yet".

**Interactions (Brief tab):**
- **Brief** text area (hint "What {management} should know about this actor: who they target, how they operate, what to expect next. Plain language.").
- **TLP** select (no "Not set"; default AMBER).
- "Saved … ago" or "Not saved yet".
- **Save** / **Saved**: disabled without changes. `PUT /intel/threat-actors/:id/brief`. Toast "Brief saved". Any Intel member can save.
- **Publish…** (lead; disabled when the text is empty): saves first if needed, then opens the Publish brief dialog. **Save** and **Publish…** run one at a time: while either is in flight, both are disabled.
- Side panel **What a published brief carries** ("The brief text, its TLP, a change note, and a snapshot of every version for this actor at or below that TLP: techniques, systems, and the actor replay. {management} acknowledges each published brief."), the latest published version ("Latest: vN <TLP> … ago by …" and change note, or "Never published."), and the summary.
- Unsaved edits survive live refreshes; the text or TLP without an unsaved edit takes the fresh value.

**Publish brief dialog** ("Publish the <name> brief"):
- Text: "Publishing freezes the brief at <TLP> with the actor's versions at or below that marking. {management} cleared for it is asked to acknowledge. Published briefs are immutable; publish again to update."
- **Share it with the {workspaces} too** (unticked by default), with "They read its text and the techniques it covers, never the reports or which {workspaces} they came from. Leave it off when the text names a {workspace} or is for {management} alone."
- **Change note** (prefilled "First brief." when nothing was published yet; placeholder "What is new in this brief").
- **Cancel**, **Publish vN** (disabled without a note). Toast "Brief vN published to {management}", plus " and the {workspaces}" (lower case) when shared; switches to **Published briefs**. A refusal is a red toast and the dialog stays.
- Server: lead only (403 "Only the Intel lead publishes actor briefs"); 422 "Write the brief before publishing it", "Write the change note", "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED". The version includes the actor's accepted versions at or below the TLP, and a frozen actor replay. Webhook `actor_brief.published`; SSE to `mgmt` and `intel`, and to every {workspace} when shared.

**Interactions (Published briefs tab):**
- Table **Version**, **TLP**, **Change note** (plus "n moved: <keys> now belong(s) to <actor>" when included reports have since been re-attributed), **Reports**, **Published** (time and publisher), **Open**.
- **Open** → Brief version dialog (spinner while it loads; "Could not load the brief" with **Try again** if it fails): title "<actor> brief vN"; TLP, "published <time> by <name> · n reports"; **Replay as published** (actor replay overlay); change note; a warning when reports moved ("Since this brief was published, n of its reports moved to another actor: … Publish a new brief to bring {management} up to date."); the brief text; the summary; **Versions in this brief** (key, link to `/versions/:vid` that also closes the dialog, state).
- Empty "No published briefs yet".

**Interactions (Replay tab):**
- **Include versions awaiting a decision** checkbox (adds pending versions; refetches).
- Mode text: "One player across the common operating picture (shared network)." or "One player per enclave (separate enclaves): n enclave(s)."
- **Full screen** (disabled when there are no steps) → actor replay overlay.
- Inline player, subtitled "Across the common operating picture", or the enclave's name ("<name> · enclave i of n" when there are several). For separate enclaves with more than one enclave, a tab per enclave with its step count. Empty: "Nothing to replay. No accepted reports for this actor yet."
- Loading "Compiling replay…"; error "Could not load the replay" with the error and **Try again**.

**States:** spinner; "Actor not found" plus error text for a 404; any other failure: "Could not load this actor" with the error and **Try again**. Merged actors resolve to the survivor.

**Live updates:** actor data refreshes on `intel` topic messages (brief publishing publishes on `intel`).

<!-- src: intel/ActorPage.tsx, intel/actors/ActorHeader.tsx, intel/actors/ActorOverview.tsx, intel/actors/SummaryView.tsx, intel/actors/BriefEditor.tsx, intel/actors/PublishBriefModal.tsx, intel/actors/PublishedBriefs.tsx, intel/actors/MovedNote.tsx, intel/actors/BriefVersionModal.tsx, intel/actors/ActorReplayTab.tsx, shared/replay/ActorReplayView.tsx, ttp/routes/actors.py:82-148, ttp/routes/briefs.py, ttp/actor_page.py, ttp/briefs.py (publish_brief) -->

### IOCs (`/iocs`)

**Who:** analysts and leads; no differences.

**Purpose:** vet the indicators hunters flagged: confirm or reject them.

**Layout:** title **IOCs**, subtitle "Hunters flag indicators on their boards; the {intel_cell} confirms or rejects them. Confirmed IOCs are the only observables released in {bulletins} (lower case), and vetted IPs and domains feed the COP's red-infrastructure layer."; tabs; filter row; table.

**Interactions:**
- Tabs **Awaiting confirmation** (candidates; default), **Confirmed**, **Rejected**, each with a count. Unassessed observables are not listed. The counts come from one list of all three states (`GET /intel/iocs?state=candidate,yes,no`), which stops at 1000 rows like the tabs' own lists.
- Workspace select **All {workspaces}**; type select **Any type** (types present in the current tab, and the type chosen even when the tab has none of it, so the filter never applies unseen); search box "Value or note". All client-side. If the {workspaces} fail to load, a load error with **Try again** replaces the workspace select.
- Table **Indicator** (pill, click → Observable dialog; the IOC note below), **Type** (with subtype), **{workspace}**, **Boards** (number of boards tagging it), **Decision** ("{intel_cell}", "flagged by the team", or "—"), **First seen** ("… ago", full time on hover), actions.
- **Where seen** → Observable dialog.
- IOC decision buttons with labels: **Confirm** (hidden when already confirmed; primary for candidates), **Reject** (hidden when rejected), **Clear** (hidden when unassessed). See IOC decision dialog. The confirm/reject note is prefilled with the existing note.
- After a decision, the list and counts reload; the row moves to its new tab.

**States:** spinner; an error panel "Could not load the IOCs" with **Try again** if the list fails; empty "No IOC candidates waiting" (candidates tab) or "None here". At most 1000 rows, most recent decisions first.

**Live updates:** IOC decisions publish on `intel`, so the lists refresh for everyone.

<!-- src: intel/Iocs.tsx, intel/iocs/IocTable.tsx, intel/iocs/data.ts, intel/common/IocDecision.tsx, observables/routes/observable.py:81-91, observables/routes/intel.py:25-48, observables/service.py:369-440 -->

### Overlaps (`/overlaps`)

**Who:** analysts and leads; no differences.

**Purpose:** values on boards in two or more workspaces, which only Intel can see, and passing them on without naming the other team.

**Layout:** title **Overlaps**, subtitle "The same system identifier or IOC on boards in more than one {workspace} (lower case). Teams never see each other's boards; pass an overlap on with a note that does not name the other team."; filter row; one card per overlap.

**Interactions:**
- Segment **All (n)** / **IOCs (n)** (IOC means confirmed or candidate in any workspace).
- Search box "Value" (client-side).
- Card: type badge, value, **IOC** badge, "in n {workspaces}", and **Post a note to these boards**. Below, one column per workspace listing its boards (links to `/b/:id`).
- **Post a note to these boards** → Pass-on dialog, title "Pass on <value>":
  - **Note** prefilled with "{intel_cell}: <value> (<type label, lower case>) has also been seen elsewhere in the organization[ and is tracked as an IOC]. Treat activity involving it as possibly linked, and tell us what you find." Hint: "Posted as an Intel card on each selected board. Each team sees only its own board."
  - Warning when the text contains a workspace name: "The note names a team. Teams never see each other's work; remove the name unless that is intended."
  - Board checklist (all selected by default), each with the workspace name.
  - **Cancel**, **Post to n board(s)** (disabled with no boards or empty text). Posts one Intel card per selected board, in sequence.
  - All succeed: toast "Note posted to n board(s)" and the dialog closes. Some fail (for example a closed board): red toast "Posted to n board(s); failed on #n title, …", a red callout "Not posted to n board(s); they stay selected so you can try again. Boards marked "posted" already have the note.", and the dialog stays open. The boards that got the note are deselected, marked **posted**, and can't be selected again; each failed board shows "Failed: <reason>" and stays selected, so **Post to n board(s)** retries only the failures and never posts twice.

**Rules (server):** an overlap is an `ip`, `host`, or `domain` value, or any IOC/candidate, present in at least two workspaces and on a non-merged board in at least two of them. Values marked common are excluded. At most 200, sorted by number of workspaces, IOCs first.

**States:** spinner; an error panel "Could not load the overlaps" with **Try again** if the list fails; empty "No overlaps across teams. Values imported from the COP by every team do not count; two teams must have them on a board."

**Live updates:** refreshes on `intel` topic messages.

<!-- src: intel/Overlaps.tsx, intel/overlaps/OverlapCard.tsx, intel/overlaps/NoteModal.tsx, observables/routes/intel.py (intel_overlaps), boards/adjacency.py (overlaps_across_workspaces), reports/routes/intel_boards.py:45-69 -->

### COP (`/cop`, `/cop?tab=systems|links|releases`)

**Who:** analysts and leads. Differences: **New release** (header) and **Release the COP** (empty Releases tab) are lead only; analysts see "The {intel_cell} lead releases the COP." Everything else is open to analysts.

**Purpose:** the Intel cell's common operating picture: build it, curate its systems, link team systems into it, and release it to teams.

**Layout:** title **Common operating picture**, subtitle "What the {intel_cell} knows about the whole exercise network, built from a CMDB, curated from the teams' discoveries, and released to {workspaces} (lower case) by layer."; header buttons; a network-model callout (once the map has loaded); a **Diagram uploads** panel (when this browser has pending diagram uploads); tabs **Map**, **COP systems** (count), **Link candidates** (count), **Releases**. The tab is kept in `?tab=`.

**Interactions (header):**
- **Build from a CSV or diagram** → Build dialog.
- **New release** (lead) → Release dialog.
- Network-model callout: **Separate enclaves.** "Each team defends its own copy of the network…" or **Shared network.** "Every team looks at the same machines…".

**Build dialog** ("Build the COP"):
- Explains that a CSV asset list is applied immediately and a diagram (PNG, JPG, or PDF) is read by the map agent and reviewed first ("This needs the organization's model policy to be on."). Shows a column help table (hostname | host | name; ip | ip_address | address; subnet | cidr | network; role | function | type; owner, criticality, notes, kind; runs_on | hypervisor | parent) and a CSV example.
- **CSV asset list or network diagram** file input (accepts .csv, .txt, PNG, JPEG, PDF).
- **Cancel**, **Build** (disabled without a file). After a CSV: a success callout "Added n new COP systems, n subnets, and n links. Existing systems matched by hostname or IP were updated." (singular for one), **Build** goes away and **Cancel** becomes **Done**.
- Under the `cloud` model policy, **Build** with a diagram (any file not named `.csv` or `.txt` and not typed `text/csv` or `text/plain`) first opens the cloud warning, **Send this diagram to a cloud model?**, as on the Environment page (Part 8); **Cancel** uploads nothing, **Send it** builds. A CSV, and a diagram under the `local` or `off` policy, go without it.
- After a diagram: the upload is added to the top of **Diagram uploads**, the dialog closes, and the toast says "Diagram uploaded; the map agent is reading it. Review the proposal before anything enters the COP." If the upload failed at once (model policy off), a red toast with the error ("The diagram could not be read" when there is none). An upload whose proposal is already ready opens the Diagram review dialog.
- Errors (red toast): 413 "Files are limited to 25 MB" (the upload limit, 25 MB by default); 422 "Diagrams are PNG, JPG, or PDF; asset lists are CSV"; 422 "The CSV has no header row".

**Diagram uploads panel** ("Proposals wait here until you accept or discard them"):
- One row per upload remembered in this browser (`localStorage` key `intel.cop.uploads`, newest first): filename, status badge (**uploaded** and **reading** with a spinner, **ready to review**, **failed**), "uploaded … ago", then the error, the proposal summary ("Proposal ready" without one), or "The map agent is reading the diagram; this page checks every few seconds." A row shows "Loading upload…" with a spinner until its upload loads.
- **Review** (ready) → Diagram review dialog.
- **Try again** (failed): `POST /environment/uploads/:id/build-map` (under the `cloud` model policy, after the cloud warning); a red toast if it fails again.
- X ("Remove from this list (the upload is kept)") forgets the row locally.
- Rows remove themselves when the upload is accepted, discarded, or gone (404).
- A row whose upload fails to load for another reason reads "Could not load an upload: <error>" with **Try again** (reloads it) and X ("Forget this upload").
- Polls each working upload every 3 s.

**Diagram review dialog** ("Diagram: <filename>"; "Diagram proposal" until the upload loads):
- Spinner while the upload loads; "Could not load the upload" with the error and **Try again** if it fails.
- While working: "The map agent is reading the diagram. A small one takes about a minute, a large one a few; you can close this and come back." Failed: the error ("The diagram could not be read." without one). Finished: "This upload was <status>; there is nothing left to review."
- When ready: "The map agent proposes <summary>." Then three editable sections:
  - **Systems (n)** table: **Hostname**, **IP**, **Kind** (host, vm, container, network device, service, unknown; disabled for rows that match an existing COP system, hover "An existing COP system keeps its kind"), **Role**, **Subnet** ("(by IP)" or a proposed subnet), **Runs on** ("(none)" or another proposed host), **Band** (badge only: the agent's band, or "kept" for matched rows), remove. A matched row says "updates COP system <label>". Renaming a host updates links and "runs on" that named it. Removing a host removes its links and clears "runs on" references. With every system removed: "No systems left in the proposal".
  - **Subnets (n)**: **CIDR**, editable **Name**, **Systems** count, remove (clears the subnet on hosts). Empty "No subnets proposed; systems are placed in existing COP subnets by IP."
  - **Links (n)**: "from → to" with remove. Empty "No links proposed."
- Footer: "Nothing enters the COP until you accept. New systems take the band shown (outside infrastructure goes to the red and grey layer); change it afterwards under COP systems."; **Close**; **Discard** (danger) → confirm "Discard this proposal?" / "Nothing from the diagram enters the COP. Upload it again to get a new proposal." / **Discard**, toast "Proposal discarded"; **Accept n system(s)** (disabled at 0), toast "Accepted into the COP: n new systems, n subnets, n links". On accept error the upload reloads. Discard and Accept run one at a time: while one is in flight, both buttons are disabled.

**Interactions (Map tab):**
- Layer checkboxes: **Baseline (the defended network)**, **Red infrastructure (vetted IOCs)**, **Actor TTPs (accepted reports)**. Unchecking hides those nodes or lines.
- Actor select **All actors (n lines)** or one actor (disabled when Actor TTPs is off).
- Search box "Find a system": highlights systems whose label, role, or identifier matches, and zooms to fit them.
- Canvas: drawn like the network map (8, Network map), with the same layout in a world that grows with the COP: red, grey and blue columns, a COP system with a COP subnet in that subnet's tile ("{name} · {CIDR}") in its own band's column. Mouse wheel zooms (with the network map's limits and labels), drag pans, and a double-click on the background zooms a step in about the pointer (Shift: out), as on the network map; hover shows a tooltip; click a system to select it; click the background to clear. Systems are focusable; Enter or Space selects. Buttons **Zoom in**, **Zoom out**, **Fit** (the whole COP).
- Side panel with a selected system: pill, layer badge ("red infrastructure" or "baseline"), state badge when not untouched (contained = green, compromised/touched = red), **Device**, **Kind**, then **Role**, **Owner**, **Criticality** and **Zone** when set, **Identifiers** ("—" when none), **Linked team systems** ("label · workspace" or "Not linked to any team system."; a spinner while the COP systems load), **Edit** → COP system dialog.
- Side panel with nothing selected: **Legend**, "n COP systems · n accepted TTP lines. Lines are coloured by actor and never name the reporting team." (the line count follows the actor filter), one row per actor (colour dot, name button that toggles the actor filter, line count), or "No accepted TTP reports land on COP systems yet. Reports appear here once their systems are linked to the COP and Management accepts them." (the word "Management" is fixed, not the {management} label), and "Click a system for details."
- Device key strip under the map.
- Empty overlay: "The COP is empty. Build it from a CMDB CSV, or promote team discoveries from Link candidates."
- State rules: a system is "contained" if any linked team system recorded containment; otherwise touched by an accepted TTP line it is "compromised" (blue) or "touched" (other bands).

**Interactions (COP systems tab):**
- Filters: layer **Every layer** / **Baseline** / **Red infrastructure**; band **Any band** / **Blue** / **Grey** / **Red**; search "Label, role, identifier" (it also matches the zone and the owner). All client-side.
- **New COP system** → COP system dialog (create).
- Table **System** (pill, zone), **Device** (icon and name; the kind below when not a host), **Role** (criticality), **Layer** ("baseline" or "red infra"; the source below: manual, cmdb, map_agent, promoted, ioc), **Identifiers** ("—" when none), **Linked team systems** (each "label · workspace" with an Unlink icon; "none"), and Edit (pencil) / Retire (trash) icons.
- Unlink → confirm "Unlink <label>?" / "<workspace>'s system stays on its map but no longer maps to the COP system; its accepted reports leave the COP lines." / **Unlink**. Toast "Unlinked".
- Retire → confirm "Retire <label>?" / "It leaves the COP and future releases. Team systems stay on their maps; links to it are ignored." / **Retire** (danger). Toast "<label> retired". There is no un-retire control.
- Empty "No COP systems match".

**COP system dialog** ("New COP system" / "Edit <label>"):
- **Label**, **Kind**, **Device** ("Automatic: <inferred>" or a device type; hint "What the map draws."), **Band** (**Blue (defended)**, **Grey (third party)**, **Red (adversary)**), **Layer** (**Baseline**, **Red infrastructure**), **Role** (placeholder "Domain controller"), **Owner**, **Criticality** (placeholder "critical, high, …"), **Zone**.
- **Identifiers**: on edit, the existing identifiers are listed read-only (hint "Add identifiers; existing ones stay. An identifier names at most one COP system."); on create, one empty host row (hint "Hostname, IP, domain, MAC: how teams' systems are matched to this one."). Each row: type select (identifying types), value, remove. **Add identifier** adds an IP row. An IP identifier must be an address or a CIDR range, as for observables (4.3): otherwise the save is refused with 422 "<value> is not an IPv4 or IPv6 address, or a CIDR range" and nothing changes. A reviewed diagram's malformed address names nothing, and a red-infrastructure release skips a vetted IOC stored before IPs were validated.
- **Cancel**, **Add** / **Save** (disabled with no label and no identifier value). Toast "COP system added" / "COP system updated".
- Errors: 409 "<value> already names <label> in the COP"; 422 "That is not a device type BlueMeld knows; pick one from the list", "Name it or give an identifier".

**Interactions (Link candidates tab):**
- Intro: "Linking says a team's system is the same real machine as the COP system." (shared network) or "…that team's copy of the COP system in its own enclave." (separate enclaves), plus "Teams never see each other's systems through a link."
- **Matches an existing COP system** (count): **Team system**, **Workspace**, **COP system**, **Matched on**, **Link** (primary). Toast "Linked to the COP". The COP system gains the team system's identifiers.
- **Seen by several teams, not in the COP** (count; "Promote to create a COP system from the first team's system and link the others"): **Identifier**, **Team systems**, **Promote to the COP**. Creates the COP system from the first team's system (red/grey bands go to the red-infrastructure layer) and links the others in one call. Toast "<value> is now a COP system, linked in n {workspace|workspaces}", where n counts distinct workspaces (not team systems; one team can have several systems with the value).
- Each row's **Link** or **Promote to the COP** spins while its request is in flight and can't be sent again until it ends; other rows stay usable.
- Empty: "Nothing to link. Every team system that matches a COP identifier is linked, and no value is shared by two teams' unlinked systems." At most 300 candidates.

**Interactions (Releases tab):**
- Table, newest first: **Release** ("#n title", note), **TLP**, **Layers** ("baseline", "red infra", "actor TTPs"), **Contents** ("n systems · n subnets", plus " · n TTP lines" when there are any), **Delivered to** ("{management} only", or each workspace with **imported** / **not imported**), **Published**, **Details**.
- **Details** → release dialog "Release #n: <title>": TLP, publish time, "layers: …", note, tiles **Systems**, **Subnets**, **Actor TTP lines**, **Links and trusts**, **Delivered to** (each workspace with "imported <time>" or "not imported yet"; for a {management}-only release, "{management} only; no team received it."), and the systems grouped as "blue space (n)", "grey space (n)", "red space (n)" (an empty band is left out).
- Empty: "No releases yet" with **Release the COP** (lead) or "The {intel_cell} lead releases the COP."

**Release dialog** ("Release the COP"; lead):
- Text: "A release freezes the chosen layers of the COP. Each team gets it in its map with a diff and imports what it wants; nothing changes on a team's map until it imports."
- **Title** (placeholder "COP vN (default)"), **Note to the teams**, **TLP** (default AMBER, no "Not set"), **Layers** (Baseline checked by default; hint "Red infrastructure first adds a COP system for every vetted IP and domain IOC. Actor TTPs are accepted reports drawn on COP systems, without the reporting team."), **Release to**: **{management} only (no team receives it)** checkbox, otherwise a checkbox per workspace (all checked once workspaces load; a spinner while they load; if they fail, "Could not load the {workspaces}" with **Try again** in their place, and **Publish release** waits for a team or {management} only).
- **Cancel**, **Publish release** (disabled with no layers, or with no workspaces when not {management}-only). Toast "Release #n published"; switches to the Releases tab.
- Server: lead only (403 "Only the Intel lead releases the COP"); 422 for unknown layers, TLP, or workspace, or "Pick the workspaces to release to, or release to Management only". Webhook `cop.released`; SSE to each workspace, `mgmt`, and `intel`.

**States:** spinners per tab; an error panel with the server's message and **Try again** on each tab when its list fails: "Could not load the COP" (map), "Could not load the COP systems", "Could not load the link candidates", "Could not load the COP releases"; the picked system's panel shows "Could not load the COP systems" in place of its linked team systems; release dialog "Could not load the release" with **Try again**.

**Live updates:** COP queries refresh on `intel` messages (published by system edits, links, builds, releases, and map-agent completion). Creating a COP system or unlinking does not publish; other Intel users see those changes on their next refetch.

<!-- src: intel/Cop.tsx, intel/cop/, shared/map/NetworkCanvas.ts, shared/map/DeviceIcon.tsx, shared/map/DeviceLegend.tsx, shared/map/cloudDiagram.tsx, cop/router.py, cop/curation.py, cop/identifiers.py, cop/build.py, cop/picture.py (cop_nodes, live_map), cop/releases.py, environment/map_layout.py (column_layout), environment/uploads.py, environment/routes/uploads.py -->

### Versions (`/versions`)

**Who:** analysts and leads. **Recall** is lead only.

**Purpose:** immutable snapshots forwarded to {management}, by state.

**Layout:** title **Versions**, subtitle "Immutable snapshots of TTP reports forwarded to {management}. Recall one that needs correction; {management} is notified with your reason." Tabs, filter row, table.

**Interactions:**
- Tabs **Awaiting {management}** (default), **Accepted**, **Returned**, **Recalled**, **All**, each with a count (counts follow the filters). The list (`GET /versions`) is newest first, at most 1000; superseded versions never appear.
- Workspace select and actor select **Any actor** (server-side filters). If the {workspaces} or the actors fail to load, a load error with **Try again** replaces that select.
- Table **Version** (key, title, **vN**, link to `/versions/:vid`; change note), **Technique**, **Actor** (with confidence), **{workspace}**, **TLP**, **State**, **Created** ("… ago" and author), **Decision** ("Accepted … ago" and who; "Returned … ago: feedback"; "Recalled: reason"), and actions:
  - Replay icon → replay overlay (title "<title> · vN", subtitle: the workspace name).
  - **Export** → Export dialog.
  - **Recall** (lead; pending or accepted) → Recall dialog.
- Intel sees every version regardless of the user's TLP clearance.

**States:** spinner; an error panel "Could not load the versions" with **Try again** if the list fails; empty "No versions in this state".

**Live updates:** refreshes on `intel` messages.

<!-- src: intel/Versions.tsx (Versions), intel/versions/VersionsTable.tsx, reports/routes/versions.py:30-53 -->

### Version detail (`/versions/:vid`)

**Who:** analysts and leads. **Recall** is lead only.

**Purpose:** one version as {management} sees it, with its history and {management}'s comments.

**Layout:** back link **Versions**; title with key, title, and "vN"; subtitle with state, TLP, "<workspace> · forwarded <time> by <name>", and "not the current version" when it is not current. Buttons: **Open the live report** (→ `/t/:ttp_report_id`), **Replay**, **Export**, **Recall** (lead, pending or accepted; danger). Main panel: callout "As {management} sees it: only released evidence, no raw evidence text." and the report rendered for {management} (only released evidence is listed and downloadable; the actor badge opens `/actors/:id`, an investigation `/b/:id`). **Replay** opens the version's replay overlay, subtitled "As {management} sees it". Side panels: **This version** (Change note, Report status, Accepted, Returned with feedback and questions, Recalled), **History** (every version of the report that isn't superseded, with state and time; links to the others), **{management} comments (n)** (the Intel and {management} comments on the report, or "No comments on this version.").

**Data:** `GET /versions/:vid` returns the version with `history`, `ttp_status`, `is_current`, `workspace_name` and `comments`, the same page context the {management} route returns (a {management} reader's history is limited to their clearance).

**States:** spinner; "Version not found" plus error text for a 404; any other failure: "Could not load this version" with the error and **Try again**. A render error shows the page error panel, not a blank app.

**Live updates:** the version is an `intel` query, so it refreshes on `intel` messages; a recall here refreshes every Intel query.

<!-- src: intel/VersionDetailPage.tsx, intel/versions/VersionHeader.tsx, intel/versions/VersionSidebar.tsx, intel/common/snapshot.ts, reports/routes/versions.py (version_detail), reports/portal.py (version_context) -->

### Action requests (`/actions`)

**Who:** analysts and leads; no differences.

**Purpose:** the fast lane: endorse, return for more evidence, or decline requests raised by teams.

**Layout:** title **Action requests**, subtitle "The fast lane: endorse, return for more evidence, or decline. Endorsed requests go to {management} for approval, then to the executor group." Tabs, then one card per request (urgent first, then oldest raised).

**Interactions:**
- Tabs **Awaiting endorsement** (count), **With {management}** (endorsed), **All**. The tab is kept in `?tab=endorsed|all` (none for Awaiting endorsement; switching tabs replaces the history entry), so links such as the Overview's endorsed tile open the right tab.
- Card:
  - For urgent requests that are raised, endorsed, or approved: a red **URGENT · raised … ago** pill before the status badge (it pulses unless reduced motion is on, like Management's and Gold's), and a solid red border with a soft red glow around the card.
  - Status badge, title "<action> on <target pill>".
  - Meta: platform, "routed to <executor group>", workspace, board link (`/b/:id`), and "the TTP report behind it" (`/t/:id`) when set.
  - Details: **Target** (pill, "<band> space" badge, role, identifiers, "Requested target: …" when it differs), **Scope**, **Approved scope**, **Justification** ("(none given)"), **Raised** (who and when; seconds on hover), **Intel note**, **Decision note**, **Outcome**.
  - **Evidence (n)**: images (click opens full size), text (first 1500 chars), or "tombstoned".
  - Side: **Endorse**, **Return for evidence**, **Decline** (only when raised), with **Approve now** (danger) above them on an urgent raised request for the Intel lead when the organization allows it (2.9); on a raised request the viewer raised or resubmitted, no buttons but "You raised this request: someone else decides on it." (unless the organization allows self-approval); **History** (action, by, time with seconds, note).
  - Details also show **Authority**, the sentence for whose authority an approval rested on, once approved by someone other than on their own.
- **Approve now** dialog, titled "Approve the urgent request now": the action, target and an **urgent** badge; "It goes straight to {group}, without waiting for {management}. Record whose word you are acting on; {management} sees the approval at once."; **On whose authority**: **{management}'s instruction** or **The customer's approval** (the only choice for an action that needs it), each with **Whose instruction** (or **Who at the customer approved it**), **How it was given** (a select), **When (empty for now)** and **Reference (optional)**; under **Scope**, **Approve as requested** (the requested scope shown beneath) or **Approve with a narrower scope**; **Note for the executor (optional)**. An empty **When** takes the server's clock. **Approve now** is disabled until whose word and how are given, and the reason shows as text beneath the form, which the button points to. While the dialog is open the request follows the list: one endorsed, returned or declined meanwhile shows "This request is no longer waiting for endorsement: it is now {status}. Approving it now will be refused." Toast "Approved; routed to {group}". A request one raised or resubmitted oneself is refused (409 "Someone else must decide on a request you raised") unless the organization allows self-approval; its card offers no decisions.
- Decision dialog (titles "Endorse the request", "Return for more evidence", "Decline the request"):
  - Summary line with action, target, role and band, and an **urgent** badge.
  - Help: endorse "Endorsement is a vetting step, not an approval: the request goes to {management} with your note and the evidence."; return "The team sees your note on the board and can resubmit with more evidence."; decline "The request stops here; the team sees your note on the board."
  - **What evidence is missing? (required)** for return, otherwise **Note (optional)**.
  - **Cancel**, **Endorse** / **Return** / **Decline** (danger). Return is disabled without a note.
  - Toasts "Endorsed; {management} has it", "Returned to the team", "Declined".
  - Each decision posts a system card on the board (a board closed since the request was raised records it too) and publishes to `intel`, `mgmt`, `gold`, and the board. Each sends its webhook, `action_request.endorsed`, `action_request.returned` or `action_request.declined` (flagged urgent when the request is).
  - Errors (red toast, dialog stays open): 409 "This action request is <status>, so that step is not open to it" if someone decided first; 422 "Say what evidence is missing"; 409 "Someone else must decide on a request you raised"; 409 "The board is closed" only when the board is merged.

**States:** spinner; an error panel "Could not load the action requests" with **Try again** if the list fails; empty "Nothing waiting for endorsement" (raised tab) or "No requests here".

**Live updates:** every action-request change publishes on `intel`.

<!-- src: intel/ActionRequests.tsx, intel/actions/ArCard.tsx, intel/actions/DecisionModal.tsx, intel/actions/ApproveNowDialog.tsx, shared/actions/ApprovalFields.tsx, shared/actions/AuthorityFields.tsx, actions/routes/requests.py:146-197, actions/decisions.py:34-108, actions/trail.py (status_card, notify), boards/cards.py (post_record) -->

### Questions (`/questions`)

**Who:** analysts and leads; no differences.

**Purpose:** questions teams asked the Fusion cell, every team's open questions, asking a team about one of its boards, and asking several teams (or all) one question.

**Layout:** title **Questions**, subtitle "Questions teams asked the {intel_cell}, and what teams are still trying to find out. Teams see only their own questions." A toggle button, an optional ask panel, two selects, then questions grouped by team.

**Interactions:**
- **Ask a team** / **Close** toggles the ask panel, with a switch **One team, about a board** (the default) or **Several teams, or all**:
  - Several teams: **Which {workspaces}** with **All {workspaces}** and one checkbox per team (hidden while All is ticked; no list, and no error, if the {workspaces} fail to load), the question box ("What should each team find out? Each answers for itself."), and **Ask all {workspaces}** or **Ask N {workspaces}** ("1 {workspace}" for one; the labels in lower case; disabled without a question or a team). Toast "Question sent to N {workspaces}"; the panel closes, the selects switch to **Every team's questions** and **All** (the questions are for the teams), and the list reloads.
  - One team: Team select "Choose a {workspace}…" (changing it clears the board and recipient).
  - Board select "About which board…" (disabled until a team is chosen; lists the team's boards with status `open`, not drafts).
  - Recipient select **Everyone on the team** or one team member (disabled until a team is chosen; Intel members are not offered).
  - If a select's list fails to load, its load error ("Could not load the {workspaces}", "Could not load the team's open boards", "Could not load the team's people") with **Try again** takes its place.
  - Question box (placeholder "What should the team find out?").
  - Both ways, a **Requirement** select (only while a requirement is open or answered): **Not under a requirement** (the default) or "N. {requirement}", filing the question (each team's, when several are asked) under it. A choice whose requirement closes meanwhile goes back to none.
  - **Send the question**: red toast "Pick a team and a board, and write the question" when incomplete. Success toast "Question sent to the team"; the panel closes and the list reloads.
- Whose select: **For the {intel_cell}** (default) or **Every team's questions**.
- Status select: **Open** (default), **Answered**, **Can't answer**, **All**. **All** sends an empty status (`status=`), which lists every status; left out, `GET /intel/questions` applies its default, `open`.
- The list (`GET /intel/questions`) is newest first, at most 500.
- Question card:
  - Status badge (**open**, **answered**, **can't answer**), anchor label (a button to `/b/:id` for board anchors, with the hover "Show it on the chart"; plain text for other anchors), "… ago", the text, "For the requirement N. {requirement}" when it is filed under one, "<cell> <name> asked · for <who>", and "· from the <key> review" when it came from a returned report.
  - Answered or can't-answer: the answer, attached evidence badges, and "<name> (<cell>) · … ago", plus **Reopen** (no toast).
  - Open: **Answer** opens a form with "What did you find?", **Mark answered**, **Can't answer**, **Cancel**. Empty text gives red toasts "Write the answer first" or "Say why it can't be answered". Toasts "Answered" / "Marked as can't answer". Intel cannot attach evidence here and has no **Remove** button.
- The questions asked of several teams at once are grouped by batch, under "Asked of N teams" (the whole batch, whichever of its questions the filters show; "1 team" for one), each card naming its team; the others by team.
- Empty: "No open questions for the {intel_cell}", "No questions for the {intel_cell}", or "No questions". If the list fails: an error panel "Could not load the questions" with **Try again**.

**Live updates:** the list refreshes on `intel` messages, which are published only for questions for the Fusion cell or asked by it. Team-to-team questions in **Every team's questions** update only on refetch.

<!-- src: intel/Questions.tsx, intel/questions/AskTeam.tsx, intel/data.ts (useQuestionList), shared/questions/QuestionCard.tsx, shared/questions/useQuestionActions.ts, shared/requirements/RequirementSelect.tsx, linkchart/router.py:320-474, linkchart/questions.py (announce) -->

### Requirements (`/requirements`)

**Who:** analysts and leads; {Management} has the same page (Part 11), where it adds requirements and decides the ones suggested.

**Purpose:** what {Management} needs to know about the incident, most important first (2.19): suggested, ordered, answered and closed here.

**Layout:** title **Requirements**, subtitle "What {Management} needs to know about the incident, most important first. {Management} adds them and approves the ones suggested; each {workspace} sees them on its plan, with the answers." and **Suggest a requirement** ({Management}: **Add a requirement**, disabled with 20 open or answered, "The list is full at 20. Close a requirement to add or approve another." as its tooltip and under the subtitle; a suggestion waits off the list, so suggesting is never disabled for that). Then, while any wait, a **Waiting for approval (N)** panel with "{Management} approves them." ({Management}: "Approved requirements join the end of the list."), the first three and **Show all N** / **Show the first three**; then the open and answered requirements, numbered, and a **Closed** panel when any are closed.

**Interactions:**
- A row: its number, the text, its status (**Open**; **Answered**; **Needs a fresh answer** for an answered one opened again; **Closed**), why it matters, and the incident's current answer with "{confidence} confidence · {name} · answered … ago", then, when any {workspace} has an answer of its own, " · {name} has its own answer" ("{name} and {name} have their own answers"; "N {workspaces} have their own answers" for three or more). With no answer for the incident: "Not answered yet.", or "No answer for the incident yet · {name} has its own answer." (and so on).
- **Move up** / **Move down** (icon buttons with those titles, described by the requirement; at the ends of the list they stay, disabled, so the focus stays) move the row at once and save the new order; quick moves build on each other. A refused move shows its error as a toast and the list reloads as the server has it. Every row button is described by its requirement's text.
- A suggestion waiting: a dashed "+" where its number will be, the text, why it matters, and "Suggested by {name, or you}, … ago"; **Approve** and **Decline** for {Management} (**Approve** disabled while the list is full, with the full list's sentence as its tooltip; toasts "Requirement approved: it is on the list", "Suggestion declined"), **Withdraw** for whoever suggested it (toast "Your suggestion withdrawn"), none for anyone else. Each button is described by the suggestion's text.
- **Answer** (**Answer again** once the incident's is answered) opens **Answer the requirement** (**Answer again**), titled as its button whoever the answer is for: the requirement and why; with more than one {workspace}, **For** ("The incident", the default, or a {workspace}; hint "The answer for one {workspace} shows only on its plan. The incident's answer shows on every plan."), where choosing one starts again from that one's current answer (read from the history) unless the words were already changed; **Answer** (placeholder "What we know, in a sentence or two"; starting from the current answer, with the hint "The answer it replaces stays in the requirement's history." while the one chosen has an answer), **How sure are you?** (**Low confidence**, **Medium confidence** (default), **High confidence**; the current answer's when there is one), **Cancel**, **Save the answer** (disabled while empty; toast "Answer saved").
- **Edit** opens **Edit the requirement**; **Close** closes it; **Open again** (closed rows) opens it.
- **N questions filed (M open), and the answers so far** (or **The answers so far**) opens the history: **Answers**, newest first, each with "{confidence} confidence · {name} · … ago", then, once any {workspace} has an answer of its own, "· for {workspace}" or "· for the incident", and "· current" on the newest for each, or "None yet."; **Questions filed under it**, each with its team and "open", "answered … ago" or "can't be answered", or "None. Questions the {Intel cell} or the {workspaces} ask can be filed under it." While it loads, a spinner; a failure, "Could not load the requirement's history" with **Try again**.
- **Add a requirement** opens **Add a requirement**: "Start from one {Management} often needs answered:" with a button for each starter the list doesn't already hold ("Is data leaving the network?", "Is the actor still active?", "How did they get in?", "Which accounts and hosts are affected?"; each fills both fields), **What needs to be known** (placeholder "One question the incident's decisions hang on"), **Why it matters (optional)** (placeholder "Whether to notify the regulator"; hint "The decision it informs."), **Cancel**, **Add** (disabled while empty; toast "Requirement added"). Editing has no starters and saves with **Save** (toast "Requirement saved"). Anyone but {Management} gets **Suggest a requirement** instead: the same fields, "{Management} approves it before it joins the list." beside the buttons, and **Send for approval** (toast "Requirement sent for approval").
- Server errors show as red toasts, and the dialog stays open.
- With every requirement closed, the list says "Every requirement is closed." above the **Closed** panel.
- Empty: "No requirements yet", "A requirement is one thing {Management} needs to know to make a decision, such as "Is data leaving the network?". Keep the list short, three to seven, and put the most important first." and **Add a requirement** (**Suggest a requirement**). A failed load: "Could not load the requirements" with **Try again**.

**Live updates:** the page refreshes on `intel` messages (`requirements`), the suggestions waiting with it.

<!-- src: shared/requirements/ (RequirementsPage.tsx, SuggestionsPanel.tsx, AnswerDialog.tsx, RequirementDialog.tsx, RequirementRow.tsx, data.ts, words.ts), shared/teams.tsx (useTeams), intel/IntelApp.tsx, intel/keys.ts, requirements/router.py, requirements/service.py, requirements/suggestions.py -->

### {bulletins} list (`/bulletins`)

**Who:** analysts and leads; no differences on this page.

**Purpose:** list the cell's sanitized releases to workspaces.

**Layout:** title `{bulletins}`, subtitle "Sanitized releases to {workspaces}. They never name the source {workspace} unless the lead chooses to." Header buttons; tabs; list.

**Interactions:**
- **New from TTP reports** → From-reports dialog.
- **New {bulletin}** (the label in lower case) → `/bulletins/new`.
- Tabs **Drafts**, **Scheduled**, **Published**, with counts. The list (`GET /intel/bulletins`) is newest first; the tab is not kept in the URL.
- Row (link to `/bulletins/:id`): title, TLP, "by <creator>", preview (what to look for, body, or "No text yet"), "n techniques · n indicators · all {workspaces} / n {workspaces}" (lower case), and on the right "Published … ago", the scheduled time, or "Created … ago".
- From-reports dialog ("New from TTP reports"):
  - Text: "Techniques and confirmed IOCs are copied into the draft; unvetted observables never are. You choose what to release; nothing names the source {workspace}."
  - Scope select: **Accepted or with {management}** (default), **Accepted only**, **Anything past submission**.
  - Checklist of reports (key, title, technique, workspace, actor, status).
  - **Cancel**, **Draft from n report(s)** (disabled with none; n counts the ticked reports the chosen scope lists, and only those are sent: a report ticked under another scope stays ticked for that scope). Creates a draft titled with the single report's title or "Activity across n reports", TLP AMBER, sources recorded. Toast "Draft created from the selected reports"; opens the composer.
  - Empty "No TTP reports here yet". If the reports fail to load: an error panel "Could not load the TTP reports" with **Try again** (the composer's source picker likewise).

**States:** spinner; an error panel "Could not load the {bulletins}" with **Try again** if the list fails; empty "No <tab> {bulletins}".

**Live updates:** refreshes on `intel` messages (creating a blank draft and delivery publish; drafts from reports, edits, scheduling and deletion do not).

<!-- src: intel/Bulletins.tsx (Bulletins), intel/bulletins/BulletinRow.tsx, intel/bulletins/FromTtpsModal.tsx, intel/bulletins/TtpPickList.tsx, bulletins/router.py:157-200, bulletins/service.py (draft_from_reports) -->

### {bulletin} composer (`/bulletins/new`, `/bulletins/:bid`)

**Who:** analysts and leads. Lead only: **Publish…** and the **Name the source** checkbox. Analysts see "Only the {intel_cell} lead can name the source."

**Purpose:** write, schedule, and publish one {bulletin}.

**Layout:** back link `{bulletins}`; title (the bulletin title, or "New {bulletin}" with the label in lower case); status badge (**draft**, **scheduled**, **published**) with "Published <time> by <name>" or "Scheduled for <time>"; header buttons. Main panel with content fields; side panel with marking, recipients, source attribution, sources, and (once published) delivery and acknowledgements.

**Interactions:**
- **Delete draft** (existing, not published; also for scheduled) → confirm "Delete this draft?" / "This cannot be undone." / **Delete** (danger). Goes to `/bulletins`; no toast. If it was published meanwhile, the dialog shows 409 "Published bulletins cannot be deleted".
- **Save draft**: for a new draft, disabled until there is a title; it creates the draft and replaces the URL with `/bulletins/:id`. For an existing draft, disabled without changes; it saves all fields. Toast "Saved". An empty title gives a red toast "A title is required".
- **Publish…** (lead; disabled without a title) → Publish dialog. Saves run one at a time: a publish asked for while **Save draft** is still running waits for that save and publishes the same draft (a new {bulletin} is never created twice).
- Fields:
  - **Title** (focused on a new draft).
  - **What happened** (hint "Sanitized: no workspace names, hostnames, or people unless intended.").
  - **What to look for**.
  - **Target class** (hint "Who is likely targeted, e.g. finance departments").
  - **Techniques**: chips with remove (x); "None yet". Search "Search ATT&CK by ID or name" (200 ms debounce, at least 2 characters, up to 12 results; techniques already added are disabled; a failed search shows "Could not search ATT&CK" with the error and **Try again**). Picking one adds it and clears the search.
  - **Released indicators**: table **Type** (taxonomy and custom types; a **Subtype** select with **Any** when the type has several), **Value**, **Note**, remove. **Add indicator** adds an IP row. Rows without a value are dropped on save. While the {bulletin} can be edited, a value the {intel_cell} decided is not an IOC (an Intel `no` on that type and value in any {workspace}, compared in the type's stored form, so `EVIL.example.` matches `evil.example`) shows a warning under it: "The {intel_cell} decided this is not an IOC: {note}. It can still be released." It doesn't block saving or publishing. The decisions come from `GET /intel/iocs?state=no`; if they fail to load, "Could not check the indicators against the IOC decisions" with **Try again** shows under the table. An IP indicator must be an address or a CIDR range (4.3): otherwise the save is refused with 422 "<value> is not an IPv4 or IPv6 address, or a CIDR range" and the draft is unchanged.
  - **TLP** (a new {bulletin} starts at GREEN; choosing "Not set" falls back to GREEN).
  - **Release to**: **All {workspaces}** checkbox (on for a new {bulletin}); when unchecked, one checkbox per workspace (a spinner while they load; if they fail, "Could not load the {workspaces}" with **Try again** in their place).
  - **Source attribution**: **Name the source** checkbox (shown to everyone, enabled for the lead only; only the lead's saves send it). When on: warning "Recipients will see the source note below. By default {bulletins} never name the source {workspace}." and a source note input (placeholder "e.g. Reported by Blue team 1"), which anyone editing the {bulletin} can change. When off: "Off: the source is never named." (lead) or the analyst message.
  - **Composed from ({intel_cell} only)**: the linked source reports (key, title link to `/t/:id`, workspace), or "Not linked to any TTP report." **Edit** → dialog "Source TTP reports" ("Sources are recorded for the {intel_cell} only. Changing them does not change the draft's indicators; add or remove those by hand."), a checklist of reports past submission, **Cancel** / **Use n report(s)**. Sources save with **Save draft**.
- Publish dialog ("Publish the {bulletin}", lower case):
  - "Your changes are saved first." when there are unsaved changes or the draft is new.
  - Radios **Release now** (default) and **Schedule for** (shows a local date-time input).
  - Text: "Published {bulletins} are immutable; compose a new one to correct it."
  - **Cancel**, **Publish now** / **Schedule** (disabled without a date when scheduling).
  - Saves first if needed, then posts `/intel/bulletins/:id/publish`. Toast "Scheduled for <time>" or "{bulletin} published"; goes to `/bulletins`. A past schedule time publishes immediately. A failure is a red toast and the dialog stays open.
  - Delivery: one record per target workspace (all workspaces at delivery time when **All** is on), SSE to each workspace and to `mgmt` and `intel`, webhook `bulletin.published`. The worker delivers scheduled ones when due.
  - Errors: 403 "Only the Intel lead publishes bulletins"; 409 "This bulletin is already published"; 422 "Pick the workspaces to release to".

**States:**
- Spinner; "Not found" for an unknown id (404). Any other failed load shows "Could not load this {bulletin}" with the server's message and **Try again**.
- Published: every field read-only, no header buttons; side panels **Delivered to** (workspace and time) and **Acknowledged by** (name and time, or "No acknowledgements yet."). The sources panel hides when there are none; an empty indicator list reads "None".
- Scheduled: stays editable, deletable, and publishable (publishing again re-schedules or releases now).
- A live refresh keeps unsaved edits, and every field without one takes the fresh value, so a save never sends a stale value back. A field edited while **Save draft** was in flight keeps the edit (and stays unsaved).

<!-- src: intel/BulletinComposer.tsx, intel/bulletins/, bulletins/router.py, bulletins/service.py, worker.py (publish_scheduled_bulletins) -->

### Libraries (`/libraries`)

**Who:** analysts and leads; no differences (the server allows any Intel member to edit every library and to pause the coach).

**Purpose:** what the cell maintains for teams: TTP report templates, the coach's question bank and data-source catalog, canned questions, and coach controls.

**Layout:** title **Libraries**, subtitle "What the {intel_cell} maintains for the teams: the TTP report templates, the coach's question bank and data-source catalog, the canned questions, and coach controls."; tabs **TTP templates** (default), **Question bank**, **Data sources**, **Canned questions**, **Coach controls**. The tab is not kept in the URL.

**Interactions (list editors: Question bank, Data sources, Canned questions):**
- Header: a filter box (placeholder "Filter"; matches the text columns), the hint, **Add** (clears the filter, so nothing hides the new row, appends a blank row, and focuses its first text box), **Save** (disabled without changes).
- Columns:
  - Question bank: **Trigger kind**, **Question**, **On**. Hint lists the trigger kinds (observable types, "behavior: …", the hunt steps "step: …", the gaps "gap: …", scope, hypothesis-change, ttp-discovery, ttp-verify, report) and the placeholders the coach fills (5), and says to end each kind with a question that needs none. **Save** with a placeholder the coach can't fill is refused before anything is sent: toast "The coach can't fill {hostname}. It fills {host}, {account}, …"; the edits stay.
  - Data sources: **Platform**, **Data category**, **Description**, **Notes**, **On**. Hint: "The coach names platforms and data categories exactly as written here and is never more specific than this catalog."
  - Canned questions: **Question**. Hint: "Offered in the Intel note and comment composers."
- Each row has a remove (trash) button. Text cells are inputs; wide cells are text areas; **On** is a checkbox.
- **Save** replaces the whole list (`PUT`). Rows missing required text are dropped silently (question bank: trigger kind and question; data sources: platform and data category; canned: text). Toast "Saved".
- A new organization starts with a seeded question bank, data-source catalog and canned questions, given once: a list saved empty stays empty, and a restart does not seed it again. An upgrade that brings new kinds of question adds their default questions to a bank that has none of that kind; a bank saved empty stays empty.
- Empty: "Empty". If the list fails to load: an error panel "Could not load this library" with **Try again**. Unsaved edits survive live refreshes, and edits made while **Save** was in flight survive the save (and stay unsaved).

**Interactions (Coach controls):**
- Panel: **Coach** "Paused" or "Running", **Mode**, **Model policy** ("off (question bank only)" when off), counts by status.
- **Pause coach** / **Resume coach**: toggles the organization-wide pause. Toast "Coach paused for every workspace" / "Coach resumed". The button stays busy until the coach's new state has loaded, so it never offers the old switch again.
- **Output guard hits** ("Mode and coach configuration are set by an admin"): **When**, **Trigger**, **Mode**, **Result** (badge; "redacted" in warning colour), **Hits** (rule, detail, matched text). Up to 50. Empty "No guard hits recorded".

**Interactions (TTP templates):**
- Left list: search "Technique"; **New override** → technique picker dialog "Override a technique's template" (search placeholder "Search ATT&CK by ID or name"; "Type at least two characters." until then; up to 30 results, sub-techniques say "(inherits from Tnnnn)"; a failed search shows "Could not search ATT&CK" with **Try again**). Picking a technique that already has an override selects it. Picking a technique without a template adds a temporary entry marked **unsaved**. Entries: **Base template** or "ID name", with "· n field(s)".
- Main editor for the selected level:
  - Title, inheritance text ("Every TTP report starts from these fields…" or "Inherits from <parent or the base template>. Fields here are partial: set only what differs."), "· saved <time>", and **Chain:** base → parent → technique.
  - **Resolved form** → dialog "Resolved form: <title>" with chain, tactics, and a table **Field | Kind | Requirement | Details**; shows unsaved changes computed in the browser with a note. Spinner while it resolves; "Could not resolve" with the error and **Try again** if it fails.
  - **Delete override** (saved non-base levels) → confirm "Delete the <ID> override?" / "<ID> reports fall back to <parent or the base template>. Reports already filed keep their values." / **Delete override**. Toast "Override deleted"; selects the base. The base cannot be deleted (409).
  - **Discard** (when changed) restores the saved fields.
  - **Save** / **Saved**: disabled without changes or with problems. Toast "<Base template | ID> saved; new and returned reports use it".
  - Problems callout (only while changed): "Every field needs a key.", "Duplicate field <key>.", "<label>: a choice field needs options.", "<label>: pick a kind.", "The base template needs an "events or evidence" (support) field.", and on an override until its parent level has loaded, "The inherited fields have not loaded yet; save once they have."
  - Empty level: "No fields at this level" with "Add the fields every report needs." or "This technique uses its parent's form unchanged. Override an inherited field or add a new one."
- Field card:
  - Expand/Collapse chevron; key input (placeholder "field_key"; spaces become underscores, lowercased; hover "A short key, e.g. sender. A key the parent already has makes this an override of that field."); label (the key, or "New field", until there is one); kind badge; **required** badge; **IOC hint** badge; "overrides n attribute(s)" on an inherited field, or **new here** on a technique level's own field.
  - **Move up**, **Move down**, and X (**Delete field**, or "Stop overriding (use the inherited field as is)" for overrides). An open card stays open as it moves, and removing a card leaves the others open or closed. A field edited while **Save** was in flight keeps the edit (and stays unsaved).
  - Expanded: one row per attribute: **Label**, **Kind** (Observable, System, Evidence, Event, Events or evidence, Text, Choice, Number), **Requirement** (Required / Recommended), **Required group**, **Help**, **Observable types** or **Evidence types** (checkboxes), **Subtypes** ("Pick observable types first."), **Several values**, **IOC hint**, **System role** (Source / Target / Affected), **Minimum**, **Options** (one per line), **Autofill context words** (one per line). Each row has a mode select **Inherit** (**Default** where nothing is inherited: at the base, or on a field new at this level), **Set here**, **Clear** (offered only when there is an inherited field, or the attribute is already cleared). An inherited attribute shows its inherited value, or "not set on the parent" ("not set" where nothing is inherited); a cleared one, "cleared: the inherited value is dropped". Unknown stored values show as warning badges.
  - A removal entry reads "Removes the inherited field <label> (key)" with **Keep it**.
- Below the cards: **New field** (an observable field, recommended), and on non-base levels **Override an inherited field…** and **Remove an inherited field…** selects listing inherited fields not yet at this level. If the parent level fails to load, an override shows "Could not load the inherited fields" with the error and **Try again** in place of them, and cannot be saved.
- Server errors (422): "<id> is not an ATT&CK technique BlueMeld knows", "Every field needs a key", "Two fields share the key <key>; give each its own key", a kind, requirement, type or role that is not allowed ("Field <key>: the kind must be one of …"), "Field <key>: an enum needs options", "The base template needs a support field".

**States:** spinners per tab; a failed load shows an error panel with **Try again** ("Could not load the TTP templates", "Could not load this library", "Could not load the coach controls").

**Live updates:** library and template queries refresh on `intel` messages but keep unsaved edits. Saves themselves publish nothing.

<!-- src: intel/Libraries.tsx, intel/libraries/, intel/templates/, agents/router.py:223-386, ttp/routes/templates.py, ttp/templates.py -->

### Dialogs and drawers

**Observable dialog** ("Observable"; from TTP review, board reader, IOCs):
- Pill, IOC state badge, "decided by the {intel_cell}" or "decided by the team", **common** badge (hover "Marked common: excluded from overlaps and adjacency"), "· <workspace>".
- IOC note callout.
- **IOC decision** with labelled buttons (see below). After a decision, all Intel and board data reload.
- **First seen**, **Names system** (pill), **Relations** (each as words seen from this value, "resolves to {value}" or "{value} resolves to it", then the note in brackets; read-only).
- **{Investigations} (n)**: links to `/b/:id` (closes the dialog) with "tagged" or "mentioned only". Limited to the observable's own workspace. Empty "Not on any investigation."
- **TTP reports (n)**: key and title links to `/t/:id` (closes the dialog) with status. Empty "No TTP report cites it."
- Error panel "Could not load the observable" with **Try again**.
- The IOC decision dialog opens over this dialog; Escape closes the decision dialog first, then this one.
<!-- src: intel/common/ObservableModal.tsx, shared/observables/RelationList.tsx, observables/routes/observable.py (observable_detail), observables/views.py -->

**IOC decision** (buttons plus a dialog; Iocs page and Observable dialog use labels, TTP review and version check use icons with hover titles):
- **Confirm** (hover "Confirm as an IOC"; hidden when already confirmed) and **Reject** (hover "Reject: not an IOC"; hidden when rejected) open a dialog titled "Confirm as an IOC" or "Reject: not an IOC":
  - "Currently: <state>." (Not assessed, IOC candidate, IOC, Not an IOC) plus "Confirmed IOCs can be released in advisories and feed the red-infrastructure layer of the COP." (the word "advisories" is fixed, not the {bulletins} label) or "The team sees the decision on their board."
  - **Note (optional; travels with released indicators)**, prefilled with the current note where the screen knows it (IOCs page, Observable dialog). The note is sent only when it was changed: emptying the box clears the note; leaving it untouched keeps it.
  - **Cancel**, **Confirm IOC** / **Reject** (danger).
- **Clear** (hover "Clear the IOC decision"; hidden when unassessed) acts at once, with no dialog, and keeps the note.
- Toasts "Confirmed as an IOC", "Rejected: not an IOC", "IOC decision cleared". A failure is a red toast and the dialog stays open, for example 409 "Someone else decided on this value at the same moment; reload it to see the decision".
- Server: Intel can set yes/no/unassessed on any observable in any state. The decision is recorded as Intel's; a team can no longer unflag it. The `note` field: omitted keeps the note; with an Intel decision, a note replaces it and an explicit empty note clears it; a team flag only ever adds a non-empty note. SSE to the workspace and `intel`.
<!-- src: intel/common/IocDecision.tsx, observables/service.py:369-440, observables/routes/observable.py (set_ioc) -->

**Re-attribute dialog** (from TTP review for one report, from the actor page for several):
- Title "Re-attribute <key>" or "Re-attribute n reports".
- **Move to**: catalog-only actor select ("Choose an actor…" until one is picked; excludes the current actor when all selected reports share one; hint "Catalog actors only: curate a team's proposal before moving reports to it."; "Could not load the threat actors" with **Try again** in its place if the actors fail to load), or **New actor** which swaps in a name input (placeholder "Name, e.g. GHOST FINCH"), a kind select (**Activity cluster** / **Named actor**), and **Pick from the catalog**.
- **Attribution confidence**: **Suspected** (default), **Likely**, **Confirmed**, **Unattributed**.
- **Why** (required; placeholder "Different infrastructure, tooling, or timing from the other reports…"; hint "Required. It becomes the attribution rationale and, for reports {management} has, the new version's change note.").
- **What happens**, one line per report:
  - withdrawn: "Skipped: withdrawn reports keep their attribution";
  - same actor: "Already attributed to this actor";
  - draft/returned: "Changes in place; the team sees your decision on their board";
  - submitted/intel_review/external_review: "Changes in place; the review continues";
  - with_management/accepted for an analyst: "Skipped: {management} has it, so only the lead can re-attribute it";
  - accepted for a lead: "A new version goes to {management} for a decision; until then the accepted version stays with the current actor";
  - with_management for a lead: "A new version replaces the one waiting for {management}".
- Footer: "The team keeps its work; the move is recorded on their board and in the report's history."; **Cancel**; **Move n to <this actor | new name>** (disabled until a target is chosen (a new name needs 2+ characters), the reason is filled, and at least one report would move).
- Submit: creates the new actor first if needed (409 if the name exists), then `POST /intel/ttp-reports/reattribute`. Toast "n report(s) moved to <actor>", then "; n new version(s) for {management}" and "; n skipped" when there are any. A failure is a red toast and the dialog stays open. If the move fails after the actor was created, trying again reuses that actor (same name and kind) and only retries the move.
- Server: 1 to 200 reports (422 "Pick between 1 and 200 reports"); 422 "Say why these reports belong to that actor" without a reason; target must be curated or the default (409 "<name> is a team proposal: curate it before moving reports to it"). Each moved report gets an origin-board card (none on a closed or merged board) and webhook `ttp_report.reattributed`. New versions skip the version check and supersede a pending version.
<!-- src: intel/common/ReattributeDialog.tsx, reports/routes/intel_review.py:63-94, reports/pipeline/reattribution.py -->

**Actor form dialog** ("New threat actor" / "Edit <name>"):
- **Name** (disabled for the default actor, hint "The default actor keeps its name."), **Kind** (**Named actor (a known group)** / **Activity cluster (tracked, not yet named)**, a new actor starting as a cluster; read-only "unknown (default)" for the default actor), **Aliases** (hint "Comma-separated"), **ATT&CK group ID** (placeholder G0000; hint "e.g. G0016, when the actor maps to a known group"), **Description**.
- **Cancel**, **Add to catalog** / **Save** (disabled without a name, except for the default actor).
- Toasts "<name> added to the catalog" / "Actor updated". A name another actor already has (ignoring case; on create or on rename) gives "<name> already exists. Open it instead of creating a duplicate." Other refusals are red toasts. Actors Intel creates are curated at once.
<!-- src: intel/actors/ActorFormModal.tsx, ttp/actors.py (create, update, _rename, _refuse_duplicate) -->

**Merge actor dialog** ("Merge <name>"):
- Text depends on whether it is a proposal: "Fold this team proposal into an actor already in the catalog." or "Fold this duplicate into another actor." plus "Its live TTP reports follow; its name and aliases become aliases of the survivor. Published versions keep the actor they were released with and resolve through the merge."
- **Merge into** (any actor except this one, proposals included; "Could not load the threat actors" with **Try again** in its place if the actors fail to load).
- **Cancel**, **Merge** (danger; disabled until chosen). Toast "<name> merged into <survivor>"; goes to the survivor's page.
- Server: 422 "An actor cannot be merged into itself; pick a different actor"; 409 "The default actor cannot be merged away". The survivor may be a team proposal: the server does not require a catalog actor.
<!-- src: intel/actors/MergeActorModal.tsx, ttp/actors.py (merge) -->

**Recall dialog** ("Recall vN"; lead):
- Text: "<title>: the report goes back to the team for correction and {management} is notified with your reason. The next forward creates the next version."
- **Reason (sent to the team and to management)** (required).
- **Cancel**, **Recall version** (danger; disabled until there is a reason). Toast "vN recalled; {management} has been notified". A refusal is a red toast and the dialog stays open.
- Server: lead only (403 "Only the Intel lead can recall a version"); only pending or accepted versions (409 "Only a pending or accepted version can be recalled"); 422 "A recall needs a reason". The version becomes `recalled`. If it is the report's current version, the report's current version falls back to its last other accepted one; when {management} has the report (`with_management` or `accepted`), the report also becomes `returned` (stage label {intel_cell}, flagged as a recall) and the origin board gets a card and reopens if closed. Webhook `version.recalled`; SSE to `mgmt`, `intel` and the board.
<!-- src: intel/common/RecallModal.tsx, reports/routes/version_drafts.py (recall), reports/pipeline/lifecycle.py:90-165 -->

**Export dialog** ("Export version"):
- "Every export carries the version's TLP marking (TLP:…). Exports are audited."
- Buttons **PDF report**, **Word document**, **STIX 2.1 bundle**, **MISP event JSON**, **Full version JSON**, **Standalone HTML replay**, **PDF storyboard**. Each downloads a file named "<title>-vN-TLP-<tlp>.<ext>" (the title's first 60 characters with anything but letters, digits, `-` and `_` turned into `-`; `+` in the TLP becomes `-`; extensions `pdf`, `docx`, `stix.json`, `misp.json`, `json`, `replay.html`, `storyboard.pdf`); the button spins, and ignores clicks, while its download runs (other formats stay usable). The dialog stays open. Each export is audited (`version.exported`).
- Errors (red toast): 403 "TLP:<tlp> versions export as standalone HTML only when an admin enables it" (AMBER+STRICT and RED); 503 "The standalone replay player is not built; run the frontend build".
<!-- src: intel/common/ExportMenu.tsx, integrations/routes/exports.py:64-114 -->

**Replay overlay** (version, report, board, and preview replays):
- A near-full-screen layer. Click outside or press Esc (when not in presentation mode) to close. It is an escape layer: opened from a dialog (a brief version's **Replay as published**), Esc closes the replay first and the dialog only on the next press.
- While compiling: "Compiling replay…" with **Close**; on error the error text with **Close**; with no steps "No events to replay yet." with **Close**.
- Player:
  - Top: title, subtitle, TLP tag, close button (hover "Close replay (Esc)"; hidden in presentation mode).
  - Map: wheel zoom and drag pan, **Zoom in**, **Zoom out**, and a fit toggle ("Fit everything" / "Follow the action"). A "DRAFT REPLAY" watermark on draft replays. A state legend (Untouched, Touched, Compromised, Contained) and a device key.
  - Description card: "Ready · n steps · Press play (space)…" before starting; then step kind, "n events", "time unknown", title, management text, the analyst text (Intel always sees it), **Technique**, **Report** (key and vN), **Actor**, **Who**, **When**, **Board**, and evidence thumbnails.
  - Bar: **First** (Home), **Step back** (←), **Play/Pause** (space), **Step forward** (→), **Last** (End); "Step n of N", time and elapsed; a scrub slider; clickable tick marks (the first-contact tick is marked); **Speed** (Slow, Normal, Fast); **Loop**; **Pause on each step**; **Time-proportional slider**; **First contact** (when there is one); move the card right/bottom; **Presentation mode** (F; browser full screen).
<!-- src: intel/common/PlayerOverlay.tsx, intel/common/ReplayOverlay.tsx, intel/common/ReplayLoading.tsx, shared/replay/ReplayPlayer.tsx -->

**Actor replay overlay** (actor page **Full screen** and **Replay as published**): the same overlay with the actor replay view (enclave tabs when there are several).
<!-- src: intel/actors/ActorReplayOverlay.tsx, shared/replay/ActorReplayView.tsx -->

**Note composer** (board reader and TTP review): see the board reader. **Canned questions** shows "No canned questions yet (Libraries)." when the library is empty. The `{intel_cell}` badge marks who is posting.
<!-- src: intel/common/stream/NoteComposer.tsx -->

**Generic confirm** (delete draft, retire, unlink, discard proposal, delete override, waive, forget a campaign): title, body, optional required reason box (its placeholder names it, such as "Reason"; the confirm button waits for it), **Cancel** and the confirm button. If the action fails, the dialog stays open and shows the server's error; forgetting a campaign is the exception (see Team mind map).
<!-- src: shared/ui/Confirm.tsx -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| Ctrl+Enter / Cmd+Enter | Note composer (board reader, TTP review comment) | Post the note |
| Esc | Any dialog | Close the topmost dialog only (for example the IOC decision over the Observable dialog) |
| Esc | Menus (canned questions, other boards, user, area switcher) | Close the menu |
| Esc | Replay overlay, not in presentation mode | Close the replay (before the dialog it was opened from) |
| Space | Replay player | Play / pause |
| → | Replay player | Pause and step forward |
| ← | Replay player | Pause and step back |
| Home | Replay player | First step |
| End | Replay player | Last step |
| F | Replay player | Toggle presentation mode (full screen) |
| Tab, then Enter or Space | COP map | Focus a system and select it |
| Mouse wheel / drag | COP map, replay maps | Zoom / pan |
| Double-click / Shift+double-click | COP map, replay maps, on the background | Zoom in / out one step about the pointer; each further click in quick succession, another step |

The replay player's keys answer only in the topmost player, while the focus is not in an input, text area or select and no dialog covers the player.

<!-- src: intel/common/stream/NoteComposer.tsx, shared/ui/escapeLayer.ts, shared/ui/Menu.tsx, intel/common/ReplayOverlay.tsx, intel/common/PlayerOverlay.tsx, shared/replay/useReplay.ts (useReplayKeys), shared/map/canvasInteraction.ts (makeZoom, bindBackground, bindNodeEvents) -->

---

## 11. Management portal

**Who reaches the bundle.** A user with the organization role `management` (`apps_for`, `core/me.py:25`). Anyone else who opens `/management/...` is redirected to their first area (see Part 7, Access check and loading). Management text is drawn 10% larger (`--scale: 1.1`).

**Navigation, in order.**

| Nav item | Path | Badge count |
|---|---|---|
| **Dashboard** | `/management/` | none |
| **Plans** | `/management/plan`, then `/management/plan/:wsId` (a team's plan, Part 8) | Teams with something on their plan waiting for approval |
| **Reports** | `/management/versions` | Versions awaiting a decision, from the dashboard payload. The dashboard's TLP chips do not filter it. |
| **{Investigations}** (only when Management reads every board live, 3.12) | `/management/boards` | none |
| **Requirements** | `/management/requirements` | none |
| **Actors** | `/management/actors` | none |
| **COP** | `/management/cop` | none |
| `{bulletins}` (default **Bulletins**, exercise **Advisories**) | `/management/bulletins` | Published bulletins this user has not acknowledged |
| **Actions** | `/management/actions` | Action requests in status `endorsed` (awaiting approval), across the organization |

A badge is hidden when its count is 0. Detail routes without a nav item are `/management/v/:id` (a report version), `/management/i/:id` (a live investigation), `/management/actors/:id`, and `/management/briefs/:id`. Any other path redirects to the Dashboard.

**What TLP clearance hides.** The user's clearance is set in Admin → Users (default AMBER). The order is CLEAR < GREEN < AMBER < AMBER+STRICT < RED.
- Report versions above the clearance never appear: not in lists, counts, dashboard groups, actor pages, briefs' report lists, or the COP's technique lines. Opening one by URL shows "not available". Superseded versions never appear at all.
- The same applies to actor brief versions above the clearance, and to COP releases.
- Bulletins above the clearance never appear either, and acknowledging one by id is 404. Action requests are not TLP-marked; Management sees every request in the organization.
- A live investigation can be opened only while a visible (not superseded, within clearance) version references it, unless Management reads every board live (3.12).
- Evidence content can be downloaded only when the Intel lead marked it management-visible and a visible version references it, or when an action request in Management's queues cites it (one the {intel_cell} endorsed: endorsed, approved, denied, executed or failed; or an urgent one still `raised`, which Management sees as soon as it is raised).

**Live updates for the whole bundle.** The bundle subscribes to the SSE topic `mgmt` for as long as it is open. Any message on that topic invalidates every Management query (key prefix `["mgmt"]`), debounced by 150 ms. While the stream is down, the same invalidation runs every 20 s, and once more when the stream is back. A refetch that fails keeps the page as it was (a detail page shows "not available" only when a refetch is refused with 404). Moving from one report, investigation, actor, or brief to another opens that page afresh, so a comment or a dialog stays with the page it was started on.
- These events publish on `mgmt`: a version is forwarded, re-attributed, accepted, returned, recalled, or has an update requested; an action request changes status, or is re-routed by a change to the action catalog; a bulletin is published (including scheduled ones released by the worker); a COP release; an actor brief is published; a requirement changes, or a question filed under one is asked, answered, reopened or removed.
- Messages that carry a TLP above the user's clearance are not delivered. Bulletin messages carry no TLP; the refetch they cause lists only bulletins within clearance.
- Every query also refetches when the window regains focus (5 s stale time).

### Dashboard — `/management/` (and `/management/?by=team`)

- **Who:** Management. It counts and lists only versions within the user's clearance, and only the latest pending or accepted version of each TTP report.
- **Purpose:** Front page. It shows what is awaiting a decision and what has been accepted, grouped by threat actor or by team. Reports can be bulk-accepted here.
- **Layout:**
  - Page head: the title **Dashboard** and a subtitle. The subtitle reads "{org name} · attack techniques reported by the teams and reviewed by the {intel_cell}, grouped by threat actor", or "…, by {workspace lowercased}" in the team view. On the right are the view switch and the TLP chips.
  - **What we need to know**: the open and answered requirements (2.19), numbered in order, each with its status (**Open**, **Answered**, or **Needs a fresh answer** for a reopened one that has an answer), and its current answer with "{Confidence} confidence · answered … ago" ("High confidence · answered 2 hours ago"), or "Not answered yet." ("No answer for the incident yet · {name} has its own answer." when a {workspace} has one, as on the Requirements page). A link **Manage the requirements** opens `/management/requirements`. With none: "No requirements yet. Add the few questions your decisions hang on, such as "Is data leaving the network?", and the answers will show here." and the link **Add requirements**; with every requirement closed, "Every requirement is closed." and **Manage the requirements**. A failed load: "Could not load the requirements" with **Try again**. The TLP chips don't filter it.
  - A row of four stat tiles.
  - The body: one section per threat actor, or a scoreboard followed by one section per team.
  - A **Reports forwarded per week** chart panel.
- **Interactions:**
  - **View switch** (segmented control): **By threat actor** and **By {workspace label, lowercased}**. The second reads "By workspace" by default and "By blue team" with the exercise labels. Choosing the team view sets `?by=team`; choosing the actor view clears it. The URL is replaced, not pushed.
  - **TLP chips** (`Filter by TLP`): one toggle chip per TLP level that has at least one version on the dashboard, in TLP order. Each chip shows its count. A chip that is on stays, with 0, when its last version goes, so a filter never applies without a chip that shows it. Several chips can be on at once; none on means all levels. **Clear** appears when any chip is on and turns them all off. The filter is not saved in the URL and resets when the user leaves the page.
    - The chips filter the awaiting and accepted lists and the **Awaiting your decision** tile.
    - They do not change the requirements, the **Accepted**, **Open {investigations lowercased}** and **Action requests** tiles, the chart, or the scoreboard's **Received**, **Sent back**, and **Median time to accept** columns. The team view says so under the scoreboard: "The TLP filter narrows the awaiting and accepted columns only."
  - **Stat tiles:**
    - **Awaiting your decision**: the number of awaiting versions after the TLP filter. The caption is "reports ready to read", or "nothing waiting" when 0. The tile is highlighted when the count is above 0. Clicking it opens `/management/versions`.
    - **Accepted**: the count of accepted versions, with the caption "reports accepted so far". Clicking it opens `/management/versions?state=accepted`.
    - **Open {investigations lowercased}** ("Open investigations"): open and draft investigations in the organization (all teams, no TLP filter), as the {Investigations} page's **Open** tab counts them when Management reads every board live, with the caption "across N {workspaces lowercased}", where N counts every team in the organization (the caption has no singular: "across 1 workspaces"). This tile is not a link, unless Management reads every board live (3.12): then it opens the {Investigations} page.
    - **Action requests**: the number of requests awaiting approval. The caption is "**N urgent**" (red) when any of those are urgent, otherwise "awaiting approval", and below it "M urgent with the {intel_cell}" (red) while urgent requests wait for endorsement (2.9). The tile gets an urgent style when any are urgent. Clicking it opens `/management/actions`.
  - **Actor section** (actor view): one per actor with versions.
    - Order: actors with more awaiting reports first. **Unknown actor** (the default actor) comes after the others at equal counts. Ties are broken by most recent activity.
    - Versions with no actor are grouped under "No actor assigned".
    - The header has a coloured dot and the actor name. The name links to `/management/actors/:id`, except for "No actor assigned". A team-proposed actor opens too: every actor here has a version Management can see attributed to it (see Threat actor).
    - Badges: the kind (**Named group**, **Activity cluster**, **Unidentified**), and **proposed by a team** for an uncurated actor. Aliases appear as "also known as …". An **Actor page →** link sits on the right (not on "No actor assigned"). The actor's description, if any, follows.
    - The main column holds the awaiting block and the accepted block (below), without the actor badge on each row.
    - The side column:
      - **Brief card**: the actor's latest published brief within clearance: "**Actor brief vN**", the TLP, "published X ago · N reports", the change note, and **acknowledged** or **not yet acknowledged**. An unacknowledged brief is styled as unread. Clicking the card opens `/management/briefs/:id`. With no brief: "No published brief yet." ("No actor assigned" has neither.)
      - **Footprint**: **Seen** (first → last UTC time, to the minute; one time when they are the same; "—" when unknown), `{workspaces}` (team names; "Blue teams" with the exercise labels), **Techniques** (ATT&CK ids as badges; hovering shows the technique name), and **Own systems** (blue systems as "Team: label", at most 50). An empty entry shows "—".
  - **Awaiting block** ("**Awaiting your decision**" plus a count): one row per version, each with a checkbox (`Select {key}`).
    - The checkbox is disabled when the version can no longer be decided (its report has left Management, or a newer version exists). Its tooltip then reads "No longer awaiting a decision".
    - **Select all** appears when more than one version is decidable.
    - **Accept selected** appears when at least one version is decidable. It is disabled until one is selected, and then reads "Accept selected (n)".
    - Clicking **Accept selected** opens a confirm dialog titled "Accept N reports for {actor}?" (actor view) or "Accept N reports from {team}?" (team view).
      - The body lists each selected key and technique, then: "The teams and the {intel_cell} are notified. You can still request more information on any of them later." The buttons are **Cancel** and **Accept**.
      - On success the toast reads "Accepted N reports" ("Accepted 1 report"), or "Accepted X; Y skipped" when some were skipped. The selection clears.
      - Skipped versions are listed in a warning callout above the groups, "**Not accepted:** KEY: reason" (by the key the version had when it was picked; it has usually left its group by then). The usual reason is "This version is not awaiting a decision". The callout stays until the next bulk accept (which replaces or clears it) or until the user leaves the page.
      - If the request fails, the dialog stays open and shows the error inside it.
    - The server accepts at most 200 ids per call (duplicates are dropped). Each id stands alone: an unknown id, or one the user cannot see, is skipped with "The version was not found" (the same words for both), and the others are still accepted.
    - Each accepted version posts a system card "KEY accepted as vN." on the team's board, emits the `version.accepted` webhook, and is audited as `version.accepted`.
  - **Version row** (shared by every list): the whole row is a link to `/management/v/:id`.
    - The title line has the team badge (coloured, with the team name), the report key, the title without the key, and "vN".
    - The meta line has the technique (hovering shows its gloss), the TLP, the state badge (**Awaiting decision**, **Accepted**, **Returned**, **Recalled**, **Superseded**), and the actor badge with attribution confidence.
    - Badges where they apply: **moved from {old actor}** (hovering shows the change note) and **acknowledged**.
    - Non-compact rows show the management summary. On the right is "accepted X ago" or "forwarded X ago"; hovering shows the full time.
  - **Accepted block** ("**Accepted**" plus a count): shows the first 3 compact rows. **Show all N** and **Show fewer** toggle the rest when there are more than 3.
  - **Team view:**
    - The **Scoreboard** panel ("what each {workspace lowercased} has delivered to you") is a table with one row per team, including teams with nothing yet, in the order the teams were created. Columns:
      - `{workspace}` (team badge; hovering shows the team code).
      - **Report keys** (`CODE-T…`).
      - **Received**: distinct TTP reports with any version within clearance.
      - **Awaiting your decision**.
      - **Accepted**.
      - **Sent back**: versions with a return or update request.
      - **Median time to accept**: from the team's first submission to acceptance, shown as "45 m" under an hour, "3 h 20 m" under 48 hours, "2 d 4 h" beyond, or "—" when nothing has been accepted.
    - Under the table: "**Received**: reports the {intel_cell} forwarded to you. **Sent back**: versions you returned or asked to update. **Time to accept**: from the {workspace lowercased}'s first submission to your acceptance.", followed by the TLP sentence while chips are on.
    - A team row with listed reports is clickable and focusable. Click or Enter scrolls smoothly to that team's section.
    - Then comes one section per team that has awaiting or accepted versions. Each has the team badge, "reports `CODE-T…` · N reports received", and the awaiting and accepted blocks without the team badge on rows.
  - **Reports forwarded per week chart:** bars for the last 16 ISO weeks that have versions, counting each report once, in the week its latest pending or accepted version within clearance was forwarded. Weeks are labelled "Www" (every other week when there are more than 8). Hovering a bar shows "YYYY-Www: N reports" ("1 report"). When there are no weeks: "Nothing forwarded yet."
- **States:**
  - Loading: a spinner.
  - Actor view, empty: "No reports yet", or "No reports at the selected TLP levels" when chips are on, with "Reports appear here, grouped by threat actor, as soon as the {intel_cell} forwards them."
  - Team view with no teams: "No {workspaces lowercased} yet".
  - Load error: "Could not load the dashboard" with the reason and **Try again**.
- **Live updates:** see the bundle note. Every `mgmt` message refetches the dashboard and the nav counts.

<!-- src: management/ManagementApp.tsx, management/DashboardPage.tsx, management/dashboard/, management/VersionLine.tsx, management/TlpChips.tsx, management/WeekBars.tsx, shared/requirements/RequirementsSummary.tsx, shared/requirements/words.ts, management/constants.ts, management/data.ts, shared/teams.tsx, shared/live.ts; backend ttp/routes/dashboard.py (mgmt_dashboard), ttp/dashboard.py (management_dashboard, team_groups), reports/routes/management.py (mgmt_bulk_accept), reports/pipeline/management.py (management_accept), core/teams.py (team_colors) -->

### Requirements — `/management/requirements`

The Intel console's Requirements page (Part 10), as {Management} has it: **Add a requirement** adds one to the list directly, the suggestions waiting have **Approve** and **Decline**, and {Management} answers, for the incident or a {workspace}, as the {Intel cell} does; it also edits, orders, closes and reopens them, and reads the answers and their history. It refreshes on `mgmt` messages.

<!-- src: shared/requirements/RequirementsPage.tsx, management/ManagementApp.tsx -->

### Reports — `/management/versions?state=&tlp=&actor=&ws=`

- **Who:** Management. Lists only non-superseded versions within clearance.
- **Purpose:** Every TTP report version forwarded to Management, filtered by state, TLP, actor, and team.
- **Layout:** The title **Reports** and the subtitle "Each report describes one attack technique seen on a team's network. Everything forwarded to you, within your TLP clearance." Below are the tabs, a filter row, and the list of version rows, newest first.
- **Interactions:**
  - **Tabs:**
    - **Awaiting decision** (the default, also for an unknown `?state=`; removes `state` from the URL) fetches `state=pending`.
    - **Accepted** fetches `state=accepted`.
    - **Returned** fetches `state=returned,recalled`.
    - **All** fetches every non-superseded state.
    - Tabs carry no counts.
  - **TLP chips:** as on the Dashboard, with counts from the current tab's rows. The selection is saved in `?tlp=` as a comma list. **Clear** removes it.
  - **Threat actor select** (`Filter by threat actor`): appears when the tab's rows span more than one actor, or while an actor is chosen (it stays listed even when no row has it, as "(the actor chosen; no report here)", so the filter never applies unseen). **All threat actors** plus the actors by name. Saved in `?actor=`.
  - **Team select** (`Filter by team`): appears when the rows span more than one team, or while a team is chosen (it stays listed even when no row has it). **All teams** plus team names. Saved in `?ws=` as the team name, not its id.
  - All filter changes replace the URL, so they are bookmarkable. TLP, actor, and team filtering happens in the browser.
  - **Row:** the version row described under Dashboard. Clicking it opens `/management/v/:id`.
- **States:**
  - Loading: a spinner.
  - Empty: "Nothing is awaiting a decision" on the Awaiting tab, otherwise "No reports match".
  - Load error: "Could not load the reports" with the reason and **Try again** (not the empty state).
- **Live updates:** refetches on every `mgmt` message.

<!-- src: management/VersionsPage.tsx, management/VersionLine.tsx, management/TlpChips.tsx; backend reports/routes/management.py (mgmt_versions), reports/portal.py (management_rows) -->

### Report version — `/management/v/:id`

- **Who:**
  - Management, for a non-superseded version within clearance. Otherwise the page shows "This report is not available" with "It may be above your TLP clearance or no longer exist."
  - The decision buttons appear only while the version can be decided. **Request an update** appears only on the current accepted version.
- **Purpose:** Read one TTP report version: the management summary, the full report, history, comments, and replay. Accept or return it, request an update later, acknowledge it, or export it.
- **Layout:**
  - **Reports** back link.
  - Header: team badge (md), key, TLP, state badge, and "version N". When this version is not current and not pending, " · a newer version exists" is added. Then the title, technique (with tactic), the actor badge (clickable), the first-seen time (UTC), and "Forwarded by {name or 'the {intel_cell}'} {time}", plus " · accepted by {name or `{management}`} {time}" and " · {change note}" where they apply.
  - Callouts, where they apply:
    - Re-attribution (info): "The {intel_cell} moved this report from {old} to {new}." If pending: "Accepting it moves the report to the new actor; returning it keeps the earlier version where it was." Otherwise: "The earlier version stays in the history below." Then "Why: {rationale}".
    - Recalled (danger): "Recalled by the {intel_cell} for correction." plus the reason.
    - Returned (warning): "**Returned to the team**", or "**More information was requested**" for an accepted version. Then the time, the feedback, and a numbered list of questions.
  - Side column: the decision panel, **Go deeper**, and **Version history**.
  - Main column: **What happened** with **Replay in context**, the report body, and **Comments**.
- **Interactions:**
  - **Actor badge** in the header: opens `/management/actors/:id`. This works for a team-proposed actor too, because this version is attributed to it.
  - **Decision panel:**
    - When the version can be decided: the heading **Your decision**, then **Accept** (primary) and **Return with feedback**.
      - **Accept** opens a confirm dialog titled "Accept {KEY}?". The body shows the bold title and "The team and the {intel_cell} are notified. You can still request an update later." The buttons are **Cancel** and **Accept**.
        - On success the toast reads "Accepted KEY vN" and all Management data refetches. On failure the dialog stays open and shows the server's reason, for example "This version is not awaiting a decision" (409).
        - Effects: the version and TTP report become accepted. The origin board gets the card "KEY accepted as vN.", the `version.accepted` webhook fires, and the action is audited as `version.accepted`.
      - **Return with feedback** opens the Feedback dialog titled "Return {KEY} to the team". Its intro reads "The report goes back to the team, who answer and resubmit through the {intel_cell}. The next forward creates version N+1." The confirm button is **Return**.
        - On success the toast reads "Returned to the team with your feedback". A version no longer awaiting a decision gets 409 "This version is not awaiting a decision".
        - Effects: the version state becomes `returned` and the TTP report `returned`. The origin board gets "KEY returned by {Management stage label}." plus the feedback, and the questions are pinned for the team. A closed origin investigation reopens. The `version.returned` and `ttp_report.returned` webhooks fire, and the action is audited as `ttp_report.returned`.
    - On the current accepted version: the heading **Accepted**, then **Request an update**. It opens the Feedback dialog titled **Request an update**, with the intro "Version N stays accepted and readable. The team updates the report and the next forward creates version N+1." The confirm button is **Send request**.
      - On success the toast reads "Sent back to the team for more information".
      - Server errors: 409 "A newer version exists; request the update on that one"; 409 "Only an accepted report can be returned for an update"; 422 "A request for more information needs feedback or a question".
      - Effects: the version records the request (its feedback and questions), and the TTP report becomes `returned`, marked as after acceptance. The board gets "{label} requested more information on KEY." plus the feedback, the questions are pinned for the team, and a closed board reopens. The `ttp_report.returned` webhook fires with `after_accept: true`, and the action is audited as `ttp_report.update_requested`.
    - Otherwise the panel shows one line:
      - "This version is no longer awaiting a decision." when the version is pending;
      - "This version is {state}." when it is current;
      - "A newer version of this report exists; decide on that one." when it is not.
    - **Acknowledge** (shown until acknowledged, then an **Acknowledged** badge): records the acknowledgement. Repeating it is harmless. It is audited as `version.acknowledged` the first time, and the toast reads "Acknowledged".
    - **Export ▾** menu:
      - The menu header reads "TLP:{tlp} is stamped on every export". The items are **PDF report** ("TLP-stamped, for reading and printing"), **Word document** ("For board packs and edits"), **Replay storyboard (PDF)** ("One page per step"), and **Standalone replay (HTML)** ("Plays offline, no network needed").
      - Choosing an item closes the menu and downloads a file named `{title}-v{n}-TLP-{tlp}.{ext}`: the title made file-safe, `AMBER+STRICT` written `AMBER-STRICT`, and the extension `pdf`, `docx`, `storyboard.pdf` or `replay.html`. Each export is audited as `version.exported`. **Export** spins and stays disabled until the download arrives, so one export runs at a time.
      - Errors appear as toasts:
        - 403 "TLP:{tlp} versions export as standalone HTML only when an admin enables it", for AMBER+STRICT and RED HTML exports when the organization setting is off.
        - 503 "The standalone replay player is not built; run the frontend build".
      - STIX, MISP, and JSON are not offered. The API refuses them for Management users without the Intel role (403 "Indicator exports are for the Intel cell").
  - **Go deeper** panel:
    - One **Live investigation** link per investigation the version references ("#N title"), to `/management/i/:id?v={version id}`.
    - An actor link ("{actor} — Everything reported about this actor").
    - The panel is empty when there is neither.
  - **Version history:** shown only when more than one visible version exists. The list runs newest first and highlights the version on screen. Each entry links to `/management/v/:id` and shows vN, the state badge, the forwarding time, the change note, "Recalled: reason", "Accepted {time}", and "Returned {time}" or "More information requested {time}" (on an accepted version).
  - **What happened:** the management summary, or "No summary was written for this version."
  - **Replay in context** ("N events on the team's network map, step by step"; "1 event"): opens the full-screen replay (see Dialogs and drawers → Replay overlay). Every fetch of the replay is audited as `version.replayed`; the replay is a Management query, so each `mgmt` message while it is open fetches it again.
  - **Report body** (TTP view, management audience; the summary is hidden because it is shown above). Sections:
    - The technique and tactic, a clickable actor badge, the time range ("time unknown" without one), "{confidence} confidence", and the TLP.
    - **{intel_cell} assessment** (for example "Fusion cell assessment"), when present: the assessment and "Attribution {rationale}".
    - **Technique details**: only fields that have values.
    - **Systems** by role: source, target, affected.
    - **Indicators and details**: the field label, or "Supporting".
    - **Timeline**: UTC time and the management description of each event (the analyst description when it has none).
    - **Supporting evidence**: only items marked management-visible and not tombstoned. An image shows a thumbnail that opens in a new tab. Other files get a **Download** button. "No evidence was released with this report." when there are none.
    - **Investigations**: a link opens the live view when it is one of the version's investigations.
  - **Comments** panel ("**Comments**" plus a count):
    - **Suggest a change**: shown when the version references an investigation. It opens the Suggest dialog with this version preselected.
    - The list shows Management and Intel cards anchored to this TTP report, oldest first, read-only. A comment edited since it was posted shows **edited**, which opens its **Edit history**. Empty: "No comments on this report yet. Comments go to the team's board, next to the report."
    - **Comment box** (placeholder "A question or comment for the team about {KEY}"). **Post comment** (Ctrl/Cmd+Enter) is disabled while the box is empty.
      - The comment posts to the report's own board when the version references it, otherwise to the first board the version references, anchored to this report. The toast reads "Comment posted; the team sees it on their board". It is audited as `management.commented`.
      - Server 422 "Write the comment"; 409 "The board is closed" on a closed or merged board.
    - When the version references no investigation, the box is replaced by "Comments open once the investigation behind this report is shared with you."
- **States:**
  - Loading: a spinner.
  - Not available (404): as above, with a **Reports** back link. Any other failed load shows "Could not load this report" with the reason and **Try again**.
  - Pending, accepted, returned, recalled, and not-current versions change the callouts and the decision panel as described.
- **Live updates:** refetches on every `mgmt` message.
  - Team replies to comments arrive only through such a refetch, or when the window regains focus. This page does not subscribe to the board's topic.
  - A refetch within 10 minutes of the last audited read writes no further `version.read` audit row (4.21).

<!-- src: management/VersionPage.tsx, management/version/, management/FeedbackDialog.tsx, management/QuestionsEditor.tsx, management/StateBadge.tsx, management/titles.ts (plainTitle), management/CommentBox.tsx, shared/ttp/TTPView.tsx, shared/ttp/sectionViews.tsx, shared/ttp/EvidenceSection.tsx, shared/board/CardView.tsx, shared/board/EditedLabel.tsx; backend reports/routes/management.py (mgmt_version, mgmt_replay, mgmt_accept, mgmt_return, mgmt_request_update), reports/routes/acknowledgements.py (ack_version), reports/routes/management_live.py (mgmt_comment), reports/portal.py, reports/pipeline/management.py, ttp/service.py (comment), integrations/routes/exports.py (export_version, _download_name) -->

### {Investigations} — `/management/boards?state=&ws=`

- **Who:** Management. The nav item shows only when Management reads every board live (3.12); the route answers either way.
- **Purpose:** Find any board and open it live, read-only.
- **Data:** `GET /management/investigations?state=`: the boards Management may open live (3.12), most recently active first, at most 1,000, each with its team's name (`workspace_name`). A `state` other than `open`, `closed` or `all` is 422 "The state must be open, closed or all".
- **Layout:**
  - Page head: the title **{Investigations}** and the subtitle "Every team's {investigations lowercased}, as they are right now. Read-only." (reading every board live) or "The {investigations lowercased} behind the reports you have received."
  - Tabs **Open** (open and draft boards, the default), **Closed** (closed and merged), **All**, kept in `?state=` (none for Open). The tab asks the server for its state.
  - A **Filter by team** select ("All teams"), shown when the boards come from more than one team or a team is picked (a picked team with no board left stays listed as "(the team chosen; no board here)"), kept in `?ws=` (the team's workspace id: two teams may share a name).
  - One row per board, linking to `/management/i/:id`: the team badge, "#N title", the status pill, and "active … ago" (the full time on hover).
  - Empty: "No {investigations lowercased} here". A failed load: "Could not load the {investigations lowercased}" with **Try again**.
- **Live updates:** no message announces a new, closed or reopened board, so the list also refetches every 30 s, besides the `mgmt` refetches.

<!-- src: management/BoardsPage.tsx, management/data.ts (useBoards); backend reports/routes/management_live.py (mgmt_investigations), reports/portal.py (management_boards) -->

### Live investigation — `/management/i/:id?v={version id}`

- **Who:** Management, while a visible version (not superseded, within clearance) references the investigation, or for any board of the organization when Management reads every board live (3.12). Otherwise the page shows "This investigation is not available" with "You can open an investigation once a report you have received relies on it." (reading every board live: "It was not found: it may have been removed.")
- **Purpose:** The team's live working board, read-only. Items are badged **vetted** (referenced by a pending or accepted version within the user's clearance) or **working** (in none). Management can comment or suggest a change to a report from here.
- **Layout:**
  - Back link: to the report the page was opened from (`?v=`), "Back to the report"; else to the {Investigations} page as it was filtered when the board was opened from there, labelled **{Investigations}**; else to **Reports**.
  - Header: team badge, status pill, "investigation #N · last activity X ago", the badge **live, read-only**, and the title.
  - An info callout: "This is the team's working space, as it is right now. Items marked **vetted** appear in a report you have received, reviewed by the {intel_cell}; items marked **working** are in none you have received."
  - Side column: **Reports from this investigation** and **Talk to the team**.
  - Main column: the team's summary and assessment, then tabs.
- **Interactions:**
  - **Reports from this investigation:** one row per non-withdrawn TTP report.
    - Each row shows the key, the ATT&CK id (or "—"), and a status: **Awaiting your decision**, **Accepted**, or **Being worked on** (any other status, including with Intel).
    - The row links to `/management/v/:id` when its current version is visible to the user; otherwise it is plain text.
    - Empty: "No reports yet."
  - **Talk to the team:**
    - On a closed board, in place of the box and **Suggest**: "The board is closed, so it takes no more comments." On a merged one: "This board was merged into another, which takes the comments: open it", linking to the board it was merged into. The server refuses a comment on either with 409 "The board is closed".
    - The **comment box** (placeholder "A question or comment for the team"). When any report has a visible version, it adds an "About which report" select: **About the investigation in general**, then "About {KEY} ({Txxxx})" per report ("About {KEY}" without a technique). The select is preselected to the `?v=` version when that version is in the list.
    - **Post comment** (Ctrl/Cmd+Enter) toasts "Comment posted; the team sees it on their board" and clears the posted text (anything typed after it while it was posting stays). A general comment is a board card not anchored to a report, so it does not appear on any version's Comments panel.
    - **Suggest a change to a report**: shown when at least one report has a visible version, on a board that is not closed or merged. It opens the Suggest dialog, with the `?v=` version preselected when it is in the list.
  - **Team's summary panel** (shown when either part exists): "**The team's summary**" with the management summary, and "Team's assessment {text} ({confidence} confidence)".
  - **Tabs:** **Activity** (the cards), **Timeline** (the events), **Checks**, **Indicators and details** (the observables), **Evidence**. Each shows a count. The tab is local state, not in the URL.
    - **Activity:**
      - A segmented filter: **Everything** or **Comments and suggestions** (Management and Intel cards only).
      - Cards are read-only, with chips disabled, oldest first. Coach cards and deleted cards are never sent to Management.
      - A Management suggestion card shows "Tie {value} ({type}) as {field key}" ("as supporting" without a field) or "Untie {value} ({type})", and its status (**open**, **applied**, **declined**) with the team's note.
      - An image or file card carries its evidence once that evidence is released to {management} (vetted, management-visible, not tombstoned, as the Evidence tab lists it): an image card shows the image, which opens in a new tab, and a file card links to the download. Before that, and on every other card, no evidence comes with the card.
      - A card that is text evidence (a pasted excerpt or query kept as evidence) comes with no text, as in a version snapshot: the server sends an empty body, no chips, no link to a query's search (which repeats the query; its time span stays), no count of earlier texts, and `text_withheld: true`, and the card says "Evidence text is not shown here; released evidence is on the Evidence tab." Other cards keep their text.
      - A card edited since it was posted shows **edited** (not one whose text is withheld), which opens its **Edit history** (Part 9). A card that is text evidence never does: the server counts no earlier text on it (`revision_count` 0), and its history is 404 to Management (1.3 note 5). Reading a history is not audited.
      - Empty: "Nothing on the board yet" or "No comments yet".
    - **Timeline:** event summaries using the management description (the analyst description when it has none), with **vetted** or **working** badges. Working events are styled differently. Empty: "No timeline events yet".
    - **Checks** (4.24): the team's checks, oldest first, read from the board's cards and listed as the board's Summary tab lists them: the outcome badge, what was looked for, `{platform} · {data source} · {span}`, and the words for the reason. A check is a card, so it also shows in Activity. Empty: "No checks logged yet" with "A search the team ran that found nothing, or couldn't run, shows here."
    - **Indicators and details:**
      - A segmented filter: **All**, **Vetted**, **Working**.
      - The table shows the observable pill (IOCs marked), the team's mark, the vetted or working badge, and **Suggest**. **Suggest** appears when any report has a visible version, on a board that is not closed or merged; hovering shows "Suggest adding this to a report, or removing it". It opens the Suggest dialog with this detail preselected.
      - Empty: "No indicators or details recorded yet".
    - **Evidence:** a list showing the caption or filename (or "Evidence"), the type badge, the vetted or working badge, **tombstoned** where it applies, and "sha256 …· size · time".
      - **Download** appears only when the item is released: vetted, marked management-visible by the Intel lead, and not tombstoned.
      - Otherwise the item shows "not released", with the tooltip "The Intel lead releases evidence to Management with a report".
      - Empty: "No evidence uploaded yet".
- **States:**
  - Loading: a spinner.
  - Not available (404): as above. Any other failed load shows "Could not load this investigation" with **Try again**.
  - The page is read-only apart from comments and suggestions.
- **Live updates:**
  - The page subscribes to the board's own SSE topic `inv:{id}`. The server allows it for Management through the live-view check. Any board change refetches the page.
  - The bundle-wide `mgmt` subscription also refetches it.
  - A fetch writes an `investigation.read_live` audit row, at most once per person and board in 10 minutes (4.21).

<!-- src: management/LiveInvestigationPage.tsx, management/live/, management/CommentBox.tsx, management/SuggestDialog.tsx, management/constants.ts (LIVE_TTP_STATUS), shared/board/CardView.tsx, shared/board/SuggestionLine.tsx, shared/board/EventSummary.tsx, shared/board/EditedLabel.tsx, shared/board/CheckList.tsx, shared/board/checks.ts; backend reports/routes/management_live.py (mgmt_investigation, mgmt_comment), reports/portal.py (live_investigation, vetted, management_comment), reports/live_cards.py, integrations/topics.py (allowed_topics), core/scoping.py (management_investigation_visible, get_evidence), boards/history.py (get_card_history), boards/guards.py (require_postable) -->

### Threat actors — `/management/actors`

- **Who:** Management. It lists curated, unmerged actors only (`GET /threat-actors?view=management`, so Intel roles add nothing here). Team-proposed actors are not listed, though a proposed actor's page opens from a report or the Dashboard when a visible version is attributed to it. Counts are of reports, each once: under the actor of its latest pending or accepted version within clearance (a version published under an actor since merged counts for the actor it joined), as the actor page lists them.
- **Purpose:** The actor catalog, with how many reports Management has for each actor.
- **Layout:**
  - The title **Threat actors** and the subtitle "Who is behind the activity, as far as the analysts can tell. Open an actor for its brief, its reports, and a replay of what it did."
  - A list of actor cards, ordered with **Unknown actor** last, then by report count (descending), then by name.
- **Interactions:**
  - **Actor card** (the whole card links to `/management/actors/:id`) shows:
    - the name with its colour, a kind badge, and "also known as …";
    - the description, clamped to a few lines;
    - "**N awaiting decision**" when any are pending;
    - "N accepted reports" ("1 accepted report"; "0 accepted reports" for an actor whose reports are all awaiting), or "No reports yet" when it has none. Cards with no reports are styled quiet.
  - The code can also render a **proposed by a team** badge, but the list never includes proposed actors.
- **States:** Loading: a spinner. Empty: "No threat actors yet". A failed load shows "Could not load the threat actors" with **Try again**.
- **Live updates:** refetches on every `mgmt` message.

<!-- src: management/ActorsPage.tsx; backend ttp/routes/actors.py (list_actors), ttp/actors.py (report_counts, actor_clause) -->

### Threat actor — `/management/actors/:id`

- **Who:** Management, for a curated actor, or for a team-proposed actor that a version Management can see (not superseded, within clearance) is attributed to, directly or through an actor merged into it. The page is read-only either way; every actor write needs the Intel role. Merged actors resolve to the actor they were merged into. Any other proposed actor shows "This actor is not available".
  - The page asks for `GET /threat-actors/{id}?view=management` (the list and the replay pass `view=management` too). With it, a user who also holds an Intel or team role gets exactly what Management alone sees: the **Reports** list, Management's counts and summary within clearance, and the replay of the versions they can see. Without it the shared routes answer in the Intel or team shape.
- **Purpose:** One actor: its published briefs, what it did, where, its reports, and a replay of its activity.
- **Layout:**
  - **Threat actors** back link.
  - Header: a kind badge, **proposed by a team, not yet curated by the {intel_cell}** (for a proposed actor a visible version is attributed to), the ATT&CK group id badge, the name with its colour, "Also known as …", and the description.
  - Summary tiles, from the accepted versions within clearance (the latest version of each report):
    - **Accepted reports**: the count and "N techniques".
    - **Own systems affected**: the count and "across N {workspaces lowercased}" ("across 1 {workspace lowercased}").
    - **Active**: the first-seen day (UTC, "—" without one) and "last seen X ago", or "no dates yet".
    - A highlighted **Awaiting your decision** tile, with the count, when any versions are pending.
  - Side column: **Published briefs** and **Where**.
  - Main column: the brief panel, **What it did**, and **Reports**.
- **Interactions:**
  - **Published briefs** list (newest first; the latest is highlighted). Each entry links to `/management/briefs/:id` and shows:
    - "Brief vN", the TLP, and **acknowledged** or **not acknowledged** (shown once the acknowledgements have loaded);
    - the publish time, publisher, and report count ("{time} · {name} · N reports");
    - the change note;
    - "Since moved: KEY now belongs to {actor}" when reports in the brief have since been re-attributed ("KEY1, KEY2 now belong to {actor}", one clause per actor, joined by "; ").
    - Empty: "The {intel_cell} has not published a brief on this actor yet."
  - **Where:** for each team, the team badge, "N reports", and the blue system pills affected. Hidden when there are no teams.
  - **Brief panel:**
    - With a published brief: "**Latest brief (vN)**", "Open the brief to read it in full and acknowledge it.", and a **Read brief vN** button that opens the brief page.
    - Without one: when the unpublished working brief is within clearance, it shows "**Working notes from the {intel_cell}**", the text, and "Not yet published; may change."
  - **Replay this actor's activity** ("Every accepted report, in order, on the network where it happened"): disabled, with "Nothing to replay yet", when no report of the actor is pending or accepted. It opens the Actor replay overlay (see Dialogs and drawers), which starts on the accepted reports only.
  - **What it did** (with the number of techniques): a table of techniques with the id, the name with its tactics, and "N reports". Hidden when there are none.
  - **Reports** ("**Reports**" plus a count): the latest pending or accepted version within clearance of each report attributed to the actor, in sub-lists **Awaiting your decision** and **Accepted**, as compact version rows without the actor badge. Rows here do not show the **acknowledged** badge. Empty: "No reports attributed to this actor have reached you yet."
- **States:** Loading: a spinner. Not available (404): "This actor is not available". Any other failed load shows "Could not load this actor" with **Try again**.
- **Live updates:** refetches on every `mgmt` message, including `briefs`.

<!-- src: management/ActorPage.tsx, management/actors/ActorLead.tsx, management/actors/ActorReplay.tsx, management/actors/SummaryTiles.tsx, management/actors/Techniques.tsx, management/actors/Where.tsx, management/actors/ActorReports.tsx, management/actors/BriefHistory.tsx, management/MovedFromBrief.tsx; backend ttp/routes/actors.py (actor_profile, replay_actor, _viewer), ttp/actor_page.py, ttp/actors.py (can_see, management_reads), ttp/briefs.py (actor_versions, summary) -->

### Actor brief — `/management/briefs/:id`

- **Who:** Management, when the brief's TLP is within clearance. Otherwise the page shows "This brief is not available" with "It may be above your TLP clearance."
- **Purpose:** A published, immutable actor brief: its text, its summary at publication, the reports it covers, and a frozen replay. Management acknowledges it.
- **Layout:**
  - Back link to the actor's page, labelled with the actor's name, or to **Threat actors**.
  - Header: TLP, "Brief vN", "Published {time} by {name or 'the {intel_cell}'}", the actor name as the title (or "Actor brief"), and the change note.
  - When reports have moved since publication, a warning callout: "**Since this brief was published, one of its reports was / N of its reports were attributed to another actor.** KEY now belongs to X. The brief itself is unchanged; a newer brief will reflect it." (Several keys to one actor read "KEY1, KEY2 now belong to X"; clauses for different actors are joined by "; ".)
  - Side column: the acknowledge panel and **Where**.
  - Main column: **The brief** with **Replay as briefed**, the summary tiles (the summary frozen at publication), **What it did**, and **Reports in this brief**.
- **Interactions:**
  - **Acknowledge** (primary, large): records the acknowledgement. The toast reads "Acknowledged". The brief, dashboard, and acknowledgement data refetch. It is audited as `brief.acknowledged` the first time. Once done, the badge "**You acknowledged this brief**" replaces the button. Beneath it: "This brief is frozen: later reports go into a new version."
  - **The brief:** the brief text, or "No text."
  - **Replay as briefed** ("The N reports this brief covers, frozen at publication"; "The 1 report"): opens the Brief replay overlay.
  - **Reports in this brief** (with a count): compact rows, without the actor badge or the **acknowledged** badge, for the versions the brief covers that are within clearance. Empty: "No reports within your TLP clearance."
- **States:** Loading: a spinner. Not available (404): as above; any other failed load shows "Could not load this brief" with **Try again**. Opening the brief is audited as `actor_brief.read`, at most once per person and brief in 10 minutes (4.21).
- **Live updates:** refetches on `mgmt` messages. The brief itself never changes.

<!-- src: management/BriefPage.tsx, management/actors/BriefReplay.tsx, management/actors/BriefAcknowledge.tsx, management/MovedFromBrief.tsx; backend ttp/routes/briefs.py (get_brief_version, ack_brief, brief_replay), ttp/briefs.py (covered_versions, moved_reports) -->

### Common operating picture — `/management/cop`

- **Who:** Management (and Intel). Technique lines come only from accepted versions within clearance. Releases are listed only within clearance.
- **Purpose:** Every known system across the teams, with accepted attack techniques drawn as lines coloured by threat actor, and the list of COP releases sent to teams.
- **Layout:**
  - The title **Common operating picture** and a subtitle that depends on the network model:
    - shared network: "One shared network: every team works on the same systems, so the picture is the whole estate."
    - separate enclaves: "Each {workspace lowercased} defends its own copy of the network; the picture overlays what they reported on one map, without naming the team."
  - An actor select at the top right.
  - The map stage: the canvas, zoom buttons, a legend, and a detail panel.
  - A device key strip.
  - The **Releases to the teams** panel.
- **Interactions:**
  - **Actor select** (`Show one threat actor`): shown when any technique lines exist. **All threat actors**, then "Name (N)" sorted by line count. Choosing an actor highlights its systems, fits the view to them, and closes the detail panel.
  - **Map:**
    - Drawn with the network map's layout, in a world that grows with the COP (8, Network map). The mouse wheel zooms (to 8×, and out to 0.2×, or to half the zoom that shows the whole COP when that is further out) and dragging pans; labels show as on the network map. A double-click on the background zooms a step in about the pointer (Shift: out), as on the network map. Nodes cannot be dragged or clicked.
    - Hovering a node shows a tooltip: label, device type, IP, role, identifiers (up to 4), "runs on …", "{band} space · {state}", and investigation and event counts.
    - Node states: a system a team contained shows as contained, and any other state a system has is kept; an untouched system on a technique line shows as compromised when it is blue, and as touched otherwise.
  - **Zoom buttons** (accessible names only): **Zoom in**, **Zoom out**, **Fit all**.
  - **Legend:** one toggle per actor (its colour and name). Clicking it filters to that actor, as the select does; clicking it again clears the filter. Unlike the select, it leaves an open detail panel open. Inactive actors fade while one is selected. Static keys show **affected** and **contained**.
  - **Clicking a technique line** opens a detail panel (`Technique`) with:
    - the ATT&CK id and technique name, and the tactic;
    - the actor;
    - "{from} → {to}" (just the target when there is no source; "unknown target" when the target is missing, "unknown system" for a system not on the map) and " · also {affected…}";
    - the first-seen time (UTC, to the minute) and the TLP.
    - The panel's **Close** (X) closes it, and so does a click on the map background. Teams are never named.
  - **Device key strip:** "Devices" plus each device type shown on the map.
  - **Releases to the teams** ("**Releases to the teams**" plus a count once loaded), newest first. Each release shows:
    - "#N title", the TLP, **for {management} only** where it applies, and the publish time;
    - the note;
    - layer badges (**Our network**, **Attacker infrastructure**, **Attack techniques by actor**);
    - "N systems", plus " · N technique lines" when it has any.
    - Releases are read-only. Empty: "The {intel_cell} has not released the picture yet." A failed load shows "Could not load the releases" with **Try again**.
- **States:**
  - Loading: a spinner.
  - Error: "The common operating picture is not available", with the reason and **Try again**.
  - Empty: "The common operating picture is empty" with "The {intel_cell} builds it from the teams' networks."
- **Live updates:** refetches on `mgmt` messages: accepted versions add lines, and COP releases are published there with their TLP. A refetch does not refit the view, with or without an actor chosen: the camera fits everything only the first time, and an actor's systems only when the actor is chosen. A picture that loaded empty is drawn as soon as a refetch brings systems.

<!-- src: management/CopPage.tsx, management/cop/, shared/map/NetworkCanvas.ts, shared/map/canvasModel.ts (minScale, labelsShown), shared/map/DeviceLegend.tsx; backend cop/router.py (cop_map, list_releases), cop/picture.py (cop_lines, live_map), environment/map_layout.py (column_layout) -->

### Bulletins — `/management/bulletins`

- **Who:** Management (and Gold and Intel, through the API). It lists the published bulletins in the organization within the reader's TLP clearance (Intel: all of them).
- **Purpose:** Read the Intel cell's releases to the teams and acknowledge them.
- **Layout:**
  - The title is `{bulletins}` (default "Bulletins"), with the subtitle "Released by the {intel_cell} to the {workspaces lowercased}."
  - A filter on the right.
  - A list of bulletin cards, newest first.
- **Interactions:**
  - **Filter** (segmented): **All** or **Not acknowledged**. Local state only.
  - **Bulletin card:**
    - TLP, "Published {time}", and a target-class badge when the bulletin has one;
    - **Acknowledge** (small), or an **Acknowledged** badge once done;
    - the title, the body, a **What to look for** section, and "Source: …" (only when the Intel cell chose to name the source);
    - technique id badges.
    - **Acknowledge** posts the acknowledgement, toasts "Acknowledged", and updates the nav count and this user's acknowledgements. It is audited as `bulletin.acknowledged` the first time. An unpublished or unknown bulletin, or one above the reader's clearance, returns 404 "The bulletin was not found".
    - **N released indicators** toggle ("1 released indicator"; chevron; shown when the bulletin has any): shows or hides the indicator list, each as a type badge, the value, and "· note".
- **States:** Loading: a spinner. Empty: "No {bulletins lowercased} yet", or "Everything is acknowledged" under **Not acknowledged**. A failed load shows "Could not load the {bulletins lowercased}" with **Try again**.
- **Live updates:** refetches on every `mgmt` message, among them the `bulletins` message of each publication. The nav badge updates with it.

<!-- src: management/BulletinsPage.tsx, management/ManagementApp.tsx; backend bulletins/router.py (mgmt_bulletins), bulletins/service.py (deliver), reports/routes/acknowledgements.py (ack_bulletin) -->

### Action requests — `/management/actions`

- **Who:** Management. An external pipeline stage can also approve through the API (a client with `actions:approve` on a stage marked "may approve"). Management sees every request in the organization.
- **Purpose:** Approve or deny containment requests that the teams raised and the Intel cell endorsed. Approval routes the task to its executor group.
- **Layout:**
  - The title **Action requests** and the subtitle "Containment the teams asked for, endorsed by the {intel_cell}. Approval routes the task to its executor group."
  - Tabs, an optional status filter, and a list of request cards.
- **Interactions:**
  - **Tabs:** **Awaiting approval** (status `endorsed`; the default) and **All requests**. Each shows a count. Local state only.
  - On **Awaiting approval**, above the list while any exist: **Urgent, waiting for the {intel_cell} (N)**, a section (`region`) of urgent requests still `raised`, with their evidence and no decision buttons, and the line "You see these as soon as the team raises them. Approve them once the {intel_cell} endorses them; its lead can approve one on your word."
  - **Status filter** (segmented, local state): on **All requests** only, when the requests have more than one status between them, counting the chosen one (a chosen status stays offered when no request has it any more). **All**, then one button per status, in the order the statuses first appear in the list:
    - **With the {intel_cell}** (raised)
    - **Awaiting approval**
    - **Returned for evidence**
    - **Declined**
    - **Approved, executing**
    - **Denied**
    - **Executed**
    - **Failed**
  - Requests come urgent first, then newest raised.
  - **Request card:**
    - Header: **URGENT** while an urgent request is still open (raised, endorsed or approved; it pulses unless reduced motion is on), the status badge, the team badge, "#N title" of the investigation, and "raised X ago" (hovering shows the full time). An open urgent request's card also has a solid red border with a soft red glow; a closed one (returned, declined, denied, executed or failed) looks like any other.
    - What: the action label · platform.
    - Target: a system pill (band colour), with "our system", "outside system", or "attacker system" and the role, plus identifiers. Or the plain target text when no system was resolved.
    - Fields:
      - **Requested scope** ("not specified" when blank).
      - **Approved scope**, when narrowed.
      - **Why** ("no justification given" when blank).
      - **Raised by**.
      - **Routed to**: the executor group, until the task is carried out; then **Executed by** (or **Failed by**) the group.
    - **Endorsed by {name or {intel_cell}}** with the time and the Intel note.
    - "Approved/Denied by {name} {time}[, on whose authority] — note" once decided.
    - "Executed/Failed by {name} {time} — outcome" once executed.
    - **Evidence (N)** toggle, on requests in Management's queues (endorsed, or decided since) and on urgent ones from the moment they are raised. Each item shows its caption or filename (or "Evidence") and "sha256 …", then: images inline, text excerpts as preformatted text, other files as "Download {filename}", and tombstoned items as "Tombstoned". A request still with the {intel_cell} (raised, returned or declined) comes without its evidence, so it has no toggle.
    - **History (N)** toggle: time, the step (raised, endorsed, returned, declined, resubmitted, approved, approved (narrowed), "approved by the {intel_cell} lead (urgent)" for the Intel lead's fast-lane approval, rerouted, denied, executed, failed), "by {name}", and the note.
    - Footer (status `endorsed` only): **Approve** (primary) and **Deny**. When the reader raised or resubmitted the request and the organization does not allow self-approval (2.9), the footer reads "You raised this request: someone else decides on it." instead.
  - **Approve** opens a dialog titled "Approve: {action} on {target}".
    - **Scope**, a radio group: **Approve as requested** (shows the requested scope, or "No scope given") or **Approve with a narrower scope** (shows a required textarea, `Approved scope`, filled in with the requested scope to edit).
    - **On whose authority**: **My own authority** (the default; nothing more to say) or **The customer's approval**, with **Who at the customer approved it** (placeholder "Name and role"), **How it was given** ("Choose…", then In person, Phone or video call, Chat or message, Email, Meeting, Ticket or change request, Another way), **When (empty for now)** (a local date and time; empty means the server's clock) and **Reference (optional)** (placeholder "Ticket number, email subject"). For an action that needs the customer's approval (3.9), **My own authority** is disabled, the second is chosen, and "This action needs the customer's approval." shows.
    - **Note for the executor (optional)**.
    - The confirm button reads **Approve as requested** or **Approve narrower scope**. It is disabled while something is missing, and the reason shows as text beneath the form, which the button points to: "Write the narrower scope", "Say who at the customer approved it", "Say how it was given", or "The time can't be in the future".
    - On success the toast reads "Approved; routed to {group}", and the request appears in the Gold Tasks of users in that group.
    - Effects: a narrowed scope identical to the requested one is not stored as narrowed. The board gets "{action} on {target}: approved[, with the customer's approval: {who}, {how}, {YYYY-MM-DD HH:MM} UTC ({reference})][ with a narrower scope: …]; routed to {group}." The `action_request.approved` webhook fires (urgent when the request is urgent). The action is audited as `action_request.approved`.
    - Errors: 409 "Only an endorsed request can be approved" or "This action request is {status}, so that step is not open to it"; 409 "Someone else must decide on a request you raised" when self-approval is off; 422 for an authority the server refuses, such as "Say who at the customer approved it, and how", "{action} needs the customer's approval: say who gave it, and how", or "The authority can't be given in the future".
  - **Deny** opens a dialog titled "Deny: {action} on {target}".
    - **Reason** is required (placeholder "Why this should not go ahead, or what would change your mind"). Beneath it: "The team keeps investigating; they can raise a new request."
    - **Deny** (danger) is disabled until a reason is typed.
    - On success the toast reads "Denied; the team sees your reason".
    - Effects: the board gets "…: denied." with the reason, and the action is audited as `action_request.denied`. The `action_request.denied` webhook fires, with the reason as `note`.
    - Errors: 409 "Only a request the {intel_cell} has endorsed can be denied" (the server refuses a request still with the {intel_cell}, as the UI offers **Deny** only on endorsed requests) or "This action request is {status}, so that step is not open to it"; 409 "Someone else must decide on a request you raised" when self-approval is off. The server itself does not require a reason.
    - Both dialogs stay open on error and show an error toast. A dialog also stays open when the request leaves "endorsed" while it is open (another manager decided it), and says "This request is no longer awaiting approval: it is now {status}. {name} decided it.", with the status label in lower case ("it is now approved, executing") and the second sentence only when a decider is known; deciding then gets the server's 409.
- **States:**
  - Loading: a spinner.
  - Empty: "No action requests are waiting for approval" (awaiting tab) or "No action requests yet".
  - A failed load shows "Could not load the action requests" with **Try again**.
  - Cards for requests not in `endorsed` status are read-only.
- **Live updates:** refetches on every `mgmt` message, among them the `actions` message of each step on a request (raise, endorse, return, decline, resubmit, approve, deny, execute, fail, and a re-route by the action catalog).

<!-- src: management/ActionsPage.tsx, management/actions/, shared/actions/ApprovalFields.tsx, shared/actions/AuthorityFields.tsx, shared/actions/authority.ts; backend actions/routes/requests.py (mgmt_requests, approve, deny), actions/access.py (may_approve), actions/decisions.py (approve, deny), actions/authority.py (resolve, sentence) -->

### Dialogs and drawers

- **Confirm dialog** (shared): a title, a body, **Cancel**, and a confirm button (primary, or red for danger). The confirm button shows a spinner while busy.
  - The dialog closes after the action succeeds. If it fails, the dialog stays open and shows the error inside it (Accept, bulk Accept); the user can retry or cancel.
  - Escape, the X button, or a click on the backdrop closes it.
- **Feedback dialog** (Return and Request an update): a wide modal.
  - The intro text.
  - **Feedback** (placeholder "What needs to change, in a sentence or two").
  - **Questions**: numbered inputs with the placeholder "A question for the team".
    - Enter inserts a new question below and moves the cursor into it. **Remove question** (trash) is disabled when there is a single empty row. **Add question** adds one at the end.
    - The hint reads "The team sees your feedback and questions pinned at the top of their board."
  - **Cancel**, and the confirm button. It is disabled until there is feedback text or at least one non-blank question; blank questions are dropped.
  - The dialog stays open on error.
  - The server requires the same: 422 "A return needs feedback or at least one question".
- **Suggest dialog** ("Suggest a change to a report", wide): opened from a version's Comments panel, the live investigation's side panel, or a detail row.
  - The intro: "The team sees your suggestion on their board and can apply it in one click while the report is with them, or decline it with a reason."
  - **Report** select: this version (labelled "KEY (version N)", or "This report" while loading) when it is not among the live investigation's reports, plus every report with a visible version ("KEY (Txxxx)", or "KEY" without a technique). Without a preselected version, the first report is chosen. Changing it clears the field choice.
  - **Suggestion** (segmented): **Add a detail to the report** or **Remove a detail from the report**. Switching clears the field choice, and switching to remove also clears the chosen detail unless it is already on the report.
  - **Detail from the investigation** or **Detail on the report**: a list box 3 to 8 rows tall showing "Type: value". In add mode, details already on the report are marked "(already on the report)".
    - A **Filter** input appears when there are more than 10 choices, or while a filter is typed. It matches the value or the type label.
    - Empty: "No details match." or "This report lists no details."
  - **Where it belongs (optional)** (add mode only): **Supporting detail**, plus the report's observable fields that accept the chosen type. Hint: "Leave as supporting detail if unsure; the team can place it."
  - **Why (optional)** (placeholder "A sentence on why this matters").
  - **Cancel**, and **Send suggestion**, enabled once a report and a detail are chosen. In remove mode the detail must be on the report.
    - On success the toast reads "Suggestion sent; the team applies or declines it" and the dialog closes. On failure an error toast shows and the dialog stays open.
    - It creates a Management card on the board, anchored to the report, with an open suggestion. The team can apply it only while the report is editable (draft or returned). The team or Intel can decline it, with a required reason.
  - States:
    - Loading: a spinner.
    - "This investigation is not available to you." when the live view is refused (404 or 403). Any other failure shows "Could not load this investigation" with **Try again**.
    - If the chosen report fails to load, "Could not load this report" with **Try again** stands in place of the **Detail on the report** list (remove mode) or of **Where it belongs** (add mode).
    - "No report from this investigation has reached you yet, so there is nothing to suggest a change to."
  - Server errors: 422 "A suggestion needs the report it applies to", 422 "A suggestion must tie or untie an observable", 404 "The TTP report was not found" (also for a report of another team), 409 "The board is closed".
- **Replay overlay** (full screen; it locks page scroll). There are three variants.
  - **Version replay**: the player with the title "{KEY} {technique}" and the subtitle "{team} · version N". The **Board** link in the description card points to `/management/i/:id` (a full page load) only for the version's investigations; other boards show as plain text.
  - **Actor replay**: a top bar with the actor name, a segmented **Accepted reports** / **Include awaiting decision** control (it refetches with pending versions), and **Close**.
    - In a shared-network organization: one player, "Across the common operating picture".
    - In separate enclaves: tabs per team, ordered by team name (each with its step count), when there is more than one team, and the subtitle "{team} · enclave i of n" (just "{team}" with one).
    - Empty: "Nothing to replay" with "No accepted reports for this actor yet."
  - **Brief replay**: the bar "{actor} · brief vN", "as published", and **Close**. It uses the frozen keyframes.
  - In the actor and brief replays, the **Board** link always points to `/management/i/:id` (a full page load); the page itself says when the board is not available.
  - While loading: "Preparing the replay…". On error: "Could not load the replay" with the server's message, **Try again**, and **Close**.
  - **Player controls:**
    - The TLP marking, and **Close replay** (X; hidden in presentation mode).
    - Map buttons: **Zoom in**, **Zoom out**, and **Toggle fit all**, whose tooltip alternates between "Fit everything" and "Follow the action".
    - State legend: **Untouched**, **Touched**, **Compromised**, **Contained**.
    - **Description card**: before play it shows "Ready", "N steps", and "Press play (space) to watch what happened, in order. Use the arrow keys to step." During play it shows:
      - the kind (Delivery, Connection, Execution, Sign-in, Persistence, Movement, Discovery, Exfiltration, Containment, or Activity), "N events" when the step groups more than one, and "time unknown" when its time is;
      - the title and the management text;
      - **Technique** (id and gloss), **Report** (key and vN), **Actor**, **Who** (when it differs from the actor), **When** ("Time unknown" without a time), and **Board**;
      - in a version replay, the step's released evidence, at most 6: images as thumbnails, text excerpts and files as rows naming their kind ("Text excerpt", "File") and caption (actor and brief replays carry no evidence);
      - the device key.
    - Transport: **First step** (Home), **Step back** (←), **Play/Pause** (space), **Step forward** (→), **Last step** (End).
    - "Step n of N", the UTC time, and the elapsed time.
    - **Scrub through steps** slider, with tick marks (click a tick to jump; the first-contact tick is marked).
    - **Speed**: **Slow**, **Normal**, **Fast**.
    - **Loop**.
    - **Pause on each step (narrated briefings)**.
    - **Time-proportional slider**.
    - **First contact** ("Jump to first red-to-blue contact"; shown only when there is one).
    - **Move the description card** (right ↔ bottom).
    - **Presentation mode (F)**: browser full screen of the player, or a CSS fallback when full screen is refused.
- **Edit history**: from **edited** on a card in the live investigation's Activity tab or a version's Comments panel, as on the board (Part 9).

<!-- src: shared/ui/Modal.tsx, shared/ui/Confirm.tsx, management/FeedbackDialog.tsx, management/QuestionsEditor.tsx, management/ReplayOverlay.tsx, management/SuggestDialog.tsx, management/useSuggestForm.ts, management/version/VersionReplay.tsx, management/actors/ActorReplay.tsx, management/actors/BriefReplay.tsx, management/actors/ReplayBody.tsx, shared/replay/ReplayPlayer.tsx, shared/replay/ReplayCard.tsx, shared/replay/ReplayBar.tsx, shared/replay/ActorReplayView.tsx, shared/board/EditedLabel.tsx; backend ttp/service.py (comment, resolve_suggestion), ttp/replay.py (actor_replay), reports/keyframe_steps.py -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| Ctrl+Enter / Cmd+Enter | Any Management comment box | **Post comment** (once: nothing while a post is in flight) |
| Enter | A question input in the Feedback dialog | Insert a new question below and move to it |
| Enter | A focused Scoreboard row (Dashboard, team view) | Scroll to that team's section |
| Esc | Any modal | Close it (no save) |
| Esc | An open menu (Export, user menu, area switcher) | Close the menu |
| Space | Replay overlay | Play / pause |
| → / ← | Replay overlay | Step forward / back (pauses) |
| Home / End | Replay overlay | First / last step |
| F | Replay overlay | Toggle presentation (full-screen) mode |
| Esc | Replay overlay, not in full screen or presentation mode (also while it loads or failed) | Close the replay |

Replay keys are ignored while focus is in an input, textarea, or select, and while another modal is open.

<!-- src: management/CommentBox.tsx, management/QuestionsEditor.tsx, management/dashboard/Scoreboard.tsx, management/ReplayOverlay.tsx, shared/ui/Modal.tsx, shared/ui/Menu.tsx, shared/replay/useReplay.ts, shared/replay/ReplayPlayer.tsx -->

---

## 12. Gold portal

**Who reaches the bundle.** A user with the org role `gold`, or any user with at least one executor group (`apps_for`, `core/me.py:27`). A `gold` user with no executor groups is treated as being in the group `gold` (`core/principal.py:135-137`). The area name in the header is `{gold}` (default "Gold team", exercise "Gold cell").

**What each kind of user can do.**
- **Gold role:** sees **Assistance** (every question in the organization) and **Tasks** (requests routed to their groups, once approved, and what came of them). Can read a board while it has an open or answered question, or an approved task routed to one of their groups.
- **Executor groups without the Gold role** (for example a `netops` user): sees only **Tasks**; `/gold/` redirects to `/gold/tasks`. They record outcomes on tasks routed to their groups, and read the board behind a task while it is approved, exactly as Gold does. They never see the assistance queue, cannot reply to or resolve questions, and cannot open a board that only has an Ask-Gold question.
- The Gold area shows no TTP reports or versions, and the API refuses Gold a board's version list (403). On a board it reads, Gold sees only the evidence its tasks cite, and lists only its tasks among the board's action requests.

**Navigation, in order.**
- **Assistance** (`/gold/`; Gold role only). The badge counts questions in status `open`.
- **Tasks** (`/gold/tasks`). The badge counts approved tasks waiting.

A badge is hidden when its count is 0. Detail routes are `/gold/assistance/:id` and `/gold/b/:id`. Any other path redirects to `/gold/`.

**Live updates for the whole bundle.** The bundle subscribes to the SSE topic `gold`. Any message invalidates every Gold query (prefix `["gold"]`), debounced by 150 ms, with a 20 s poll while the stream is down. Publishers: an action request changes status (raise, endorse, return, decline, resubmit, approve, deny, execute, fail) or is re-routed by a change to the action catalog; a question is asked, answered, or resolved.

### Assistance — `/gold/?tab=&platform=`

- **Who:** the Gold role. Others are redirected to `/gold/tasks`.
- **Purpose:** The queue of questions teams asked from their boards with "Ask {gold}".
- **Layout:**
  - The title **Assistance** and the subtitle 'Questions asked from boards with "Ask {gold}". Reply in the thread; the team sees your answer on their board.'
  - A platform filter on the right.
  - Tabs and a list.
- **Interactions:**
  - **Platform select** (`Filter by platform`): shown when any question names a platform, or while one is chosen (it stays listed even when no question names it any more). **All platforms**, then the platforms in alphabetical order. Saved in `?platform=`. The page loads every question once and filters by status and platform in the browser.
  - **Tabs:**
    - **Open** (the default; clears `?tab=`)
    - **Answered** (Gold has replied but not resolved)
    - **Resolved**
    - **All**
    - Counts on Open, Answered, and Resolved respect the platform filter. All has no count.
  - **Question row** (a link to `/gold/assistance/:id`):
    - a platform badge (when the question names one), a status badge (**Open**, **Answered**, **Resolved**), and "{team} · #N title";
    - the question;
    - "{asker} · asked X ago", plus " · resolved by {name} X ago".
    - Rows are ordered oldest first.
- **States:** Loading: a spinner. Empty: "No open questions" (Open tab) or "Nothing here". A failed load shows "Could not load the questions" with **Try again**.
- **Live updates:** refetches on `gold` messages.

<!-- src: gold/AssistancePage.tsx (AssistancePage), gold/AssistStatusBadge.tsx, gold/data.ts, gold/GoldApp.tsx; backend actions/routes/assistance.py (gold_assistance) -->

### Question thread — `/gold/assistance/:id`

- **Who:** the Gold role. The page looks the question up in the Assistance list. For others, the list call is refused (403), so the page shows "Question not found". Any other failed load shows "Could not load this question" with **Try again**.
- **Purpose:** Read a team's question in context and reply in-thread, or resolve it.
- **Layout:**
  - **Assistance** back link.
  - Header: platform badge (when the question names one), status badge, "asked by {name} {time}", the question as the title, and a link to the board ("{team} · #N title", to `/gold/b/:id`).
  - The conversation.
  - The composer, or a resolved note.
  - A toggle to show the rest of the board.
- **Interactions:**
  - **Conversation:**
    - The question card (highlighted).
    - If the question was asked about a card, "Asked about a card on the board:" followed by that card.
    - Then every card that replies to the question card: team follow-ups and Gold replies.
    - All cards are read-only, with chips disabled.
  - **Composer** (shown unless the question is resolved):
    - **Reply as {gold}** textarea (placeholder "Steps, the console path, or what to send you; the team sees this on their board").
    - **Reply** (primary; Ctrl/Cmd+Enter): posts a Gold card replying to the question, sets the status to **Answered**, toasts "Reply posted to the board", and clears the posted text (anything typed after it while it was posting stays).
    - **Reply and resolve**: the same, but sets **Resolved** and toasts "Replied and resolved".
    - **Resolve without replying** (ghost): no confirmation. It sets **Resolved**, toasts "Resolved", and navigates to `/gold/`.
    - The reply buttons are disabled while the box is empty. All three are disabled while any action is running.
    - Server errors, shown as error toasts: 422 "Write the reply"; 409 "This question is already resolved" when replying to a resolved question; 409 "The board is closed" when replying on a closed or merged board (resolving still works).
  - **Resolved note:** "Resolved by {name or {gold}} {time}."
  - **Show / Hide the rest of the board (N cards):** expands the full card stream, with the question card highlighted; a card that is text evidence no task of the user's cites shows no text, as on the board page. Hidden when the board cannot be read.
- **States:**
  - Loading: a spinner.
  - "Question not found".
  - When the board is no longer readable, a warning: "The board is no longer readable from here (the question may have been resolved)." This happens right after resolving, if no other open question or task keeps the board readable (the server refuses the board's cards, 403 or 404).
  - Any other failure to load the board's cards shows "Could not load the board" with the error and **Try again**, and no board toggle. A failed timeline shows "Could not load the board's timeline" with **Try again** (until it loads, event cards show only their text).
- **Live updates:** the page subscribes to `inv:{investigation id}`, so team replies appear live. It also refetches on `gold` messages.

<!-- src: gold/ThreadPage.tsx, gold/ThreadConversation.tsx, gold/ThreadComposer.tsx, gold/RestOfBoard.tsx; backend actions/routes/assistance.py (gold_reply, gold_resolve), actions/assistance.py (gold_reply, resolve_assistance), boards/guards.py (require_postable), core/scoping.py (_gold_clause) -->

### Tasks — `/gold/tasks`

- **Who:** the Gold role or any executor group. It lists requests routed to the user's executor groups in status approved, executed, or failed. `GET /gold/tasks?status=` lists only those states: another status asked for (`raised`, say) lists nothing, so a request not yet approved never reaches the executors. Any member of the group can record the outcome and open the board, with or without the Gold role.
- **Purpose:** Approved action requests to carry out. The executor records the outcome when done; the investigation gets a containment event automatically.
- **Layout:**
  - The title **Tasks** and the subtitle "Approved action requests routed to {groups or 'your groups'}. Record the outcome when done; the investigation gets a containment event automatically.", the user's groups in alphabetical order, separated by commas.
  - Tabs and task cards.
- **Interactions:**
  - **Tabs:** **To do** (approved) and **Completed** (executed or failed, newest execution first). Each shows a count. Local state only. To do lists urgent first, then oldest approval first.
  - **Task card:**
    - Header: **URGENT** (on To do only; it pulses unless reduced motion is on), the status badge (**To do**, **Executed**, **Failed**), the executor group, and "approved X ago" (hovering shows the full time). An urgent task to do also has a solid red border with a soft red glow.
    - What: the action label · platform.
    - Target: a system pill with "our system", "outside system", or "attacker system" and the role, plus identifier chips (the typed target and up to 6 of the system's identifiers). Or the raw target text.
    - Scope box: **Scope** or, when Management narrowed it, **Scope narrowed by {management}** with the approved scope and "Requested: ~~original~~". "not specified" when there is no scope.
    - **Approved by** (name, time, on whose authority when it was not the approver's own, decision note).
    - **Endorsed by** ({name} ({intel_cell}), time, Intel note), once endorsed.
    - **Why** ("—" when blank).
    - **Investigation**: a link to `/gold/b/:id` ("{team} · #N title") and "raised by {name}".
    - Once done: an outcome box, "**Executed** or **Failed** by {name} {time}", and the outcome text.
    - Footer (To do only): **Mark executed** (primary) and **Mark failed**.
  - **Mark executed** opens a dialog titled "Executed: {action} on {target}".
    - **Outcome notes** is optional (placeholder "What was changed, where, and how you confirmed it (rule ID, ticket, verification)").
    - The note reads: "The time of execution is recorded now. The investigation gets a containment event and the system shows as contained on the map."
    - **Record execution** toasts "Executed; the containment event is on the investigation".
    - Effects:
      - A containment event is added at the current time on the target system (with the user or process as principal when the target was one).
      - The system shows as contained on the team's map. In a shared-network organization, containment propagates to the same machine in every team's map through the COP.
      - The board gets "{action} on {target}: executed by {group}." plus the notes. The `action_request.executed` webhook fires with `success: true`, and the action is audited as `action_request.executed`.
  - **Mark failed** opens a dialog titled "Failed: {action} on {target}".
    - **What happened (required)** (placeholder "Why it could not be done and what was tried").
    - **Record failure** (danger) is disabled until text is typed. It toasts "Recorded as failed; the team and approvers are notified".
    - The board gets "{action} on {target}: FAILED by {group}." plus what happened. The `action_request.executed` webhook fires with `success: false`, and the action is audited as `action_request.failed`. No containment event is added.
    - Server errors for both dialogs:
      - 409 "This action request is {status}, so that step is not open to it" when someone else already recorded it.
      - 403 "This task is routed to {group}".
      - 422 "Record what happened" for a failure without notes.
      - 404 "The action request was not found" for a task routed to a group the user is not in.
    - Both dialogs stay open on error. A dialog also stays open when someone else in the group records the task while it is open, and says "This task is no longer to do: {name} recorded it as {executed|failed}."; recording it then gets the server's 409.
- **States:**
  - Loading: a spinner.
  - Empty: "No tasks waiting" with "Approved requests for your groups appear here immediately.", or "Nothing completed yet".
  - A failed load shows "Could not load your tasks" with **Try again**.
- **Live updates:** refetches on every `gold` message, among them the `tasks` message of each step on a request.

<!-- src: gold/TasksPage.tsx, gold/TaskCard.tsx, gold/TaskDetails.tsx, gold/TaskTarget.tsx, gold/OutcomeDialog.tsx, gold/data.ts, shared/actions/authority.ts (authoritySentence); backend actions/routes/requests.py (gold_tasks, task_executed, task_failed), actions/access.py (get_request), actions/execution.py (mark_executed, mark_failed), actions/views.py (SYSTEM_IDENTIFIERS_SHOWN), cop/propagation.py (propagate_containment) -->

### Board (read-only) — `/gold/b/:id`

- **Who:** the Gold role, while the board has an open or answered question, or an approved task routed to one of the user's groups; an executor without the Gold role, while the board has an approved task routed to one of their groups. Otherwise: "This investigation is not readable" with "{gold} can read an investigation while it has an open question or task for you."
- **Purpose:** Read the board behind a question or task: the stream and the timeline. Gold does not see TTP reports.
- **Layout:**
  - A **Back** button: browser back, or `/gold/` when there is no history.
  - Header: status pill, "{team} · #N · opened X ago · last activity Y ago", the badge **read only**, the title, "Current read: {hypothesis}", and the summary.
  - A "why you can read this" box.
  - A view switch, then the stream or the timeline.
- **Interactions:**
  - **Why box** (hidden when there is nothing in it):
    - One link per open or answered question on this board (Gold role only): "Open question ({platform}): {question}" ("Open question: {question}" without a platform), to the thread.
    - One link per approved task for the user: "Task: {action} on {target}", to `/gold/tasks`.
  - **View switch:** **Stream (N)** or **Timeline (N)**, showing "…" while loading. Local state.
  - **Stream:** read-only cards, oldest first, with chips disabled. An image or file card whose evidence one of the user's tasks cites (approved, executed or failed) opens the image in a new tab or links to the download; any other image or file card shows its text only (the server sends it without its evidence). A card that is text evidence no task of the user's cites comes with no text (1.3 note 3) and says "Evidence no task of yours cites; its text isn't shown here." A card edited since it was posted shows **edited** (not one whose text is withheld), which opens its **Edit history** (Part 9). Empty: "No cards yet".
  - **Timeline:** event summaries using the analyst description, with "**For management** {management description}" underneath and the event's observables. Empty: "No timeline events yet".
- **States:** Loading: a spinner. Not readable (404): as above. Any other failed load shows "Could not load this investigation" (or "Could not load the cards", "Could not load the timeline" inside the view) with **Try again**.
- **Live updates:** the page subscribes to `inv:{id}` and refetches the header, cards, and events on board changes. It also refetches on `gold` messages.

<!-- src: gold/BoardPage.tsx, gold/WhyGoldSees.tsx, gold/data.ts, shared/board/CardView.tsx, shared/board/EventSummary.tsx, shared/board/EditedLabel.tsx; backend boards/routes/boards.py (get_board), boards/routes/cards.py (list_cards, _cards_evidence), reports/live_cards.py (withheld_card, hides_text), core/scoping.py (can_read_investigation, _gold_clause, readable_evidence) -->

### Dialogs and drawers

- **Outcome dialog** (Mark executed / Mark failed): described under Tasks. It closes with Escape, X, a backdrop click, or **Cancel**.
- **Edit history**: from **edited** on a card in the board's stream, or in a question's thread, as on the board (Part 9).
- Gold has no other modals.

<!-- src: gold/OutcomeDialog.tsx, shared/board/EditedLabel.tsx, shared/ui/Modal.tsx -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| Ctrl+Enter / Cmd+Enter | Thread composer | **Reply** (does not resolve; nothing while a reply or resolve is in flight) |
| Esc | Outcome dialog, Edit history | Close (no save) |
| Esc | Open menu (area switcher, user menu) | Close |

<!-- src: gold/ThreadComposer.tsx, shared/ui/Modal.tsx, shared/ui/Menu.tsx -->

---

## 13. Admin

**Who reaches the bundle.** Users with the org role `admin` only (`apps_for`, `core/me.py`). Every `/v1/admin/*` route except `GET /admin/audit/mine` (everyone's own entries) returns 403 "Only an administrator can do this" to anyone else (`admin/access.py`, `admin`). An admin manages only their own organization. The header area name is always **Admin**.

**Navigation, in order.**
1. **Organization** (`/admin/`)
2. **Pipeline**
3. **Users**
4. `{workspaces}` (default **Workspaces**)
5. **Integrations**
6. **Action catalog**
7. **Observable types**
8. **ATT&CK**
9. **Audit**
10. **Agent log**
11. **Export**

No nav item has a count. Any other path redirects to Organization.

**Live updates.** Admin subscribes to no SSE topic, so the live indicator always shows connected. Data refreshes when the window regains focus or a page is opened again, once it is more than 5 s old, and after the admin's own saves.

### Organization — `/admin/`

- **Who:** Admin.
- **Purpose:** Organization-wide settings and display labels.
- **Layout:**
  - The title **Organization** and the subtitle "{slug} · {org id}".
  - **Discard changes** and **Save** at the top right.
  - Two columns.
    - Left: **General**, **Indicators and the network**, **{Management}**, **Investigation coach and models**, **Play mode and exports**.
    - Right: **Display labels**, **Retention and legal hold**, **Investigation boards**, **Firm kit**, **Archive the incident**.
- **Interactions:**
  - **Save** (primary) is disabled until something changes.
    - Client validation, shown as error toasts:
      - "Local accounts can't be turned off: SSO (OIDC) is not configured on this server" (see **Local accounts** below).
      - "Retention must be a whole number of days" (not a positive integer).
      - "Cluster window must be a whole number of seconds" (not a non-negative integer).
      - "The coach's model answers per hour must be a whole number from 0 (no limit) to 1000, or empty for the default" ("per day", 10000).
    - Save sends every field at once, not just the changed ones. It then refetches the organization and reloads `/v1/me`, so labels change across the open shell immediately. The toast reads "Organization settings saved".
    - It is audited as `admin.organization.updated`, with `fields` listing every top-level key sent (`settings` as one key; a blank retention as `clear_retention`), and `management_view` `{from, to}` when that changes (3.12).
    - Server errors (nothing is saved):
      - 422 "The coach mode must be one of …", 422 "The model policy must be one of …"
      - 422 "The IOC mode setting must be one of …", 422 "The network model setting must be one of …", 422 "The Management view setting must be one of reviewed, live"
      - 422 "The replay step window must be a whole number of seconds from 0 to 86400" (the browser doesn't check the upper bound)
      - 422 "{x} is not a DNS suffix: write it as corp.example.com", 422 "Name at most 50 internal domains"
      - a retention over 1,000,000 days: 422 with the field list (the browser checks only that it is at least 1)
      - 422 "Local accounts can't be turned off: SSO (OIDC) is not configured on this server, so nobody could sign in, including you".
  - **Discard changes** (shown when anything changed): reverts the form to the saved values.
  - **Firm kit** (3.13) works apart from the form: neither button needs **Save**.
    - The panel reads: "The organization's setup as one file: settings, pipeline, action catalog, the question bank and data sources, TTP templates, curated threat actors with their briefs, and the requirements on the list. It holds no boards, evidence, reports, teams or people. Import a kit only into a new incident's organization, before its first board."
    - **Export kit** downloads the kit and toasts "Kit downloaded; the export is recorded in the audit log".
    - **Import kit** opens a file picker (`.json`), then a confirmation, **Import this kit?**: "{file name} replaces this organization's settings, pipeline, action catalog, question bank, data sources, canned questions and TTP templates with the kit's, and adds its threat actors and requirements. Nothing is saved if any part of the kit is refused." (**Cancel**, **Import kit**). On **Import kit**, a callout reads "Imported the kit: {n} settings, {count} {part}, …." (green), and, when anything was left out, "Left out:" with one line per item, "{part}, {item}: {reason}" (amber), then any notes; **Dismiss** closes it. Every admin page's data and `/v1/me` reload, so the form shows the kit's settings and the shell its labels. A refusal (409 for an organization with boards, 422 for a kit it refuses) keeps the dialog open with the server's reason, and changes nothing.
  - Leaving the page with unsaved changes gives no warning.
  - A reload of the settings (the window regaining focus, or after **Save**) keeps each unsaved edit, label by label, and takes every other setting fresh, so another admin's change, or the {intel_cell} pausing the coach, never drops what is being typed.
  - **Archive the incident** (2.20) acts at once; it is not part of the draft that **Save** sends.
    - While the incident is live: "At the end of the incident, archive it before building the close-out package and the handover. Everything stays readable and downloadable, but the incident's data can't change until it is unarchived, and background work for it waits." Then **Type the organization's name to confirm** (a text field) and **Archive incident** (danger), disabled until the field holds the organization's name exactly (spaces around it ignored). It posts `/admin/organization/archive`, refetches the settings, reloads `/v1/me` so the banner shows, and toasts "The incident is archived and read-only". A refusal is a toast, and the panel stays as it was.
    - While archived: a warning callout, "Archived {date and time} by {name}: the incident's data can't change until it is unarchived. These settings, people, service accounts and webhooks still can." ("the command line" when the operator archived it), and **Unarchive**, which posts `/admin/organization/unarchive`, refetches and reloads the same way, and toasts "The incident is live again".
    - Meanwhile **Save** still works: the organization's settings control the deployment, not the incident's data (2.20).

**Every setting on this page:**

| Section | Control (exact label) | Options | Default | Effect |
|---|---|---|---|---|
| General | **Organization name** | Free text, up to 200 characters | Set when the organization is created | Shown in the user menu, the sign-in area picker, the Management Dashboard subtitle, PDF/DOCX/HTML exports and the storyboard, and as the STIX identity. A blank field keeps the old name. Over 200 characters: 422 'The field "name" can have at most 200 characters'. |
| General | **Local accounts** (toggle). Hint: "Allow email and password sign-in. Turn off to require SSO (OIDC)." Below it, a status line: "SSO (OIDC) is configured on this server." or "SSO (OIDC) is not configured on this server (BLUEMELD_OIDC_* settings)." | on / off | on | Off: every local sign-in is refused like a wrong password (401 "The email or password is wrong"). OIDC is configured only by server environment variables (`BLUEMELD_OIDC_*`), not here. Without OIDC the toggle is disabled while on, with the hint "Allow email and password sign-in. SSO (OIDC) is not configured on this server, so local accounts must stay on: turning them off would lock everyone out, including you."; Save would toast "Local accounts can't be turned off: SSO (OIDC) is not configured on this server", and the server refuses it too (422). With OIDC, switching it off shows a warning: "Everyone, including you, will have to sign in with SSO. Check that your own SSO sign-in works before you save." |
| Indicators and the network | **Who decides what is an IOC** (radio) | **The review cell confirms indicators** (`fusion_confirms`), hint "When an analyst flags something as an indicator of compromise, it becomes a candidate. It counts as an IOC (in bulletins and MISP/STIX exports) only once the {intel_cell} confirms it."; **Analysts' flags count at once** (`review_cell`), hint "An analyst's flag makes it an IOC immediately; the {intel_cell} reviews the flags and can clear any of them." | `fusion_confirms` | `fusion_confirms`: a team's IOC flag makes the observable a *candidate*; it counts as an IOC (bulletins, MISP/STIX) only once the Intel cell confirms it. `review_cell`: a team's flag makes it an IOC at once (unless the Intel cell rejected it before); the Intel cell can clear it. Existing flags are not recomputed. |
| Indicators and the network | **How the teams' networks relate** (radio) | **Separate enclaves (typical for exercises)** (`separate_enclaves`), hint "Each team defends its own copy of the network. Linking a team's system to the common operating picture shares nothing between teams, and a threat actor's replay shows one tab per team."; **One shared network** (`shared_network`), hint "All teams work on the same machines. A linked system is the same machine for everyone: containment, identifiers, and merges on one team's system reach every team and the common operating picture, and a threat actor's replay plays on one map." | `separate_enclaves` | Separate: linking a team's system to the COP shares nothing between teams, and an actor replay shows one tab per team. Shared: a linked system is the same machine for every team; containment, identifiers, and merges reach every team and the COP; an actor replay plays on one COP map. It also changes the Management COP subtitle. While the choice differs from the saved one, a warning shows: "This changes what existing links to the common operating picture mean. It is best set before teams start linking systems." |
| Indicators and the network | **Internal DNS domains** (text, placeholder `corp.example.com, halcyon.test`; hint "Names under these are your machines (fs-01.corp.example.com is FS-01), not public domains. Separate them with commas; up to 50.", the number from `internal_domains_max`) | DNS suffixes, separated by commas, spaces or lines | none | Saved as `settings.internal_domains` (3.11), trimmed, lower-cased and without repeats; the field shows them back joined with ", ". A refused entry toasts the server's reason and nothing is saved. |
| {Management} | **What {Management} sees** (radio) | **Reviewed work only (a white cell)** (`reviewed`), hint "{management} opens a team's {investigations} only once a report it has received relies on them, so it judges what the teams reported."; **Everything, live (an incident commander)** (`live`), hint "{management} can open every team's {investigations} as they are right now, read-only, from its own list. Evidence is still released to it one item at a time." ({investigations} in lower case) | `reviewed` | Which of the teams' boards {Management} may open live (3.12). |
| {Management} | **The {intel_cell} lead may approve urgent action requests** (toggle). Hint: "On {management}'s word, given outside BlueMeld: the lead approves an urgent request before endorsing it, and records whose instruction it was. Turn it off when {management} must decide every request, as a white cell may." | on / off | on | On: the lead approves an urgent request before endorsing it, on {Management}'s word, recording whose instruction it was (2.9). |
| {Management} | **Let people decide on their own action requests** (toggle). Hint: "Off, someone other than the person who raised a request endorses, returns, declines, approves or denies it. On, for a team too small for that, each such approval is audited." | on / off | off | Off: someone other than whoever raised the request (or resubmitted it) decides on it; they themselves get 409 "Someone else must decide on a request you raised". On: their endorsement or approval is audited as `action_request.self_approved` (2.9). |
| Investigation coach and models | **Coach mode** (select) | **Training**, **Guided**, **Operational** | Operational. `create-org --exercise` sets Training. | Training: "Socratic only: no queries, no technique names (exercise default)". Guided: "Up to three candidate techniques; no query syntax". Operational: "May draft labelled queries, name techniques, and propose containment (real-world default)". The hint under the select changes with the choice. |
| Investigation coach and models | **Lock the coach mode** (toggle). Hint: "When locked, workspace-level coach mode overrides are ignored." | on / off | on | On: every workspace uses the organization mode. Off: a workspace's **Coach mode override** applies. |
| Investigation coach and models | **Model policy** (select) | **Cloud**, **Local only**, **Off (no AI)** | Off | Cloud: "Cloud models allowed, with a local fallback if one is configured". Local only: "Only the organization's OpenAI-compatible local endpoint". Off: "No model calls; the coach falls back to the question bank". With Off, diagram uploads to the map agent fail ("…model policy is off, so diagrams cannot be read. Upload a CSV asset list instead."), the plain-language rewrite returns 409 "The plain-language rewrite needs a model; this organization's model policy is off", and campaign drafts fall back to an outline. |
| Investigation coach and models | **PII redaction** (toggle). Hint: "Redact emails, phone numbers, and card numbers before any model call; the mapping stays on the server." | on / off | off | Regex redaction (email, phone, US SSN, card numbers) of coach, rewrite, and campaign-draft prompts. Diagram images sent to the map agent are not redacted; under the Cloud policy the Environment page warns before one is sent (4.13). |
| Investigation coach and models | **Show why the question bank asked** (toggle). Hint: "Under a question-bank answer, the team sees why each question was asked (the question's words, a gap on the board, the hunt's next step). In training this can hint at the answer, so it is off by default; the agent log always shows the reasons." | on / off | off | Saved as the setting `coach_show_reasons` (5). |
| Investigation coach and models | **Model answers per person**: **Per hour** and **Per day** (whole numbers; an empty box is the default, which it shows as its placeholder, "Default (10)"). Hint: "How many coach answers each person may have from a model in any hour, and in any 24 hours; 0 means no limit, and an empty box the default. Once a person reaches either, the coach answers them from the question bank, and the plain-language rewrite (which needs a model) is refused until there is room again." | 0 to 1,000 per hour; 0 to 10,000 per day | 10 per hour, 50 per day | The coach's model allowance (5). A limit the organization never set shows empty and is saved as null, so saving another setting doesn't fix the default as its own; emptying a box puts it back to the default. Saving another value is refused before it is sent: "The coach's model answers per hour must be a whole number from 0 (no limit) to 1000, or empty for the default" ("per day", 10000). |
| Investigation coach and models | **Models**: one select per task (**Coach, training mode**, **Coach, guided mode**, **Coach, operational mode**, **Plain-language rewrite**, **Network diagram reading**, **Campaign theory draft**). Hint: "The Claude model each task asks when the model policy allows cloud models. A larger model answers better and costs more per answer; the default suits most organizations." | **Default ({the task's default model})**, **Claude Haiku 5.5**, **Claude Sonnet 5.5**, **Claude Opus 5.5**, **Claude Haiku 4.5**, **Claude Sonnet 5** | Default | The model each task asks first (3.3). Only the tasks given a model are saved. |
| Investigation coach and models | (read-only callout) "The {intel_cell} has paused the coach." | — | — | Shown when the Intel console has paused the coach. The admin cannot change this here. |
| Play mode and exports | **Replay cluster window (seconds)** (numeric text, placeholder "default"). Hint: "Blank uses the default: off below 60 events, 300 s at 60 or more. Clustering is forced above 500 events." | Blank, or whole seconds from 0 to 86,400 | Blank | Events within this many seconds of a step's first event join that step. 0 turns clustering off (up to 500 events). Above 500 events the window is at least 300 s. Applied when keyframes are compiled: new versions, board and workspace draft replays, TTP report replays, the Intel replay preview, and campaign, actor and COP replays. Existing versions keep their keyframes. |
| Play mode and exports | **Allow standalone HTML replays for TLP:AMBER+STRICT and TLP:RED** (toggle). Hint: "Standalone replays are self-contained files that can be forwarded. Off by default for restricted markings." | on / off | off | Off: the HTML export of an AMBER+STRICT or RED version returns 403 "TLP:{tlp} versions export as standalone HTML only when an admin enables it". |
| Display labels | One input per concept (11): `workspace`, `workspaces`, `investigator`, `intel_cell`, `management`, `gold`, `bulletin`, `bulletins`, `investigation`, `investigations`, `external_stage`. Each row shows the concept's key and a one-line hint, and its placeholder is the default. The hints, in order: "A team's private board space", "Plural of the above", "Someone who works an investigation", "The review cell (e.g. Fusion cell, CTIA cell)", "The deciding stage", "Tool specialists and remediation executors", "A release from the Intel cell", "Plural of the above", "A team's working board; it produces TTP reports", "Plural of the above", "A stage owned by another service". | Free text; blank means the default | Blank (defaults: Workspace, Workspaces, Investigator, Intel cell, Management, Gold team, Bulletin, Bulletins, Investigation, Investigations, External stage) | The UI reads them everywhere: area names, nav items, page titles, stage labels shown to teams. The API keeps neutral names. The page doesn't send a value equal to the default (exactly, case included), so it is not stored; the server stores any other non-blank value, trimmed. Cards already posted keep the label text they were written with. Intro text: "The UI reads these everywhere; the API keeps the neutral names. Leave a field blank to use the default." |
| Display labels | **Exercise labels** (button) | — | — | Fills workspace "Blue team", workspaces "Blue teams", intel_cell "Fusion cell", bulletin "Advisory", bulletins "Advisories", gold "Gold cell". Other labels and the coach mode are unchanged. Needs **Save**. |
| Display labels | **Reset to defaults** (button) | — | — | Blanks every label field. Needs **Save**. |
| Retention and legal hold | **Retention (days)** (numeric text, placeholder "keep forever"). Hint: "Closed {investigations} older than this are removed by the worker, with their evidence. Blank keeps everything." | Blank, or a whole number from 1 to 1,000,000 | Blank | Hourly, the worker removes each investigation closed more than N days ago, with its evidence objects (where object lock allows) and its coach exchange log, unless the organization or the board is on legal hold. One that holds a TTP report with an accepted version keeps its row (closed, its own text cleared) and those reports with their versions; everything else on it goes (3.6). Each is audited as `retention.removed` by the system, with the board's `number`, and `kept_ttp_reports` when reports were kept. While retention is set and legal hold is off, a warning shows: "Retention permanently deletes closed {investigations} and their evidence after N days. Export the organization first if you need an archive." |
| Retention and legal hold | **Legal hold** (toggle). Hint: "Suspends retention and blocks evidence tombstoning across the organization." | on / off | off | On: retention skips the organization, every tombstone attempt is refused (409 "Legal hold is in effect; evidence cannot be tombstoned"), and so is forgetting a card's edit history. A lead (or an admin, through the API) can also hold a single board. An info callout shows: "Legal hold is on: nothing is deleted by retention and no evidence can be tombstoned until it is lifted." |
| Investigation boards | **Show the what's-next strip** (toggle). Hint: "Under each board's header, for the team: the steps of a hunt (collect, tag, timeline, report, submit), which are done, and one button for the next. Each person can still collapse it." | on / off | on | Off: no board shows the what's-next strip (Part 9) to anyone (`next_steps_strip`, Part 3). |

Settings that exist in the API but are not on this page: `attack_version` (set by the ATT&CK import; the PUT also takes any non-empty string) and `coach_paused` (set by the Intel console).

- **States:** Loading: a spinner with "Loading…". A failed load shows "Could not load the organization settings" with the error and **Try again**.
- **Live updates:** none.

<!-- src: admin/OrganizationPage.tsx, admin/organization/ (hints.ts, orgDraft.ts and the panels), admin/data.ts (LABEL_CONCEPTS), admin/common/Toggle.tsx, admin/common/PageHead.tsx, shared/auth.tsx (queryClient); backend core/me.py (apps_for), admin/access.py (admin), admin/routes/organization.py (get_org, put_org), admin/settings.py (apply_changes), admin/organization/KitPanel.tsx, admin/routes/kit.py, admin/organization/ArchivePanel.tsx, admin/routes/archive.py, core/models.py (DEFAULT_LABELS, Organization), core/router_auth.py (login, oidc_configured), observables/internal_names.py (clean_internal_domains), observables/service.py (set_ioc), actions/decisions.py (_decides_own), actions/access.py, agents/coach.py (coach_mode), agents/redaction.py, agents/router.py (rewrite), reports/keyframes.py (default_cluster_window), integrations/routes/exports.py (export_version, _check_replay_export), worker.py (retention_sweep, _remove_investigation), retention.py, boards/evidence.py (tombstone_evidence), boards/history.py, seed/defaults.py (EXERCISE_LABELS), incident/stand_up.py (create_organization) -->

### Pipeline — `/admin/pipeline`

- **Who:** Admin.
- **Purpose:** The ordered review stages every submitted TTP report passes through after the team.
- **Layout:**
  - The title **Pipeline** and the subtitle: "The review stages every submitted TTP report passes through after the team. Every stage can return, hold, or forward; the last one accepts. Forwarding a TTP report into {management} creates a version of it."
  - **Discard changes** and **Save pipeline**.
  - An error callout.
  - The stage list:
    - Step 0, fixed: "The {workspace} submits a TTP report — One ATT&CK technique occurrence per report. It passes the completeness check, then enters the first stage." ({workspace} in lower case).
    - Then the numbered stages.
  - **Add external stage** and **Add {management} stage**.
  - An info callout with common shapes and who approves action requests.
- **Interactions:**
  - **Each stage** shows:
    - its display label (the internal `intel` and `management` stages show the organization labels);
    - a badge: **Internal · {owner role}** or **External service**;
    - **Accepts** on the last stage;
    - **Approves action requests** on the Management stage, and on an external stage when ticked.
  - **Stage 1 (the Intel cell):** fixed. "The {intel_cell} always reviews first. Its display label comes from Organization → Display labels ("{intel_cell}")." It has no move or remove buttons.
  - **The internal Management stage:** "Display label comes from Organization → Display labels ("{management}"). {management} always approves action requests." It has no approval checkbox: Management always approves (`may_approve`), and the server stores the flag as on for it.
  - **External stage fields:**
    - **Display label** (hint "What investigators see when a TTP report is returned"). For a new stage, typing it also derives the key: lower case, `_`-separated, up to 40 characters.
    - **Key**: editable only before the stage is first saved; slugged as typed, so a trailing `_` is dropped at once (a multi-word key comes from the label, or by typing inside the key).
    - **Service account** select:
      - **Choose…**, then every API client. Clients without the `reports:review` scope get the suffix "(missing reports:review)", and inactive ones "(inactive)".
      - With no clients the hint reads "Create an API client with reports:review under Integrations first".
      - If the clients fail to load, "Could not load the API clients" with **Try again** stands in place of the select.
    - **May approve action requests (needs actions:approve)**.
  - **Move up** and **Move down** (arrows): disabled at the edges. Stage 1 cannot move, and nothing can move above it.
  - **Remove stage** (trash): removes the stage from the draft immediately, with no confirmation. On save, a removed stage is retired, not deleted, and adding its key again revives it (3.7).
  - **Add external stage:**
    - The first one added is key `judging`, label "Judging". Later ones are `external_N`, "External stage N", where N is the number of external stages once it is added (so after a removal it can repeat a key already there, which the duplicate check then refuses).
    - The service account defaults to the first client.
    - The stage is inserted just before the Management stage, or at the end.
  - **Add {management} stage:** shown only when there is none. It appends `management` (internal, approves action requests).
  - **Save pipeline:** disabled until something changes.
    - Client checks are listed in a red callout, not as toasts: "Stage N needs a key", 'Duplicate key "x"', 'External stage "X" needs a service account', and "{management} must be the last stage".
    - Server errors show in the same callout:
      - "The first stage must be the Intel cell"
      - "Stage keys must be unique"
      - "The internal stage X must be owned by intel or management (owner_role)"
      - "External stage X needs a registered service account"
      - "Management must be the last stage when it is in the pipeline"
      - 'The field "label" can have at most 120 characters' (the label input has no length limit)
      - "Every stage needs a key" and "The stage X must be internal or external" (API callers only)
      - 409 "N TTP reports are in <stage>; a stage can be removed only when no report is in it" ("1 TTP report is in …" for one; and "…; its kind and owner role can change only when no report is in it")
    - A blank label is stored as the key, capitalized.
    - On success the toast reads "Pipeline saved". It is audited as `admin.pipeline.updated`, with `stages`, the keys in order.
  - **Discard changes:** reverts the draft and clears the errors.
  - A reload of the pipeline (focus, or after **Save pipeline**) replaces the draft only when it has no unsaved changes.
  - **Info callout:** "Common shapes: real-world `[intel, management]`; exercise `[intel, judging, management]` with exercise control holding the Management role, or `[intel, judging]` with judging accepting. Stages cannot be removed while TTP reports are in review." Then: "Action requests: {management} always approves them, whatever the pipeline. An external stage approves them too only when **May approve action requests** is ticked and its service account has the `actions:approve` scope."
- **States:** Loading: a spinner with "Loading…". A failed load shows "Could not load the pipeline" with the error and **Try again**. Opening the page creates the default `[intel, management]` pipeline if none exists.
- **Effects:**
  - Without a Management stage, the last stage accepts directly, and Management sees those versions already accepted.
  - An external stage whose client lacks `reports:review` gets stuck: its decisions return 403.
- **Live updates:** none.

<!-- src: admin/PipelinePage.tsx, admin/pipeline/StageCard.tsx, admin/pipeline/ExternalStageFields.tsx, admin/pipeline/stages.ts (withExternalStage), admin/slug.ts (stageKey), admin/data.ts, admin/common/ErrorList.tsx, shared/ui/QueryState.tsx; backend admin/routes/pipeline.py (get_pipeline, put_pipeline), reports/pipeline/flow.py (ensure_default_pipeline), reports/stages.py (stage_label), reports/pipeline/decisions.py (accept_last_stage), integrations/routes/reviews.py (external_decision), actions/access.py (may_approve) -->

### Users — `/admin/users`

- **Who:** Admin.
- **Purpose:** Create and edit people: organization roles, workspace roles, TLP clearance, executor groups, password, and active status. Users can also be imported from CSV.
- **Layout:**
  - The title **Users** and the subtitle "Roles are granted per organization and, for investigators and leads, per workspace."
  - **Import CSV** and **New user**.
  - A **CSV format** disclosure, the import result callout, and a panel with a search box and the user table.
- **Interactions:**
  - **CSV format** (disclosure): "Header row: `email,display_name,password,roles,tlp_clearance,executor_groups`. Roles are separated by `;`: org roles by name (`intel, intel_lead, management, gold, admin`) and workspace roles as `investigator@<workspace-slug>` or `lead@<workspace-slug>`. Executor groups are separated by `;`. Existing emails are updated: a filled-in roles cell replaces their roles, and a blank one leaves them unchanged. The import never removes your own admin role. A row whose password is too short or too common is skipped, and the result says why."
  - **Import CSV** (opens a file picker for `.csv`; shows a spinner while importing):
    - On success a callout reads "Imported: N created, N updated." with one line per error. Typical errors: "line N: unknown workspace X", "line N: unknown role X", "line N: A password needs at least 12 characters; the row was skipped". The callout is green, or amber when there were errors.
    - **Dismiss** closes the callout.
    - Rows without an email are skipped. A new user's display name defaults to the email's local part.
    - An existing user (matched by email, ignoring case) keeps their display name. A filled-in password, clearance or executor-groups cell replaces theirs; a blank one leaves it. An unknown clearance is ignored without an error line (a new user then gets AMBER).
    - A blank roles cell leaves an existing user's roles unchanged (the rest of the row still applies). A filled-in cell replaces them with the valid roles in it, so a cell whose roles are all unknown leaves the user with none. Roles may also be separated by commas (in a quoted cell).
    - A row for the importing admin whose roles cell leaves out `admin` keeps that admin's roles unchanged and adds the error "line N: you cannot remove your own admin role; your roles were left unchanged". Their own password and clearance stay as they are too ("line N: your own password and clearance were left as they are; change them on the Users page").
    - The user and workspace lists refetch (imported roles change the member counts), and the signed-in admin is reloaded (`/v1/me`), since the file may have changed their own row.
    - It is audited as `admin.users.imported`.
  - **Search** (placeholder "Search name, email, role, workspace"): filters in the browser by name, email, role key (a substring, so "intel" also matches intel_lead), or workspace name. "N of M" shows the count.
  - **User table** columns:
    - **Person**: avatar, name, and email.
    - **Roles**: one badge per role. Workspace roles read "Investigator · {workspace}" or "Lead · {workspace}" ("?" until the workspaces load) and are plain grey. Admin is red, Intel roles purple, Gold gold, Management blue. "No roles" when there are none.
    - **Clearance**: the TLP.
    - **Executor groups**: comma-separated; "—" when none.
    - **Sign-in**: **SSO**, **Password**, or **No password**, with "last {ago}" ("last 3h ago", "last just now", or a date after 14 days) or "never signed in".
    - **Status**: **Active** or **Inactive**.
    - An edit (pencil) button.
    - Clicking anywhere on a row opens the Edit dialog.
  - **New user / Edit dialog** (wide; titled **New user** or "Edit {name}"):
    - **Display name** (focused on open).
    - **Email**.
    - **Password** (new; hint "Leave blank for SSO-only accounts") or **Reset password** (edit; hint "Leave blank to keep the current password. A new one signs them out everywhere." — for yourself "… signs you out everywhere else." — or "Signs in with SSO; a password is optional"). Before that hint, the rule: "At least 12 characters, and not a common password." (the length from the organization's options, `password_min_chars`).
    - **TLP clearance**: TLP:CLEAR to TLP:RED; a new user defaults to AMBER. Hint: "Management sees only versions at or below this marking".
    - **Executor groups**: comma- or semicolon-separated (placeholder "gold"). Hint: "Comma-separated, e.g. gold, netops. Routes approved action tasks."
    - **Organization roles** checkboxes: **Intel**, **Intel lead** "(forwards, publishes)", **Management**, **Gold**, **Admin**. **Admin** is disabled when the admin edits themselves.
    - **Workspace roles**: one row per workspace with **No access**, **Investigator**, or **Lead**. A spinner while the workspaces load, "No workspaces yet." (the word, not the label) when there are none, and "Could not load the {workspaces}" (lower case) with **Try again** if they fail to load. A user who holds both investigator and lead in one workspace shows, and is saved, as **Lead**.
    - **Active** toggle (edit only). Hint: "Inactive users are signed out at once and cannot sign in; their history stays." For yourself it is disabled, with "You cannot deactivate yourself".
    - **Profile picture** (edit only, while the user has one): their picture beside **Remove picture**, which removes it at once, apart from Save (`DELETE /admin/users/{id}/picture`, 4.26). The toast reads "Picture removed" and the signed-in user is reloaded, so the list shows their initials; a failure is an error toast.
    - Buttons: **Cancel**, and **Create user** or **Save**.
    - Client validation toasts: "Name and email are required", "You cannot remove your own admin role".
    - Server errors:
      - 422 "Name and email are required"
      - 409 "That email is already in use" (on create, and on edit when another user of the organization has it, in any case). The dialog stays open with an error toast.
      - 422 "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED" (on edit; on create an unknown TLP falls back to AMBER)
      - 404 "The user was not found" (on edit)
      - 422 "You cannot deactivate yourself"
      - 422 "A password needs at least 12 characters", 422 "That password is on a list of common passwords; choose another"
      - 422 "You cannot remove your own admin role"
      - 422 "{role} needs a workspace"
      - 422 "X is not a BlueMeld role"
    - On success the toast reads "User created" or "User updated", the dialog closes, and the user and workspace lists refetch (member counts change). Saving your own account also reloads the signed-in user (`/v1/me`), so the area switcher shows new roles at once. Audited as `admin.user.created` or `admin.user.updated`.
    - Saving always rewrites every role.
  - **Effects:**
    - Deactivating a user signs them out: their sessions are deleted at once, so activating them again revives none, and an open live-update stream ends at its next check (4.19). Setting a user's password signs them out everywhere too, except the admin's own session when it is their own password (1.1).
    - A changed clearance or role applies on the user's next request. An open live-update stream checks again every 15 s and ends when its caller's clearance changes or they lose one of its topics; the client then reconnects with the topics it may follow now.
- **States:** Loading: a spinner. A failed load shows "Could not load the users" with **Try again**. Users are listed by name. Empty search: "No users match".
- **Live updates:** none.

<!-- src: admin/UsersPage.tsx, admin/users/UserModal.tsx, admin/users/PictureField.tsx, admin/users/RoleEditor.tsx, admin/users/userForm.ts, admin/data.ts, shared/ui/FileButton.tsx, admin/common/Toggle.tsx, admin/common/PageHead.tsx; backend admin/routes/users.py (users, create_user, update_user, _update_profile, _update_access, import_users, _import_row, _import_user, _import_roles, _set_roles), admin/access.py (csv_rows), core/security.py (password_problem), core/principal.py (resolve_principal), integrations/routes/live.py (still_entitled), core/pictures.py (remove_picture) -->

### Workspaces — `/admin/workspaces`

- **Who:** Admin.
- **Purpose:** Create and edit teams (workspaces): name, team code, slug, and coach mode override.
- **Layout:**
  - The title `{workspaces}` and the subtitle "Each {workspace} is a team's private space: its {investigations}, systems, and network map." (both labels in lower case).
  - **Import CSV** and **New {workspace lowercased}**.
  - A CSV note: "CSV header: `name,slug,code` (slug and code optional; existing slugs are skipped). The code prefixes the team's report keys, e.g. `CYAN-T3`. Members are assigned on the Users page."
  - The table.
- **Interactions:**
  - **Import CSV:**
    - The button spins while importing. On success the toast reads "1 workspace created" or "N workspaces created" (the word, not the label). Rows without a name are skipped, and so are slugs the organization or an earlier row already has: an amber callout lists them, "Skipped:" and one line each, until **Dismiss**. A slug cell is slugged like the dialog's. A missing code is derived from the slug.
    - A bad code on any row aborts the whole import, with "Row N (name): {reason}" as an error toast; nothing is created. A code an earlier row of the file took reads "Another team already uses the code X".
    - It is audited as `admin.workspaces.imported`.
  - **Table** columns:
    - **Name**.
    - **Code**: bold monospace, with "1 report", "N reports" or "no reports yet".
    - **Slug**.
    - **Members**: people with a role in the workspace (someone who is both investigator and lead counts once).
    - **Coach mode**: a badge with the override's key (`guided`), plus "(ignored: organization mode is locked)" when locked. Without an override: "Organization default ({mode})" ("…" until the organization loads).
    - Clicking a row (or its pencil) opens the Edit dialog.
  - **New / Edit dialog** (titled "New {workspace}", the label in lower case as in "New blue team", or "Edit {name}"):
    - **Name**.
    - **Team code**:
      - Upper-cased as typed; only A–Z and 0–9 are allowed; at most 10 characters.
      - Invalid input is flagged only for screen readers (`aria-invalid`); on screen, the disabled **Create** or **Save** is the only sign. Placeholder "e.g. BLUE1".
      - Hint: "Starts every report key, e.g. {CODE}-T1, so {management} can see which team filed a report. 2 to 10 letters and digits, starting with a letter; unique; fixed once the team files its first report." {CODE} is the typed code, or CYAN while the field is blank.
      - Once the team has reports, the field is disabled with "Fixed: {code} is already on N reports." ("1 report" for one).
    - **Slug**: editable only on create. Hints: "Used in CSV role imports (lead@slug). Blank derives it from the name." or "Slugs are fixed once created".
    - **Coach mode override**: **Use the organization default**, **Training**, **Guided**, **Operational**. Hint: "Applies only when the organization's coach mode is not locked."
    - **Create** or **Save**: disabled while the name is blank or the code is invalid (a blank code is invalid, so the dialog always sends one; an API caller that leaves `code` out on create gets one derived from the slug).
    - Server errors:
      - 422 "Give the workspace a name" (on create; on edit a blank name keeps the old one)
      - 404 "The workspace was not found" (on edit)
      - 409 "Another workspace already uses that slug"
      - 422 "A team code is 2 to 10 letters and digits, starting with a letter, for example BLUE1 or CYAN"
      - 409 "{team} already uses the code X"
      - 409 "X is already on N reports; a team's code can't change once it has filed a report"
      - 422 "The coach mode must be one of training, guided, operational, or empty for none" (an API caller sending another mode; an empty one clears the override)
    - On success the toast reads "Created" or "Saved". Audited as `admin.workspace.created` (with the name and code) or `admin.workspace.updated` (with a code change as `[old, new]`; a rename or a coach-mode change is audited without detail).
  - Team colours (used by team badges everywhere) follow creation order and cannot be set here.
- **States:** Loading: a spinner. A failed load shows "Could not load the {workspaces}" (lower case) with **Try again**. Workspaces are listed by name. Empty: "No {workspaces} yet" (lower case).
- **Live updates:** none.

<!-- src: admin/WorkspacesPage.tsx, admin/workspaces/WorkspaceModal.tsx, admin/data.ts, shared/ui/FileButton.tsx; backend admin/routes/workspaces.py (workspaces, create_workspace, update_workspace, import_workspaces), admin/access.py (slugify, csv_rows), core/teams.py -->

### Integrations — `/admin/integrations`

- **Who:** Admin.
- **Purpose:** Service accounts (API clients) for a scoring app, a fusion app, or intake; and signed webhooks for chat and other subscribers.
- **Layout:**
  - The title **Integrations** and the subtitle "Service accounts for the scoring app, a fusion app, or intake; signed webhooks for chat and other subscribers."
  - Two panels: **API clients** and **Webhooks**.
- **Interactions — API clients:**
  - **New client** opens the Client dialog.
  - **Table** columns:
    - **Name** with "created {time}".
    - **Client ID**: monospace, with a copy button. A failed copy toasts "Copy failed; select the text and copy it by hand".
    - **Scopes**: badges, or "none".
    - **Workspaces**: names, or **All**.
    - **Status**: **Active** or **Inactive**.
    - Actions: **Edit** (pencil), **Rotate secret** (circular arrows), and **Deactivate** or **Activate**.
  - **Deactivate / Activate:** no confirmation. Toasts "Client deactivated; its tokens stop working" or "Client activated". The button spins until the list shows the change, so the same switch can't be sent twice. Deactivating deletes the client's tokens, so they are refused on their next use, and activating it again revives none; while inactive it can't get a new one (401 `invalid_client`). Audited as `admin.api_client.updated`.
  - **Rotate secret:** a confirm dialog (danger) titled "Rotate the secret for {name}?". Body: "The current secret stops working immediately for new token requests. Existing tokens expire within the hour." Buttons **Cancel** and **Rotate**. It then opens the Secret dialog. If the rotation fails, the dialog stays open and shows the error. Audited as `admin.api_client.rotated`.
  - **Client dialog** (titled **New API client** or "Edit {name}"):
    - **Name** (hint "e.g. Exercise scoring app, Fusion app, SIEM intake").
    - **Scopes** checkboxes, each with a hint:
      - `reports:read` "Read {investigations, lower case}, TTP reports, versions, {bulletins, lower case} and people"
      - `events:read` "Read timeline events and replays"
      - `observables:read` "Read observables (IPs, domains, hashes, accounts…) and IOC flags"
      - `systems:read` "Read systems, network maps and delivered COP releases"
      - `reports:review` "Review TTP reports as an external pipeline stage"
      - `links:write` "Write investigation links (e.g. same_campaign)"
      - `bulletins:draft` "Draft {bulletins, lower case} for the {intel_cell}"
      - `actions:approve` "Approve action requests (with a stage that may approve)"
      - `actions:execute` "Record approved action requests as executed or failed"
      - `investigations:create` "Open {investigations, lower case} via intake and import IOCs"
      - `feed:read` "Pull the event feed"
    - Below the scopes: "A fusion app needs the read scopes plus links:write and bulletins:draft. An external stage needs reports:read and reports:review."
    - **Workspaces**: radio **All workspaces** or **Only these:** with workspace checkboxes.
    - **Cancel**, and **Create and show secret** or **Save**.
    - Client toasts: "A name is required", "Pick at least one workspace, or allow all".
    - Server errors: 422 "Give the API client a name" (on create; on edit a blank name keeps the old one), 422 "These are not API client scopes: …", 404 "The API client was not found" (on edit).
    - Edit success toasts "Client updated". Create opens the Secret dialog. Audited as `admin.api_client.created` or `admin.api_client.updated`.
  - **Secret dialog** ("Credentials for {name}"):
    - A warning: "This is the only time the secret is shown. Store it in your secret manager now; it cannot be retrieved later, only rotated."
    - **Client ID** and **Client secret**, each with a copy button.
    - **Get a token**: `curl -X POST {origin}/v1/oauth/token -d grant_type=client_credentials -d client_id={client ID} -d client_secret=<secret>`, one flag per line.
    - The button **I have stored it** closes it. Escape, X, and a backdrop click also close it, and the secret is then gone.
  - Tokens last 1 hour.
- **Interactions — Webhooks:**
  - **Refresh** (circular arrows): refetches the list. **New webhook** opens the Webhook dialog.
  - Explainer: "Deliveries are signed: `X-BlueMeld-Signature: sha256=HMAC(secret, timestamp + "." + body)` with `X-BlueMeld-Timestamp`. Failures retry with backoff. Slack and Teams subscribers get one sentence per event with a link to it; urgent-only subscribers page on urgent action requests." (The messages are listed in 4.18.)
  - **Table** columns:
    - **Name** with the URL, truncated; hovering shows the full URL.
    - **Kind**: the kind's key as a badge (`generic`, `slack`, `teams`), plus a red **urgent only**.
    - **Events**: "N selected" or "All events".
    - **Recent deliveries**: up to 10 dots, newest first, coloured by pending, delivered, or failed. Hovering lists "#id status (HTTP code): error". "none yet" when empty.
    - **Status**: **Active** or **Paused**.
    - Actions: **Send a test event** (paper plane), **Edit** (pencil), **Pause** or **Resume**, and **Delete** (trash).
  - **Send a test event:**
    - The toast reads "Test event queued for this webhook only; delivery status appears here within a few seconds". The list refetches after 4 s.
    - The test goes to this webhook alone, whatever its events and urgent filter, marked as a test (4.18). It never enters the outbox: no other hook and not the pull feed gets it. Audited as `admin.webhook.tested`.
    - On a paused webhook the button is disabled, with the tooltip "Resume the webhook to send a test event"; the server refuses one too (409 "This webhook is paused; resume it to send a test event").
  - **Pause / Resume:** no confirmation and no toast. While paused, new events are not queued for the hook, and pending deliveries are marked failed when due, with no error recorded. Resuming does not replay them. Audited as `admin.webhook.updated`.
  - A row's **Send a test event** and **Pause** / **Resume** run one at a time and spin while in flight; **Pause** / **Resume** stays busy until the list shows the change.
  - **Delete:** a confirm dialog (danger) titled "Delete {name}?". Body: "Pending deliveries to this endpoint are dropped." Buttons **Cancel** and **Delete**. There is no success toast. If the delete fails, the dialog stays open and shows the error. Audited as `admin.webhook.deleted`.
  - **Webhook dialog** (titled **New webhook** or "Edit {name}"):
    - **Name**.
    - **Kind**: **Generic (JSON)** (hint "JSON envelope with the event payload"), **Slack incoming webhook**, or **Microsoft Teams** (both hint "Short chat message with a link").
    - **URL** (placeholder "https://").
    - **Events**: radio **All events** or **Only these:**. Checkboxes are grouped under **{Investigations}**, **TTP reports**, **Versions (reports forwarded to {management})**, **{Bulletins}**, **Threat actor briefs**, **Common operating picture**, **Action requests**, and **Assistance requests**. Each event shows the part after the dot, with spaces for underscores. The full list:
      - `investigation.created`, `.closed`, `.reopened`, `.merged`
      - `ttp_report.created`, `.submitted`, `.returned`, `.stage_changed`, `.withdrawn`, `.reattributed`
      - `version.created`, `.accepted`, `.returned`, `.recalled`
      - `bulletin.published`
      - `actor_brief.published`
      - `cop.released`
      - `action_request.raised`, `.endorsed`, `.approved`, `.executed`, `.returned`, `.declined`, `.denied`
      - `assistance_request.opened`
    - **Urgent only** toggle. Hint: "Deliver only urgent events (urgent action requests). Use for paging channels."
    - **Cancel**, and **Create and show secret** or **Save**.
    - Client toasts: "A name and an http(s) URL are required", "Pick at least one event, or send all".
    - Server errors: 422 "Name and an http(s) URL are required" (on create, for no name or a URL that isn't http(s) with a host; on edit, for such a URL only: a blank name sent by an API caller is saved), 422 "These are not events BlueMeld sends: …" (create and edit; a refused edit saves nothing). An unknown kind is saved as `generic` on create, and as sent on edit.
    - Edit success toasts "Webhook updated". Create opens a Secret dialog ("Signing secret for {name}", with **Signing secret**). Audited as `admin.webhook.created` or `admin.webhook.updated`.
  - Delivery: the worker attempts each delivery up to 8 times. After the nth failed attempt it waits 5·2ⁿ seconds (10 s, 20 s … 640 s; the one-hour cap is never reached) (4.18).
- **States:**
  - Loading: spinners. A failed load shows "Could not load the API clients" or "Could not load the webhooks" in that panel, with **Try again**.
  - Under **Only these:**, a failed load shows "Could not load the {workspaces}" (client dialog) or "Could not load the event types" (webhook dialog), with **Try again**, instead of an empty list to pick from.
  - "No service accounts" with "Create one for each integrating service. Tokens come from POST /v1/oauth/token with client credentials."
  - "No webhooks".
- **Live updates:** none; both lists reload when the window regains focus. Use **Refresh** for delivery status.

<!-- src: admin/IntegrationsPage.tsx, admin/integrations/, admin/common/CopyButton.tsx, admin/common/SecretOnce.tsx, admin/common/Toggle.tsx; backend admin/routes/api_clients.py (clients, create_client, update_client, rotate_client), admin/routes/webhooks.py (webhooks, create_webhook, update_webhook, delete_webhook, test_webhook), admin/routes/organization.py (options: scopes, webhook_events), core/models.py (ApiScope), integrations/models.py (WEBHOOK_EVENTS), integrations/webhooks.py (_backoff), core/router_auth.py (token), core/principal.py (_session_principal) -->

### Action catalog — `/admin/actions`

- **Who:** Admin.
- **Purpose:** What investigators can request in the action-request fast lane, and which executor group carries each out.
- **Layout:**
  - The title **Action catalog** and the subtitle "What investigators can request in the fast lane. Approved requests become tasks routed to the executor group; people join a group on the Users page."
  - **Discard changes** (only with unsaved changes), **Add action**, and **Save**.
  - An editable table, sorted by label (new rows at the end), and a footnote.
- **Interactions:**
  - **Row** columns:
    - **Key**: editable only on unsaved rows (placeholder "from label"). Typed characters are forced to `[a-z0-9_]` (letters lower-cased, anything else `_`).
    - **Label**.
    - **Platform**.
    - **Executor group**: free text, suggesting `gold`, `netops`, and the groups in use.
    - **Target type**: **any**, or a built-in observable type, shown by its label (host, ip, domain, url, user, email, hash, file and process first, then the rest of the taxonomy). A row also offers the kind it already has, so the seeded subnet action shows `subnet`. `subnet` and the organization's custom types, which the server accepts, can't be picked on other rows (3.9).
    - **Customer approval** checkbox (`needs_customer_approval`): approving the action must name the customer's authority (2.9).
    - **Enabled** checkbox. A disabled row is dimmed.
    - **Remove** (trash): unsaved rows only.
  - **Add action:** appends an empty row (group `gold`, target any, customer approval off, enabled).
  - **Save:** disabled until something changes.
    - Client toasts: "Every action needs a label", "Duplicate key X: two actions would share it. Give one of them its own key." The keys compared are the ones the server will store: a typed key, or else the label, slugged with `_` (so two new rows labelled "Block a URL" and "Block a URL!" clash, and so does a new row whose label slugs to a saved key).
    - A blank key is derived on the server from the label, and a typed key is slugged the same way (both with `_`, up to 80 characters). A blank executor group is saved as `gold`; the label and platform are trimmed.
    - Server errors (nothing is saved): 422 "Each action needs a key and a label" (a blank label), 422 "Two actions would share the key X; give one of them its own key", 422 "X is not a target kind: pick an observable type, subnet, or none". A key is stored in at most 60 characters, so a longer one (typed, or slugged from a long label) is refused with 422 'The field "key" can have at most 60 characters'.
    - On success the toast reads "Action catalog saved". Audited as `admin.action_types.updated`.
  - **Discard changes:** reverts the table.
  - A reload of the catalog (focus, or after **Save**) replaces the table only when it has no unsaved changes.
  - Footnote: "Saved actions are never deleted, because past requests refer to them; untick Enabled to retire one."
- **Effects:**
  - Disabled actions disappear from the team's request form. Existing requests keep them.
  - Changing a row's executor group (renaming the group) moves that action's requests still to be carried out to the new name: approved tasks, and requests not yet decided. Executed, failed, declined and denied requests keep their group (3.9).
  - A group no user belongs to routes tasks to nobody.
- **States:** Loading: a spinner. A failed load shows "Could not load the action catalog" with **Try again**.
- **Live updates:** none.

<!-- src: admin/ActionCatalogPage.tsx, admin/catalog/catalogRows.ts, admin/slug.ts; backend admin/routes/catalog.py (get_action_types, put_action_types, _target_kind, _fill), admin/access.py (slugify), actions/service.py (_catalog_entry, reroute_open_requests), actions/routes/catalog.py, actions/authority.py, actions/models.py (ActionType) -->

### Observable types — `/admin/observable-types`

- **Who:** Admin. Anyone who tags observables can add a type from the tag menu; only admins rename or delete.
- **Purpose:** Custom observable types the organization added when no built-in type fit.
- **Layout:**
  - The title **Observable types** and the subtitle "Types people added from the tag menu when no built-in type fit. Every team and the {intel_cell} share them. Renaming keeps the observables; a type can be deleted once nothing on a board uses it."
  - An add row and a table.
- **Interactions:**
  - **New type name** input (placeholder "Name a type, e.g. Named pipe") and **Add type**. The button is disabled under 2 characters.
    - On success the toast reads "Added {name}" and the box clears. Naming an existing custom type (any case) returns it with `created: false` (HTTP 200 instead of 201), and the toast reads "{name} already exists".
    - Errors: 409 "There is already a type called {built-in}" for a built-in name; 422 "Name the type (at least two characters)" (also for a name with no letter or digit); 422 "Keep the name under 60 characters" (over 60; whitespace runs count as one space).
    - Audited as `observable_type.created`.
  - **Table** columns: **Name** (editable), **Key** (`x_…`), **On boards** (usage count: observables on boards, flagged as IOCs, or cited by TTP reports or events), and **Added** (date). Types are listed by name, ignoring case.
  - **Rename:** appears beside a name once it differs from the saved name. The toast reads "Renamed to {name}". Errors: 409 "There is already a type called …", the two 422s above, and 404 "The observable type was not found". Audited as `observable_type.renamed`.
  - **Delete** (trash): disabled while the type is in use (tooltip "Retype or remove the observables that use it first"; otherwise "Delete this type"). No confirmation. The toast reads "Deleted {name}". It also removes what is left of the type's observables (off every board and report). Server error: 409 "N observables on boards, in reports or in events use X; retype or remove them first" ("1 observable … uses X; retype or remove it first" for one). Audited as `observable_type.deleted`.
  - After every change, the page reloads the list and refreshes this browser's type registry from it, so the table, the tag menus and the labels update at once. Other open browsers update on their next load of `/v1/me`.
  - **Add type** and each row's **Rename** / **Delete** spin while in flight and can't be sent again until they end; a row's **Rename** and **Delete** exclude each other, and the add box and the rows don't block each other.
- **States:** Loading: a spinner. A failed load shows "Could not load the observable types" with **Try again**. Empty: "No custom types yet. People add them from the tag menu: Other…, then type a name."
- **Live updates:** none.

<!-- src: admin/ObservableTypesPage.tsx, admin/data.ts (useObservableTypes), shared/ui/useSubmit.ts, shared/observables/labels.ts; backend observables/routes/types.py (list_custom_types, create/rename/delete_custom_type), observables/custom.py (clean_label, rename, delete), core/me.py (observable_types) -->

### ATT&CK — `/admin/attack`

- **Who:** Admin.
- **Purpose:** Import the MITRE ATT&CK Enterprise catalog that investigators tag and the coach reads.
- **Layout:**
  - The title **ATT&CK catalog** and the subtitle "The technique catalog investigators tag and the coach reads. The version is pinned for the organization."
  - **Pinned version**: **Bundled subset**, or "ATT&CK {version}".
  - With the bundled subset, an info callout: "BlueMeld starts with a bundled Enterprise subset (about 150 common techniques with plain-language glosses) so it works offline. Import the full Enterprise bundle for complete descriptions, detection notes, and every sub-technique."
  - Steps:
    1. "Download `enterprise-attack.json` from MITRE's **attack-stix-data** repository (pick the release you want to pin)." The link opens in a new tab.
    2. "Upload it here. The import replaces the catalog; glosses for matching IDs are kept."
  - Under the steps: "The server takes a bundle of up to {N} MB. For a larger one, run `bluemeld import-attack enterprise-attack.json` on the server; it replaces the catalog the same way but doesn't change the organization's pinned version." N is the server's `max_attack_import_mb` (100 by default), or `max_request_mb` less 2 MB when that is larger; `attack_import_max_mb` in `GET /admin/organization` gives it. MITRE's bundle (about 45 MB) fits. The request body may be N + 2 MB, for the form's other parts. Until the organization loads, and if it fails to, the page assumes 100.
- **Interactions:**
  - **Upload Enterprise STIX bundle** (opens a file picker for `.json`):
    - A file over N MB is refused in the browser, without uploading it: "That file is larger than the {N} MB the server takes; import it with bluemeld import-attack". The server refuses a larger body with 413 "The ATT&CK bundle is larger than the {N} MB the server accepts; import it on the server with bluemeld import-attack instead." This route's cap is its own; every other request keeps `max_request_mb` (6.1).
    - While importing, it shows "Importing; large bundles take a few seconds…".
    - On success it toasts "Imported N techniques" and shows the callout "Imported N techniques; the organization is now pinned to ATT&CK {version}."
    - Errors: 422 "The file has no ATT&CK techniques; import the Enterprise ATT&CK STIX bundle", also for JSON that is not an object with an `objects` list; invalid JSON returns 422 "The file is not valid JSON (line <n>, column <n>)"; bytes that are not UTF-8 text return 422 "The file is not UTF-8 text". A value longer than its column refuses the whole import with 422 'The field "<field>" can have at most <n> characters', and two live entries with the same ID refuse it with 409 "Someone else saved the same thing at the same moment; reload and try again".
    - Malformed entries are skipped, not fatal: an attack pattern without a string ATT&CK ID (`T…`) is left out, a kill chain phase without a name is dropped, and a name that is not text becomes the technique's ID. Revoked and deprecated objects are left out, and so is a tactic without an ID or short name. The tactics are replaced only when the bundle has some. A bundle without a collection object pins version `unknown`.
    - Audited as `admin.attack.imported`.
- **States:** The badge reads "ATT&CK …" while the organization loads. If it fails to load, "Could not load the pinned version" shows above it with **Try again**, and the badge stays "ATT&CK …".
- **Effects:** The technique table is global, by design. An import replaces the catalog for every organization on the server, but only this organization's pinned version changes. The server's `bluemeld import-attack` replaces it the same way and writes `admin.attack.imported` in every organization as a system action.
- **Live updates:** none.

<!-- src: admin/AttackPage.tsx; backend admin/routes/catalog.py (import_attack), admin/routes/organization.py (attack_import_max_mb), body_limit.py (attack_import_mb, _cap), seed/attack.py (import_stix_bundle), cli.py (_import_attack), core/request_errors.py, core/stored_text.py, boards/models.py (Technique) -->

### Audit — `/admin/audit`

- **Who:** Admin.
- **Purpose:** Every state transition, version, decision, export, download, and admin change.
- **Layout:**
  - The title **Audit log** and the subtitle "Every state transition, version, decision, export, download, and admin change."
  - A filter form, the table, and **Load older**.
- **Interactions:**
  - **Action starts with** (placeholder "e.g. version., evidence."): a prefix match (trimmed; case-sensitive).
  - **Actor** select: **Anyone**, then every user. API clients are not listed. If the users fail to load, "Could not load the users" with **Try again** stands in place of the select.
  - **Target id** (placeholder "inv_…, ev_…, ver_…"): an exact match (trimmed).
  - **Filter** (or Enter in a text box): reloads the first page with the filters.
  - **Clear:** empties the filters and reloads.
  - **Table** columns:
    - An expander.
    - **When**: local time with seconds.
    - **Actor**: the name (the kind when there is none, as for BlueMeld's own rows), plus a badge for non-user kinds (`client`, `system`).
    - **Action**: monospace.
    - **Target**: type and id.
    - **Detail**: one-line JSON.
    - Rows with detail are clickable and expand to pretty-printed JSON.
  - **Load older:** shown when the last page was full (100 rows). It appends the next 100, with the filters the list was loaded with (not ones typed since without pressing **Filter**).
  - The latest load wins: an answer to an earlier request (a **Load older** overtaken by **Filter**, or a slow filter overtaken by the next) is dropped.
- **Action names** that can appear:
  - `auth.*`
  - `admin.*` (organization, pipeline, user(s), workspace(s), api_client, webhook, action_types, attack)
  - `investigation.*`, including `read_live`
  - `ttp_report.*`
  - `version.created`, `.read`, `.replayed`, `.exported`, `.accepted`, `.recalled`, `.acknowledged`
  - `actor_brief.read`, `.published`
  - `brief.acknowledged`, `bulletin.*`
  - `action_request.*`
  - `assistance.opened`
  - `evidence.*`
  - `observable_type.*`, `observable.*` (common, ioc, related, unrelated), `observables.imported`
  - `card.deleted`, `card.history_forgotten`, `event.deleted`, `link.created`, `link.deleted`, `gap.waived`, `gap.unwaived`
  - `campaign.*`, `question.*`, `requirement.*`, `chart.*`
  - `cop.*`, `environment.*`, `system.*`
  - `threat_actor.*`, `ttp_template.*`, `version_draft.updated`
  - `intel.commented`, `intel.enriched`, `coach.paused`, `coach.resumed`, `data_sources.updated`, `question_bank.updated`
  - `suggestion.apply`, `suggestion.decline`
  - `management.commented`
  - `organization.exported`
  - `retention.removed`
  - and others
  - Gold replies and resolutions are not audited.
- **States:** Loading: a spinner while nothing is shown; a new **Filter** keeps the rows on screen until its answer arrives. Empty: "No entries match". A failed load (or filter) shows "Could not load the audit log" with **Try again** (which repeats that load, with its filters) instead of the table; a failed **Load older** toasts its error.
- **Live updates:** none.

<!-- src: admin/AuditPage.tsx, admin/logs/useAuditLog.ts; backend admin/routes/audit_log.py (audit_log), core/audit.py -->

### Agent log — `/admin/agents`

- **Who:** Admin.
- **Purpose:** Every coach, map-agent and campaign-draft run, offline and failed ones included: trigger, mode, prompt hash, response, and output-guard hits.
- **Layout:**
  - The title **Agent log** and the subtitle "Every coach, map-agent, and campaign-draft exchange: trigger, mode, prompt hash, response, and output-guard hits."
  - An agent select and a refresh button. A table.
- **Interactions:**
  - **Agent** select:
    - **All agents**
    - **Coach**
    - **Map agent**
    - **Campaign drafts** (agent `campaign`)
    - These are the three agents that write to the log. Changing it clears the table and reloads at once; the latest load wins (an earlier answer arriving late is dropped).
  - **Refresh** (circular arrows): reloads.
  - **Table:** up to 300 rows, newest first. Columns:
    - **When**
    - **Agent**: the key (`coach`, `map`, `campaign`)
    - **Trigger**: `open`, `on_demand`, `review`, `rewrite` or `idle` for the coach; `upload` for the map agent; `draft` for campaign drafts
    - **Mode**
    - **Model**: the model that answered; for the map agent, every model that answered one of its passes, comma-separated (a diagram read in parts may be answered by more than one); "—" when none did.
    - **Status**: **ok** (green), **redacted** (amber), **offline**, **limited** (blue: the asker's model allowance was used, so the question bank answered), **error** (red), **queued** (asked for, not run yet), **dropped** (never ran: the board closed or the coach was paused first). (`paused` exists in the model and has a badge, but no run records it: a paused coach doesn't run.)
    - **Guard hits**: an amber "N hits" ("1 hit"), plus ", M regen" when the guard made the model regenerate; "—" without hits.
    - Opened, a run also shows **Why the question bank asked**: its reasons in order, when the question bank answered (5).
    - **Investigation**
    - **Mode**, **Model** and **Investigation** show "—" when empty; map and campaign runs have no mode or board.
    - Clicking a row expands it: **Prompt hash** (for the map agent, the SHA-256 of the uploaded file), the error in a red callout, **Guard hits** ("rule (detail): match"), and **Response** (up to 2,000 characters; only when there is one).
- **States:** Loading: a spinner. Empty: "No agent exchanges yet". A failed load shows "Could not load the agent log" with **Try again**; a failed **Refresh** of a shown list toasts its error.
- **Live updates:** none.

<!-- src: admin/AgentLogPage.tsx; backend agents/router.py (agent_log), agents/models.py (AgentName, AgentStatus), agents/coach.py (log_exchange), agents/map_agent.py, linkchart/campaigns.py -->

### Export — `/admin/export`

- **Who:** Admin, for their own organization. Anyone else, an admin of another organization included, gets 403 "Only an administrator can do this".
- **Purpose:** Download everything the organization holds, for archival, migration, or wiping after an exercise; and the close-out package, the incident's final record for the customer (4.17).
- **Layout:**
  - The title **Organization export** and the subtitle "Everything the organization holds, for archival, migration, or wiping after an exercise."
  - An explanation: "The export is a ZIP with one JSON file per table (credentials removed: password hashes, service accounts' and webhooks' secrets, and webhook URLs), a manifest.json, a README, and SHA256SUMS to check every file. With files included, it also holds every evidence file, asset list and network diagram under a readable name, each read back against its hash; the manifest lists any file that is missing or has changed."
  - A toggle, a warning, and the download button.
  - Below, a **Close-out package** panel: "The incident's final record for the customer: every accepted version as a PDF and a standalone replay, the timeline of every board, the evidence index with every stored file checked against its hash, the action and audit logs, and SHA256SUMS to check them all.", the **Reports up to** select, whether the incident is archived, a warning with the package's marking, and its download button.
- **Interactions:**
  - **Include files** (toggle; on by default; `include_evidence`). Hint: "Evidence, asset lists and network diagrams. Can be large. Leave off for a metadata-only archive."
  - Warning: "The export contains everything, including TLP:RED material. Handle and store it accordingly."
  - **Download export:**
    - Builds the ZIP (4.17, "The organization's data as open files") on the server in a temporary file, streams it (the server holds one table or one file at a time; the browser holds the whole file before saving it), and downloads `bluemeld-export-{org id}.zip`.
    - The toast reads "Export downloaded; the export is recorded in the audit log". Audited as `organization.exported`, with `include_evidence` and the file counts.
    - Left out: credentials, sessions, OIDC states, jobs, profile pictures (4.26), tactics, and techniques. A missing, changed or tombstoned file is listed in `manifest.json`, never left out without a note.
    - The customer handover, which adds the close-out package, is built on the server only (`bluemeld handover`; docs/user-guide.md, section 4).
  - **Reports up to** (select): **Every marking** (the default), or a TLP from the organization's options (CLEAR to RED). Hint: "Versions marked above this are left out of reports/. To share reports more widely, share only that folder."
  - From `archived_at`: while live, a warning "The incident is still live, so its data may change after the package is built: archive it first (Organization, Archive the incident), so the package is final."; once archived, "Archived <time> by <name>: the package will be final." ("the command line" when the command archived it).
  - Warning, from `close_out_marking`: "Handle the whole package as TLP:{marking}, the most restricted marking of any version: the timeline, evidence index and logs hold material from every version, whatever the reports are limited to."; with no version, "No version carries a TLP marking yet; the package still holds all of the incident's records."
  - **Download close-out package:**
    - Builds the package (4.17) on the server in a temporary file, with `max_tlp` when a marking is chosen, and downloads `bluemeld-close-out-{org id}.zip`.
    - The toast reads "Close-out package downloaded; it is recorded in the audit log". Audited as `organization.closed_out`, with the counts.
    - A failure (503 when the replay player is not built) toasts the error, and nothing is saved.
- **States:** Each button spins while the server builds its file. Errors show as toasts.
- **Live updates:** none.

<!-- src: admin/ExportPage.tsx, admin/export/CloseoutPanel.tsx; backend integrations/routes/exports.py (org_export, org_closeout), incident/org_data.py, incident/closeout.py -->

### Dialogs and drawers

- **Secret dialog** ("Credentials for …" / "Signing secret for …"): shows a secret once, with the warning "This is the only time the secret is shown. Store it in your secret manager now; it cannot be retrieved later, only rotated.", copy buttons (a failed copy toasts "Copy failed; select the text and copy it by hand"), and **I have stored it**. Escape, X or a backdrop click also close it, with no confirmation, and the secret is then gone. It is used by Integrations; the API client's adds the **Get a token** command.
- **Confirm dialog**: used by Integrations for **Rotate** (an API client's secret: "Rotate the secret for {name}?") and **Delete** (a webhook: "Delete {name}?"). If the action fails, the dialog stays open and shows the error inline. **Cancel**, Escape, X and a backdrop click close it, even while the action is running.
- **Edit dialogs**: User, Workspace, API client, and Webhook dialogs are described with their pages. All close with Escape, X, a backdrop click, or **Cancel**. None warns about unsaved input.
- **File pickers**: **Import CSV** (users, workspaces) and **Upload Enterprise STIX bundle**. The picker resets after each choice, so the same file can be chosen again.

<!-- src: admin/common/SecretOnce.tsx, admin/common/CopyButton.tsx, shared/ui/FileButton.tsx, shared/ui/Modal.tsx, shared/ui/Confirm.tsx, admin/users/UserModal.tsx, admin/workspaces/WorkspaceModal.tsx, admin/integrations/, admin/AttackPage.tsx -->

### Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| Enter | Audit filter fields | Apply the filter (form submit) |
| Esc | Any Admin dialog | Close (no save) |
| Esc | Open menu (area switcher, user menu) | Close |

Escape closes only the topmost layer, so a menu open over a dialog closes before the dialog. The area switcher is there only for a user with more than one area. There are no other Admin shortcuts.

<!-- src: admin/AuditPage.tsx, shared/ui/Modal.tsx, shared/ui/Menu.tsx, shared/ui/escapeLayer.ts, shared/shell.tsx -->

---

## Appendix A. Known defects

On 2026-10-01 this appendix listed 73 defects found while writing the specification. All of them were fixed on the branch `fix/defects-and-tests` (since merged), along with four more the new tests found:
- the TTP drawer kept listing a filled item as blocking;
- Submit could race a field save that was still in flight;
- the version-check panel showed closed and duplicate items;
- open live-update streams held database connections, so about 15 open tabs exhausted the pool and every request failed.

Each fix has a regression test (see DEV.md, Testing).

### A.1 Open defects

None. Defects found since are tracked in `docs/known-defects.md`, and none of those is open either: KD-1 to KD-58 are fixed or decided. The code carries no `TODO(KD-n)` marker and no test is marked `it.fails` or `xfail`.

### A.2 Decisions made while fixing (confirm or change)

These were judgment calls made during the fixes. Each is described in the relevant part of this specification.

**The board**
- **Closed boards.** A closed or merged board is read-only for content (2.1 lists it): cards, checks, findings, events, observables, evidence and its captions and type, hypotheses, remediations, the title, texts and assessment confidence, new TTP reports and the team's edits to its TTP reports, new action requests and resubmissions, Ask Gold and Gold replies, and the coach. Links, consolidation, withdrawing and reopening its TTP reports, decisions on action requests already raised, **Mark common**, tombstoning, the management-visible mark, legal hold and member changes still work.
- **IOC decisions.** Once the Intel cell has decided on a value (IOC yes or no), the team can't flag or unflag it from anywhere. Tagging with "flag as IOC" then tags the value without flagging it.
- **The technique gap.** **Pick the ATT&CK technique** can never be waived.
- **MAC addresses** are no longer accepted as an event's source or target (the server used to accept them, despite its own error message). TTP system fields still take them.
- **Withdrawn reports** appear in a collapsed **Withdrawn (n)** group on the board's TTP tab; the header counts still leave them out.
- **The coach.** `@coach` while the coach is paused, rate limited or still answering the person's last question saves the card and skips the coach with a toast.
- **The "during review" badge** was removed.

**The workspace and maps**
- **Systems.** **Back to automatic space** (map menu) and **Make it automatic** (system panel) re-band a system at once.
- **COP import.** **Mark as imported** never imports anything; it only records the release.
- **Bulletins.** Starting from a bulletin opens the board already started from it in that workspace.
- **One board per bulletin.** A unique index now holds each workspace to one board per bulletin (migration `0006_one_board_per_bulletin`). Where an older database had several, only the board that starting from the bulletin opens (the first not merged away) keeps its link; the others keep their cards and their "bulletin" origin but lose the link and its badge.
- **Sign-in.** An allowed `?next=` wins for every user. One the user can't open is ignored: they go to their only area, or pick one on the area picker.
- **CSV import.** The Environment's **Import systems CSV** goes through the review step. The API's direct import endpoint still applies at once.
- **Large maps.** A map with more than 2,000 systems shows the busiest ones first, with a notice.
- **ATT&CK.** The matrix counts sub-technique reports toward their parent technique ("(N sub)").

**The Intel console**
- **Final actor.** There is no empty choice; pick **Unknown actor** to drop an attribution.
- **Team proposals** must be curated before they can be a final actor or a re-attribution target.
- **While Management has a report,** changes to its actor, attribution confidence and rationale are refused; use **Re-attribute**.
- **The version check.** Opening it no longer stores gaps; only the lead's save or forward does. With an external next stage, its **Forward** stays blocked while items are open.
- **IOC notes.** **Clear** keeps the note; an explicit empty note clears it.
- **Overview.**
  - A new **Held TTP reports** tile.
  - **TTP reports waiting for review** leaves held reports out.
  - **Open {investigations}** counts open and draft boards.

**Management and Gold**
- **Executors.** Anyone with an executor group can act on approved tasks routed to that group, and read the task's board while the task is approved. The Gold assistance queue stays Gold-only.
- **Approvals.** Management can approve or deny an action request only after the Intel cell has endorsed it. Since 2026-10-19 there is one exception: the Intel lead can approve an urgent request before endorsing it, on the incident commander's word, while the organization allows it (on by default). Nobody decides on a request they raised or resubmitted unless the organization allows self-approval (2.9).
- **Proposed actors.** Management can open a team-proposed actor's page when a version it can see is attributed to it.
- **Accept selected** (bulk accept) accepts the valid versions and reports the rest.
- **Before execution,** action requests show "Routed to {group}".

**Admin and integrations**
- **Local accounts.** They can't be turned off unless OIDC is configured. Only the change from on to off is refused, so an organization that is already off can still save its other settings.
- **User CSV import.**
  - A blank roles cell leaves an existing user's roles unchanged.
  - An import can't remove the importing admin's own admin role.
- **Action catalog.** Duplicate action keys in one save are refused.
- **Pipeline.** The Management stage has no "May approve action requests" option: Management always approves. The option applies to external stages.
- **Chat message links.**
  - Bulletins link to `/intel/bulletins/{id}` and COP releases to `/intel/cop?tab=releases`; the teams that receive them can open neither (and Management, which has its own COP page, can't open the second). **Review this.**
  - Reports submitted, moved to a stage, re-attributed, or returned by Management link to `/intel/t/{id}`.
  - Versions (created, accepted, recalled) link to `/management/v/{id}`, actor briefs to `/management/briefs/{id}`.
  - Action requests link to the queue that acts next (`/intel/actions` when raised, `/management/actions` when endorsed, `/gold/tasks` when approved), or to the board once executed, returned, declined or denied. Ask Gold links to `/gold/assistance/{id}`.
  - New, returned and withdrawn reports, and the board's own events (created, closed, reopened, merged), link to the team's board.

### A.3 Behaviour that needs a product decision

None open. Every earlier question here was decided, and the decided behaviour is written into the sections above: most on 2026-10-04, and on 2026-11-17 that an admin, not a lead, places and lifts a board's legal hold while the incident is archived, so the purge can follow (2.20). A new question goes here, with the code it concerns, until the product decides.
