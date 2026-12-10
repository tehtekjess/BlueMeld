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
"""
