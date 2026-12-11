"""The authorization matrix's rows for a team's plan (SPEC 2.21): `authz_matrix.py` says what the columns and cells
mean, and joins these rows to its own."""

from __future__ import annotations

from typing import Final

PLAN_MATRIX_TEXT: Final = """
# Route                                                           I L N D M G X A O S Z W U Scopes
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
GET    /v1/workspaces/{ws_id}/plan/list                           + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses                     + + + + + N N N N N N N U
PATCH  /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}            + + + + + N N N N N N N U
PATCH  /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id} #verdict   F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/approve    F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/decline    F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/withdraw   F F F F + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/approve #suggestion   F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/decline #suggestion   F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/withdraw #suggestion  F + F F F N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/requirements/{req_id}/hypotheses          F F + + + N N N N N N N U
DELETE /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}            F F + + + N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected   F F + + + N N N N N N N U
DELETE /v1/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected   F F + + + N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/people                         + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions                      + + + + + N N N N N N N U
PATCH  /v1/workspaces/{ws_id}/plan/questions/{pq_id}              + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/move         F + + + + N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/questions/{pq_id}/level        F + + + + N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/questions/{pq_id}/owner        F + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/answer       F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/reopen       + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/approve      F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/decline      F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/withdraw     F F F F + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/approve #suggestion     F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/decline #suggestion     F F + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/withdraw #suggestion    F + F F F N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/questions/{pq_id}/rows         + + + + + N N N N N N N U
POST   /v1/workspaces/{ws_id}/plan/questions/{pq_id}/rows         + + + + F N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/rows/{row_id}                  + + + + F N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/rows/{row_id}/answer           + + + + F N N N N N N N U
PATCH  /v1/workspaces/{ws_id}/plan/steps/{step_id}                + + + + F N N N N N N N U
DELETE /v1/workspaces/{ws_id}/plan/rows/{row_id}                  + + + + F N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/rows/{row_id}/investigation    + + + + F N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/steps/{step_id}/cards          + + + + F N N N N N N N U
DELETE /v1/workspaces/{ws_id}/plan/questions/{pq_id}              F F + + + N N N N N N N U
PUT    /v1/workspaces/{ws_id}/plan/questions/{pq_id}/investigations          + + + + F N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/investigations                 + + + + F N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/export/questions.csv           + + + + + N N N N N N N U
GET    /v1/workspaces/{ws_id}/plan/export/queries.csv             + + + + + N N N N N N N U
GET    /v1/investigations/{inv_id}/plan                           + + + + N N N N N N N N U
PUT    /v1/investigations/{inv_id}/plan                           + + + + N N N N N N N N U
## The coach on a team's plan: a person who reads the plan; a service account, 403 whatever plan it names
GET    /v1/workspaces/{ws_id}/plan/coach                          + + + + + N N N N F F F U
POST   /v1/workspaces/{ws_id}/plan/coach/review                   + + + + + N N N N F F F U
POST   /v1/workspaces/{ws_id}/plan/coach/ask                      + + + + + N N N N F F F U
"""
