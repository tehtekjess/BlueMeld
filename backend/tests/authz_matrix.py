"""The authorization matrix: what every kind of caller gets from every route.

It is documentation first. Each row is one route, `METHOD /path`, or a variant of one
(`METHOD /path #variant`: another body or another object, named in `authz_requests.REQUESTS`). Each
column is a kind of caller, and each cell what that caller gets when the route is asked about
Blue team 1's objects in the demo organization (see `authz_walk.py` for which objects).

**Columns**

| Column | Caller |
|---|---|
| I | an investigator in Blue team 1 (alice) |
| L | the lead of Blue team 1 (lee) |
| N | an Intel analyst (ivy) |
| D | the Intel lead (ian) |
| M | Management, cleared to AMBER (mara) |
| G | Gold, executor group `gold` (gus) |
| X | an executor-group member with no role at all (`gold` group only) |
| A | the admin |
| O | a member of another workspace: the lead of Blue team 2 (bob) |
| S | a service account holding every scope, for every workspace |
| Z | a service account holding no scope |
| W | a service account holding every scope, limited to Blue team 2 |
| U | nobody signed in |

**Cells**
- `+` allowed: the request got past every permission check. It may still be refused for the
  object's state or the request's content (409, 410 or 422).
- `F` 403: the caller sees the object but may not do this.
- `N` 404: the caller may not see the object (or, for a route, anything it serves).
- `U` 401: not signed in.
- `*`, `f`, `n`: the same as `+`, `F`, `N`, and the behaviour is awaiting a product decision
  (`PENDING`, with the reason; none at present). The tests hold the code to the current behaviour.

**Scopes** (the last column): what a service account needs, checked by removing one scope at a
time from the S account.
- `scope`: without it the account gets what Z gets.
- `scope=F` (or `=N`): without it the account gets 403 (or 404) instead.
- `a|b`: either scope is enough; without both the account gets what Z gets.

Every API route has a row. (The API description and its viewer, `/v1/openapi.json` and `/v1/docs`,
are FastAPI's own pages, public and not listed.)

**A new route** fails `test_matrix_covers_every_route` until it has a row here: decide each
caller's access from SPEC.md, add the row, and give `authz_requests.REQUESTS` its request body or
objects when the defaults don't fit.

The Gold and executor cells are for a board they can read (#2 has an open question for Gold and
an approved task routed to `gold`, which cites the board's evidence), and Management's for objects
a visible version, or an action request in its queues, opens to it. When they may not read the
object, every cell becomes 404; the focused tests in `test_authz_states.py` cover those cases
(evidence no task of Gold's cites, a request still with the Intel cell), and other states (a
closed board, a report under review, TLP clearance for versions, bulletins and COP releases).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from bluemeld.core.models import ApiScope

from authz_walk import parse

MATRIX_TEXT: Final = """
# Route                                                           I L N D M G X A O S Z W U Scopes
## Sign-in and the shell
GET    /v1/auth/config                                            + + + + + + + + + + + + +
POST   /v1/auth/login                                             + + + + + + + + + + + + +
POST   /v1/auth/logout                                            + + + + + + + + + + + + U
GET    /v1/me                                                     + + + + + + + + + + + + U
PATCH  /v1/me                                                     + + + + + + + + + F F F U
POST   /v1/me/picture                                             + + + + + + + + + F F F U
DELETE /v1/me/picture                                             + + + + + + + + + F F F U
GET    /v1/me/coach                                               + + + + + + + + + F F F U
PUT    /v1/me/coach                                               + + + + + + + + + F F F U
GET    /v1/users/{user_id}/picture                                + + + + + + + + + F F F U
POST   /v1/oauth/token                                            + + + + + + + + + + + + +
GET    /v1/auth/oidc/start                                        N N N N N N N N N N N N N
GET    /v1/auth/oidc/callback                                     N N N N N N N N N N N N N

## Workspaces and boards: cards, evidence, events, links, members
GET    /v1/workspaces                                             + + + + + + + + + + + + U
GET    /v1/teams                                                  + + + + + + + + + + + + U
GET    /v1/workspaces/{ws_id}/investigations                      + + + + N N N N N + F N U reports:read
POST   /v1/workspaces/{ws_id}/investigations/deconflict           + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/investigations                      + + F F N N N N N F F N U
GET    /v1/workspaces/{ws_id}/people                              + + + + N N N N N + F N U reports:read
GET    /v1/investigations/{inv_id}                                + + + + N + + N N + N N U reports:read
PATCH  /v1/investigations/{inv_id}                                + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/close                          F + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/reopen                         F + F F N F F N N F N N U reports:read
PUT    /v1/investigations/{inv_id}/legal-hold                     F + F F N F F + N F N N U reports:read
GET    /v1/investigations/{inv_id}/versions                       + + + + N F F N N + N N U reports:read
GET    /v1/investigations/{inv_id}/cards                          + + + + N + + N N + N N U reports:read
POST   /v1/investigations/{inv_id}/cards                          + + + + N F F N N F N N U reports:read
PATCH  /v1/cards/{card_id}                                        + F F F N F F N N F N N U reports:read
PATCH  /v1/cards/{card_id} #intel-card                            F F + F N F F N N F N N U reports:read
POST   /v1/cards/{card_id}/lock                                   + + F F N F F N N F N N U reports:read
POST   /v1/cards/{card_id}/lock #intel-card                       + + + F N F F N N F N N U reports:read
POST   /v1/cards/{card_id}/lock #writing                          + + F F N F F N N F N N U reports:read
DELETE /v1/cards/{card_id}/lock                                   + + F F N F F N N F N N U reports:read
GET    /v1/cards/{card_id}/revisions                              + + + + N + + N N + N N U reports:read
GET    /v1/cards/{card_id}/revisions #live-view                   + + + + + N N N N + N N U reports:read
DELETE /v1/cards/{card_id}/revisions                              F + F F N F F N N F N N U reports:read
DELETE /v1/cards/{card_id}                                        + + F F N F F N N F N N U reports:read
DELETE /v1/cards/{card_id} #lead-note                             F + F F N F F N N F N N U reports:read
DELETE /v1/cards/{card_id} #intel-card                            F F + F N F F N N F N N U reports:read
POST   /v1/cards/{card_id}/promote-evidence                       + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/evidence                       + + F F N F F N N F N N U reports:read
GET    /v1/evidence/{ev_id}                                       + + + + + + + N N + N N U reports:read
GET    /v1/evidence/{ev_id}/download                              + + + + + + + N N + N N U reports:read
PATCH  /v1/evidence/{ev_id}                                       + + F + F F F N N F N N U reports:read
PATCH  /v1/evidence/{ev_id} #type                                 + + + + F F F N N F N N U reports:read
PATCH  /v1/evidence/{ev_id} #management-visible                   F F F + F F F N N F N N U reports:read
PATCH  /v1/evidence/{ev_id} #no-change                            + + + + F F F N N F N N U reports:read
POST   /v1/evidence/{ev_id}/tombstone                             F + F F F F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/evidence                       + + + + N + + N N + N N U reports:read
GET    /v1/tactics                                                + + + + + + + + + + + + U
GET    /v1/techniques                                             + + + + N N N N N + F N U reports:read
GET    /v1/techniques/{attack_id}                                 + + + + N N N N N + F N U reports:read
GET    /v1/investigations/{inv_id}/hypotheses                     + + + + N + + N N + N N U reports:read
POST   /v1/investigations/{inv_id}/hypotheses                     + + F F N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/events                         + + + + N + + N N + N N U events:read
POST   /v1/investigations/{inv_id}/events                         + + F F N F F N N F N N U reports:read
PATCH  /v1/events/{event_id}                                      + + F + N F F N N F N N U events:read
DELETE /v1/events/{event_id}                                      + + F F N F F N N F N N U events:read
POST   /v1/investigations/{inv_id}/events/suggest                 + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/findings/preview               + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/findings                       + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/checks                         + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/links                          + + + + N F F N N + F N U reports:read=N links:write
POST   /v1/investigations/{inv_id}/links #duplicate               F + + + N F F N N F F N U reports:read=N
DELETE /v1/links/{link_id}                                        + + + + N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/merge                          F + + + N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/adjacent                       + + + + N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/adjacent/{other_id}/peek       + + + + N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/remediations                   + + + + N + + N N + N N U reports:read
POST   /v1/investigations/{inv_id}/remediations                   + + F F N F F N N F N N U reports:read
PATCH  /v1/remediations/{rem_id}                                  + + F F N F F N N F N N U reports:read
DELETE /v1/remediations/{rem_id}                                  + + F F N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/members                        + + + + N + + N N + N N U reports:read
POST   /v1/investigations/{inv_id}/members                        F + F F N F F N N F N N U reports:read
DELETE /v1/investigations/{inv_id}/members/{user_id}              F + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/presence                       + + + + N + + N N + N N U reports:read
GET    /v1/investigations/{inv_id}/presence                       + + + + N + + N N + N N U reports:read

## Observables and IOCs
GET    /v1/investigations/{inv_id}/observables                    + + + + N + + N N + N N U observables:read
POST   /v1/investigations/{inv_id}/observables                    + + F F N F F N N F N N U reports:read
PATCH  /v1/investigations/{inv_id}/observables/{obs_id}           + + F F N F F N N F N N U reports:read
DELETE /v1/investigations/{inv_id}/observables/{obs_id}           + + F F N F F N N F N N U reports:read
GET    /v1/observables/{obs_id}                                   + + + + N N N N N + F N U observables:read
PATCH  /v1/observables/{obs_id}                                   F + + + N N N N N F F N U
PATCH  /v1/observables/{obs_id} #subtype                          + + + + N N N N N F F N U
POST   /v1/observables/{obs_id}/ioc                               + + F F N N N N N F F N U
POST   /v1/observables/{obs_id}/ioc #decide                       F F + + N N N N N F F N U
POST   /v1/observables/{obs_id}/relations                         + + + + N N N N N F F N U
DELETE /v1/observable-relations/{rel_id}                          + + F F N N N N N F F N U
GET    /v1/workspaces/{ws_id}/observables                         + + + + N N N N N + F N U observables:read
GET    /v1/workspaces/{ws_id}/observables/index                   + + + + N N N N N + F N U observables:read
POST   /v1/workspaces/{ws_id}/observables/import                  + + F F N N N N N + F N U investigations:create
POST   /v1/observable-classify                                    + + + + N N N N N + F N U observables:read
GET    /v1/observable-taxonomy                                    + + + + + + + + + + + + U
GET    /v1/observable-types                                       + + + + + + + + + + + + U
POST   /v1/observable-types                                       + + + + F F F + + F F F U
PATCH  /v1/observable-types/{key}                                 F F F F F F F + F F F F U
DELETE /v1/observable-types/{key}                                 F F F F F F F + F F F F U
GET    /v1/intel/iocs                                             F F + + F F F F F F F F U
GET    /v1/intel/overlaps                                         F F + + F F F F F F F F U

## TTP reports
GET    /v1/investigations/{inv_id}/ttp-reports                    + + + + N F F N N + N N U reports:read
POST   /v1/investigations/{inv_id}/ttp-reports                    + + F F N F F N N F N N U reports:read
GET    /v1/workspaces/{ws_id}/ttp-reports                         + + + + N N N N N + F N U reports:read
GET    /v1/ttp-reports/{ttp_id}                                   + + + + N N N N N + N N U reports:read
PATCH  /v1/ttp-reports/{ttp_id}                                   + + + + N N N N N F N N U reports:read
PATCH  /v1/ttp-reports/{ttp_id} #intel-zone                       + + + + N N N N N F N N U reports:read
PUT    /v1/ttp-reports/{ttp_id}/systems                           + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/observables                       + + F F N N N N N F N N U reports:read
DELETE /v1/ttp-reports/{ttp_id}/observables/{obs_id}              + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/evidence                          + + F F N N N N N F N N U reports:read
DELETE /v1/ttp-reports/{ttp_id}/evidence/{ev_id}                  + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/events                            + + F F N N N N N F N N U reports:read
DELETE /v1/ttp-reports/{ttp_id}/events/{event_id}                 + + F F N N N N N F N N U reports:read
GET    /v1/investigations/{inv_id}/technique-hints                + + F F N F F N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/check                             + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/submit                            + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/gaps/{gap_id}/waive               + + F F N N N N N F N N U reports:read
DELETE /v1/ttp-reports/{ttp_id}/gaps/{gap_id}/waive               + + F + N N N N N F N N U reports:read
GET    /v1/ttp-reports/{ttp_id}/gaps                              + + + + N N N N N + N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/withdraw                          + + F F N N N N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/reopen                            F + F F N N N N N F N N U reports:read
GET    /v1/ttp-reports/{ttp_id}/versions                          + + + + N N N N N + N N U reports:read
GET    /v1/ttp-reports/{ttp_id}/replay                            + + + + N N N N N + N N U reports:read
GET    /v1/ttp-templates                                          + + + + + + + + + + F + U reports:read
GET    /v1/ttp-templates/resolve                                  + + + + + + + + + + F + U reports:read
PUT    /v1/intel/ttp-templates/{attack_id}                        F F + + F F F F F F F F U
DELETE /v1/intel/ttp-templates/{attack_id}                        F F + + F F F F F F F F U

## Threat actors, briefs and the Management dashboard
GET    /v1/threat-actors                                          + + + + + F + + + + + + U
POST   /v1/threat-actors                                          + + F F N N N N N F F N U
POST   /v1/threat-actors #curated                                 F F + + F F F F F F F F U
GET    /v1/threat-actors/{actor_id}                               + + + + N N N N N N N N U
PATCH  /v1/threat-actors/{actor_id}                               F F + + N N N N N N N N U
POST   /v1/threat-actors/{actor_id}/merge                         F F + + N N N N N N N N U
GET    /v1/threat-actors/{actor_id}/replay                        + + + + + N N N + F N F U reports:read
PUT    /v1/intel/threat-actors/{actor_id}/brief                   F F + + F F F F F F F F U
POST   /v1/intel/threat-actors/{actor_id}/brief/publish           F F F + F N N N F F N F U reports:read
GET    /v1/actor-briefs                                           + + F F F F F F + F F F U
GET    /v1/actor-brief-versions/{bv_id}                           N N + + + N N N N N N N U
GET    /v1/actor-brief-versions/{bv_id}/replay                    N N + + + N N N N N N N U
POST   /v1/management/actor-brief-versions/{bv_id}/acknowledge    F F F F + F F F F F F F U
GET    /v1/management/dashboard                                   F F F F + F F F F F F F U

## Review, versions and Management
GET    /v1/investigations/{inv_id}/replay                         + + + + N F F N N F N N U reports:read
GET    /v1/replay                                                 + + + + N F F N N + F N U events:read
GET    /v1/replay #workspace                                      + + + + N N N N N + F N U events:read
GET    /v1/intel/queue                                            F F + + F F F F F F F F U
GET    /v1/intel/ttp-reports                                      F F + + F F F F F F F F U
GET    /v1/intel/investigations                                   F F + + F F F F F F F F U
GET    /v1/intel/overview                                         F F + + F F F F F F F F U
POST   /v1/intel/ttp-reports/{ttp_id}/claim                       F F + + N N N N N F N N U reports:read
POST   /v1/intel/ttp-reports/reattribute                          F F + + F F F F F F F F U
POST   /v1/intel/ttp-reports/{ttp_id}/return                      F F + + N N N N N F N N U reports:read
POST   /v1/intel/ttp-reports/{ttp_id}/hold                        F F + + N N N N N F N N U reports:read
POST   /v1/intel/ttp-reports/{ttp_id}/forward                     F F F + N N N N N F N N U reports:read
PATCH  /v1/intel/ttp-reports/{ttp_id}                             F F + + N N N N N F N N U reports:read
POST   /v1/intel/ttp-reports/{ttp_id}/comments                    F F + + N N N N N F N N U reports:read
GET    /v1/intel/ttp-reports/{ttp_id}/version-draft               F F + + N N N N N F N N U reports:read
PUT    /v1/intel/ttp-reports/{ttp_id}/version-draft               F F F + N N N N N F N N U reports:read
GET    /v1/intel/ttp-reports/{ttp_id}/replay-preview              F F + + N N N N N F N N U reports:read
POST   /v1/intel/versions/{ver_id}/recall                         F F F + F F F F F F F F U
POST   /v1/intel/investigations/{inv_id}/merge                    F F + + N F F N N F N N U reports:read
POST   /v1/intel/investigations/{inv_id}/cards                    F F + + N F F N N F N N U reports:read
GET    /v1/versions                                               + + + + + + + + + + + + U
GET    /v1/versions/{ver_id}                                      + + + + + N N N N + N N U reports:read
GET    /v1/versions/{ver_id}/replay                               + + + + + N N N N + N N U reports:read
GET    /v1/management/versions                                    F F F F + F F F F F F F U
GET    /v1/management/versions/{ver_id}                           F F F F + F F F F F F F U
GET    /v1/management/versions/{ver_id}/replay                    F F F F + F F F F F F F U
POST   /v1/management/versions/{ver_id}/accept                    F F F F + F F F F F F F U
POST   /v1/management/versions/accept                             F F F F + F F F F F F F U
POST   /v1/management/versions/{ver_id}/return                    F F F F + F F F F F F F U
POST   /v1/management/versions/{ver_id}/request-update            F F F F + F F F F F F F U
GET    /v1/management/investigations                              F F F F + F F F F F F F U
GET    /v1/management/investigations/{inv_id}                     F F F F + F F F F F F F U
POST   /v1/management/investigations/{inv_id}/comments            F F F F + F F F F F F F U
POST   /v1/cards/{card_id}/suggestion                             + + + + N N N N N F N N U reports:read
POST   /v1/management/versions/{ver_id}/acknowledge               F F F F + F F F F F F F U
POST   /v1/management/bulletins/{bul_id}/acknowledge              F F F F + F F F F F F F U
GET    /v1/management/acknowledgements                            F F F F + F F F F F F F U

## Action requests and Gold
GET    /v1/action-types                                           + + + + + + + + + + + + U
POST   /v1/investigations/{inv_id}/action-requests                + + F F N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/action-requests                + + + + N + + N N + N N U reports:read
GET    /v1/action-requests/{ar_id}                                + + + + + N N N N + N N U actions:approve|reports:read
PATCH  /v1/action-requests/{ar_id}                                + + F F F N N N N F N N U actions:approve|reports:read
GET    /v1/intel/action-requests                                  F F + + F F F F F F F F U
POST   /v1/action-requests/{ar_id}/endorse                        F F + + F N N N N F N N U actions:approve|reports:read
POST   /v1/action-requests/{ar_id}/return                         F F + + F N N N N F N N U actions:approve|reports:read
POST   /v1/action-requests/{ar_id}/decline                        F F + + F N N N N F N N U actions:approve|reports:read
GET    /v1/management/action-requests                             F F F F + F F F F F F F U
POST   /v1/action-requests/{ar_id}/approve                        F F F F + N N N N F N N U actions:approve|reports:read
POST   /v1/action-requests/{ar_id}/deny                           F F F F + N N N N F N N U actions:approve|reports:read
GET    /v1/gold/tasks                                             F F F F F + + F F F F F U
POST   /v1/gold/tasks/{ar_id}/executed                            F F F F F + + N N + N N U actions:approve|reports:read actions:execute=F
POST   /v1/gold/tasks/{ar_id}/failed                              F F F F F + + N N + N N U actions:approve|reports:read actions:execute=F
POST   /v1/investigations/{inv_id}/assistance-requests            + + F F N F F N N F N N U reports:read
GET    /v1/investigations/{inv_id}/assistance-requests            + + + + N + + N N + N N U reports:read
GET    /v1/gold/assistance                                        F F F F F + F F F F F F U
POST   /v1/gold/assistance/{asr_id}/reply                         F F F F F + F F F F F F U
POST   /v1/gold/assistance/{asr_id}/resolve                       + + F F N + F N N F N N U reports:read

## Bulletins
GET    /v1/workspaces/{ws_id}/bulletins                           + + + + N N N N N + F N U reports:read
POST   /v1/bulletins/{bul_id}/start-investigation                 + + F F N N N N N F F N U
GET    /v1/intel/bulletins                                        F F + + F F F F F F F F U
POST   /v1/intel/bulletins                                        F F + + F F F F F + F + U bulletins:draft
POST   /v1/intel/bulletins/from-ttp-reports                       F F + + F F F F F F F F U
GET    /v1/intel/bulletins/{bul_id}                               F F + + F F F F F F F F U
PATCH  /v1/intel/bulletins/{bul_id}                               F F + + F F F F F F F F U
DELETE /v1/intel/bulletins/{bul_id}                               F F + + F F F F F F F F U
POST   /v1/intel/bulletins/{bul_id}/publish                       F F F + F F F F F F F F U
GET    /v1/management/bulletins                                   F F + + + + F F F F F F U

## Environment and the network map
GET    /v1/workspaces/{ws_id}/environment                         + + + + N N N N N + F N U systems:read
GET    /v1/workspaces/{ws_id}/systems                             + + + + N N N N N + F N U systems:read
POST   /v1/workspaces/{ws_id}/systems                             + + F F N N N N N F F N U
GET    /v1/systems/{system_id}                                    + + + + N N N N N + F N U systems:read
PATCH  /v1/systems/{system_id}                                    + + F F N N N N N F F N U
POST   /v1/systems/{system_id}/identifiers                        + + F F N N N N N F F N U
DELETE /v1/systems/{system_id}/identifiers/{observable_id}        + + F F N N N N N F F N U
POST   /v1/systems/{system_id}/merge                              + + F F N N N N N F F N U
POST   /v1/systems/{system_id}/unmerge                            + + F F N N N N N F F N U
POST   /v1/systems/{system_id}/split                              + + F F N N N N N F F N U
GET    /v1/workspaces/{ws_id}/systems/merge-suggestions           + + + + N N N N N + F N U systems:read
GET    /v1/systems/{system_id}/events                             + + + + N N N N N + F N U events:read
POST   /v1/workspaces/{ws_id}/environment/systems/import          + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/environment/uploads                 + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/environment/import-organization-map + + F F N N N N N F F N U
POST   /v1/environment/uploads/{upload_id}/build-map              + + F F N N N N N F F N U
GET    /v1/environment/uploads/{upload_id}                        + + F F N N N N N F F N U
POST   /v1/environment/uploads/{upload_id}/proposal/accept        + + F F N N N N N F F N U
POST   /v1/environment/uploads/{upload_id}/proposal/discard       + + F F N N N N N F F N U
GET    /v1/workspaces/{ws_id}/map                                 + + + + N N N N N + F N U systems:read
PUT    /v1/workspaces/{ws_id}/map/positions                       + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/map/reset-positions                 F + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/map/reset-positions #subnet         + + F F N N N N N F F N U
GET    /v1/workspaces/{ws_id}/environment/{kind}                  + + + + N N N N N + F N U systems:read
POST   /v1/workspaces/{ws_id}/environment/{kind}                  + + F F N N N N N F F N U
PATCH  /v1/workspaces/{ws_id}/environment/{kind}/{obj_id}         + + F F N N N N N F F N U
DELETE /v1/workspaces/{ws_id}/environment/{kind}/{obj_id}         + + F F N N N N N F F N U

## The coach and the Intel libraries
POST   /v1/investigations/{inv_id}/coach                          + + F F N F F N N F N N U reports:read
POST   /v1/investigations/{inv_id}/coach/rewrite                  + + F F N F F N N F N N U reports:read
POST   /v1/ttp-reports/{ttp_id}/coach-review                      + + F F N N N N N F N N U reports:read
GET    /v1/intel/question-bank                                    F F + + F F F + F F F F U
PUT    /v1/intel/question-bank                                    F F + + F F F F F F F F U
GET    /v1/intel/data-sources                                     F F + + F F F + F F F F U
PUT    /v1/intel/data-sources                                     F F + + F F F F F F F F U
GET    /v1/intel/canned-questions                                 F F + + F F F F F F F F U
PUT    /v1/intel/canned-questions                                 F F + + F F F F F F F F U
POST   /v1/intel/coach-controls/pause                             F F + + F F F F F F F F U
GET    /v1/intel/coach-controls                                   F F + + F F F F F F F F U
GET    /v1/admin/agent-log                                        F F F F F F F + F F F F U

## Integrations
GET    /v1/stream                                                 + + + + + + + + + + + + U
GET    /v1/events                                                 F F F F F F F + F + F + U feed:read|reports:read
POST   /v1/reviews/{review_id}/decision                           F F F F F F F F F N F N U reports:review
GET    /v1/reviews/{review_id}                                    F F F F F F F F F N N N U
POST   /v1/workspaces/{ws_id}/intake                              + + F F N N N N N + F N U investigations:create
POST   /v1/bulletins/import                                       F F + + F F F F F + F + U bulletins:draft
GET    /v1/versions/{ver_id}/export                               + + + + + N N N N + N N U reports:read
GET    /v1/versions/{ver_id}/export #stix                         + + + + F N N N N + N N U reports:read
GET    /v1/organizations/{org_id}/export                          F F F F F F F + F F F F U
GET    /v1/organizations/{org_id}/close-out                       F F F F F F F + F F F F U

## The common operating picture
GET    /v1/cop/map                                                F F + + + F F F F F F F U
GET    /v1/cop/systems                                            F F + + F F F F F F F F U
POST   /v1/cop/systems                                            F F + + F F F + F F F F U
PATCH  /v1/cop/systems/{cop_id}                                   F F + + F F F F F F F F U
POST   /v1/cop/build                                              F F + + F F F + F F F F U
GET    /v1/cop/link-candidates                                    F F + + F F F F F F F F U
POST   /v1/cop/links                                              F F + + F F F F F F F F U
DELETE /v1/cop/links/{system_id}                                  F F + + F F F F F F F F U
POST   /v1/intel/cop/releases                                     F F F + F F F F F F F F U
GET    /v1/cop/releases                                           F F + + + F F F F F F F U
GET    /v1/cop/releases/{release_id}                              F F + + + F F F F F F F U
GET    /v1/workspaces/{ws_id}/cop/releases                        + + + + N N N N N + F N U systems:read
GET    /v1/workspaces/{ws_id}/cop/releases/{release_id}/diff      + + + + N N N N N + F N U systems:read
POST   /v1/workspaces/{ws_id}/cop/releases/{release_id}/import    + + + + N N N N N F F N U
GET    /v1/workspaces/{ws_id}/cop/lookup                          + + + + N N N N N + F N U systems:read

## The link chart and questions
GET    /v1/workspaces/{ws_id}/chart                               + + + + N N N N N F F N U
PUT    /v1/workspaces/{ws_id}/chart/positions                     + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/chart/positions/reset               + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/chart/suggestions/accept            + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/chart/suggestions/dismiss           + + F F N N N N N F F N U
POST   /v1/workspaces/{ws_id}/campaigns                           + + + + N N N N N F F N U
PATCH  /v1/campaigns/{campaign_id}                                + + + + N N N N N N N N U
POST   /v1/campaigns/{campaign_id}/draft                          + + + + N N N N N N N N U
DELETE /v1/campaigns/{campaign_id}                                + + + + N N N N N N N N U
GET    /v1/campaigns/{campaign_id}/replay                         + + + + N N N N N N N N U
GET    /v1/workspaces/{ws_id}/questions                           + + + + N N N N N N N N U
GET    /v1/workspaces/{ws_id}/questions/people                    + + + + N N N N N N N N U
GET    /v1/workspaces/{ws_id}/questions/returned                  + + + + N N N N N N N N U
POST   /v1/workspaces/{ws_id}/questions                           + + + + N N N N N N N N U
POST   /v1/questions/{question_id}/answer                         + + + + N N N N N N N N U
POST   /v1/questions/{question_id}/reopen                         + + + + N N N N N N N N U
DELETE /v1/questions/{question_id}                                F + + F N N N N N N N N U
GET    /v1/intel/questions                                        F F + + F F F F F F F F U
POST   /v1/intel/questions                                        F F + + F F F F F F F F U

## Requirements
GET    /v1/requirements                                           + + + + + F F F + F F F U
POST   /v1/requirements                                           + + + + + F F F + F F F U
GET    /v1/requirements/suggestions                               + + + + + F F F + F F F U
PUT    /v1/requirements/order                                     F F + + + F F F F F F F U
GET    /v1/requirements/{req_id}                                  F F + + + F F F F F F F U
PATCH  /v1/requirements/{req_id}                                  F F + + + F F F F F F F U
POST   /v1/requirements/{req_id}/answer                           F F + + + F F F F F F F U
POST   /v1/requirements/{req_id}/approve                          F F F F + F F F F F F F U
POST   /v1/requirements/{req_id}/approve #suggestion              F F F F + F F F F F F F U
POST   /v1/requirements/{req_id}/decline                          F F F F + F F F F F F F U
POST   /v1/requirements/{req_id}/decline #suggestion              F F F F + F F F F F F F U
POST   /v1/requirements/{req_id}/withdraw                         F F F F + F F F F F F F U
POST   /v1/requirements/{req_id}/withdraw #suggestion             F + F F F F F F F F F F U

## Plan
GET    /v1/plans/waiting                                          F F + + + F F F F F F F U
GET    /v1/workspaces/{ws_id}/plan                                + + + + + N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/requirements                   + + + + + N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/theory/versions                + + + + + N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/theory                         + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/theory/suggestion/withdraw     F + F F F N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/theory/suggestion/approve      F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/theory/suggestion/decline      F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/known                          + + + + + N N N N N N N U
PATCH  /v1/workspaces/{ws_id}/plan/known/{known_id}               + + + + + N N N N N N N U
DELETE /v1/workspaces/{ws_id}/plan/known/{known_id}               + + + + + N N N N N N N U

## Administration
GET    /v1/admin/organization                                     F F F F F F F + F F F F U
PUT    /v1/admin/organization                                     F F F F F F F + F F F F U
GET    /v1/admin/kit                                              F F F F F F F + F F F F U
POST   /v1/admin/kit                                              F F F F F F F + F F F F U
POST   /v1/admin/organization/archive                             F F F F F F F + F F F F U
POST   /v1/admin/organization/unarchive                           F F F F F F F + F F F F U
GET    /v1/admin/pipeline                                         F F F F F F F + F F F F U
PUT    /v1/admin/pipeline                                         F F F F F F F + F F F F U
GET    /v1/admin/users                                            F F F F F F F + F F F F U
POST   /v1/admin/users                                            F F F F F F F + F F F F U
PATCH  /v1/admin/users/{user_id}                                  F F F F F F F + F F F F U
DELETE /v1/admin/users/{user_id}/picture                          F F F F F F F + F F F F U
POST   /v1/admin/import/users                                     F F F F F F F + F F F F U
GET    /v1/admin/workspaces                                       F F F F F F F + F F F F U
POST   /v1/admin/workspaces                                       F F F F F F F + F F F F U
PATCH  /v1/admin/workspaces/{ws_id}                               F F F F F F F + F F F F U
POST   /v1/admin/import/workspaces                                F F F F F F F + F F F F U
GET    /v1/admin/api-clients                                      F F F F F F F + F F F F U
POST   /v1/admin/api-clients                                      F F F F F F F + F F F F U
PATCH  /v1/admin/api-clients/{client_id}                          F F F F F F F + F F F F U
POST   /v1/admin/api-clients/{client_id}/rotate                   F F F F F F F + F F F F U
GET    /v1/admin/webhooks                                         F F F F F F F + F F F F U
POST   /v1/admin/webhooks                                         F F F F F F F + F F F F U
PATCH  /v1/admin/webhooks/{hook_id}                               F F F F F F F + F F F F U
DELETE /v1/admin/webhooks/{hook_id}                               F F F F F F F + F F F F U
POST   /v1/admin/webhooks/{hook_id}/test                          F F F F F F F + F F F F U
GET    /v1/admin/action-types                                     F F F F F F F + F F F F U
PUT    /v1/admin/action-types                                     F F F F F F F + F F F F U
POST   /v1/admin/attack/import                                    F F F F F F F + F F F F U
GET    /v1/admin/audit                                            F F F F F F F + F F F F U
GET    /v1/admin/audit/mine                                       + + + + + + + + + + + + U

## The server
GET    /v1/health                                                 + + + + + + + + + + + + +
GET    /{path:path}                                               + + + + + + + + + + + + +
"""

# Cells awaiting a product decision (written `*`, `f` or `n` above), by row: why. None at present: the
# decisions of October 2026 (SPEC Appendix A.3, KD-53 to KD-55) settled every one.
PENDING: Final[Mapping[str, str]] = {}

# Rows where SPEC.md is silent or ambiguous, and the matrix records what the code does.
SPEC_GAPS: Final[Mapping[str, str]] = {
    "GET /v1/auth/oidc/start": "404 for everyone because the tests run without OIDC configured",
    "GET /v1/auth/oidc/callback": "404 for everyone because the tests run without OIDC configured",
    "POST /v1/investigations/{inv_id}/presence": (
        "anyone who reads the board (Gold, an executor, a service account) sends the heartbeat and is shown"
        " as present"
    ),
    "PATCH /v1/ttp-reports/{ttp_id}": "Intel editing a draft report gets 409 (its state) before 403 (the team zone)",
    "PATCH /v1/ttp-reports/{ttp_id} #intel-zone": (
        "on a report under review the team gets 409 (its state) before 403 (the Intel zone)"
    ),
    "GET /v1/ttp-reports/{ttp_id}/replay": (
        "reports:read alone opens a report's draft replay, which carries board events and the team's map"
    ),
    "POST /v1/workspaces/{ws_id}/intake": (
        "team members may use intake too (a draft board); SPEC names only service accounts"
    ),
    "POST /v1/threat-actors": "Intel proposing for a workspace gets 403; SPEC says Intel creates curated actors",
    "POST /v1/intel/threat-actors/{actor_id}/brief/publish": (
        "the actor is looked up before the role check: a caller who can't see it gets 404, others 403"
    ),
    "GET /v1/threat-actors": "a person with no role (X) gets an empty list, as the admin does",
    "GET /v1/ttp-templates": "every person reads the templates, Gold, executors and the admin included",
}


MATRIX: Final = parse(MATRIX_TEXT)
ALL_SCOPES: Final = frozenset(ApiScope)
