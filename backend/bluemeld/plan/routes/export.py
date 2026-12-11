"""Plan routes: a team's plan downloaded as CSV, its questions in one file and the queries and actions of their
investigation plans in the other (SPEC 2.21, 4.17)."""

from __future__ import annotations

from http import HTTPStatus

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from ...api_errors import file_response
from ...core.downloads import content_disposition
from ...core.principal import Principal, current_principal
from ...db import get_db
from .. import export
from ..access import get_plan_workspace
from ..export import CSV_MIME, PlanFile

router = APIRouter()


def _download(db: Session, p: Principal, ws_id: str, file: PlanFile) -> Response:
    ws = get_plan_workspace(db, p, ws_id)
    csv = export.download(db, p, ws, file)
    db.commit()
    return Response(
        content=csv.content,
        media_type=CSV_MIME,
        headers={"Content-Disposition": content_disposition("attachment", csv.name)},
    )


@router.get(
    "/workspaces/{ws_id}/plan/export/questions.csv",
    response_class=Response,
    responses={HTTPStatus.OK.value: file_response("The questions on the plan, a row each, as CSV", CSV_MIME)},
)
def export_questions(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    """Download the questions on the team's plan, a row each, in the order they are worked (whoever reads the plan)."""
    return _download(db, p, ws_id, PlanFile.QUESTIONS)


@router.get(
    "/workspaces/{ws_id}/plan/export/queries.csv",
    response_class=Response,
    responses={HTTPStatus.OK.value: file_response("The queries and actions of the plan, a row each, as CSV", CSV_MIME)},
)
def export_queries(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    """Download the queries and actions of the investigation plans of the questions on the team's plan, a row each,
    with their technical questions and sources (whoever reads the plan)."""
    return _download(db, p, ws_id, PlanFile.QUERIES)
