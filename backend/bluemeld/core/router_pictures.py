"""Profile pictures (SPEC 4.26): a person sets or removes their own (`/v1/me/picture`), and everyone in
their organization sees it (`/v1/users/{user_id}/picture`). `GET /v1/me` lists whose there are."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy.orm import Session

from ..api_errors import error, file_response
from ..body_limit import BYTES_PER_MB
from ..db import get_db
from .me import MeOut, me_dict
from .models import User
from .pictures import (
    BUSY,
    DECODE_WAIT_SECONDS,
    MAX_PICTURE_MB,
    NO_PICTURE,
    NOT_A_PICTURE,
    TOO_LARGE,
    TOO_MANY_PIXELS,
    decoding,
    picture_of,
    remove_picture,
    save_picture,
    square_jpeg,
)
from .principal import Principal, require_user, writable_when_archived

router = APIRouter(prefix="/v1", tags=["auth"])

JPEG: Final = "image/jpeg"
# A versioned URL's picture never changes (a new picture is a new version), so the browser keeps it;
# without the version, it asks every time.
KEEP: Final = "private, max-age=31536000, immutable"
ASK_AGAIN: Final = "private, no-cache"


def _read_upload(file: UploadFile) -> bytes:
    """The uploaded file's bytes; 413 when it is over `MAX_PICTURE_MB`."""
    limit = MAX_PICTURE_MB * BYTES_PER_MB
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, TOO_LARGE)
    return data


def _decode(data: bytes) -> bytes:
    """The picture `square_jpeg` makes of an upload, when it is this upload's turn; 503 when other
    uploads are still being decoded after `DECODE_WAIT_SECONDS`."""
    # a with statement can't wait a limited time
    if not decoding.acquire(timeout=DECODE_WAIT_SECONDS):  # pylint: disable=consider-using-with
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, BUSY)
    try:
        return square_jpeg(data)
    finally:
        decoding.release()


@router.post(
    "/me/picture",
    responses={
        HTTPStatus.REQUEST_ENTITY_TOO_LARGE.value: error(TOO_LARGE),
        HTTPStatus.UNPROCESSABLE_ENTITY.value: error(f"{NOT_A_PICTURE} Or: {TOO_MANY_PIXELS}"),
        HTTPStatus.SERVICE_UNAVAILABLE.value: error(BUSY),
    },
)
@writable_when_archived
def set_my_picture(
    file: UploadFile = File(...), p: Principal = Depends(require_user), db: Session = Depends(get_db)
) -> MeOut:
    """Set the caller's profile picture from an image, replacing any they had; returns the caller as
    `/me` does. The picture stored is a square JPEG made from it, without its metadata. For people
    only: a service account gets 403."""
    data = _read_upload(file)
    # end the read that signed the caller in, so its connection goes back to the pool while the image
    # decodes (up to a second, or longer waiting its turn)
    db.commit()
    save_picture(db, p, _decode(data))
    db.commit()
    return me_dict(db, p)


@router.delete("/me/picture")
@writable_when_archived
def remove_my_picture(p: Principal = Depends(require_user), db: Session = Depends(get_db)) -> MeOut:
    """Remove the caller's profile picture, so their initials show again; returns the caller as `/me`
    does. Removing none is not an error."""
    user = db.get(User, p.id)
    assert user is not None  # nosec B101  # a signed-in person's row exists (sessions cascade with it)
    remove_picture(db, p, user, "user.picture_removed")
    db.commit()
    return me_dict(db, p)


@router.get(
    "/users/{user_id}/picture",
    response_class=Response,
    responses={
        HTTPStatus.OK.value: file_response("The person's profile picture", JPEG),
        HTTPStatus.NOT_FOUND.value: error("The person has no picture, or is in another organization"),
    },
)
def picture(
    user_id: str, v: str | None = None, p: Principal = Depends(require_user), db: Session = Depends(get_db)
) -> Response:
    """A person's profile picture, for any person in their organization. `v`, the version `/me` lists,
    makes the URL one the browser keeps; a picture changed since is a new version."""
    pic = picture_of(db, p, user_id)
    if pic is None:
        raise HTTPException(HTTPStatus.NOT_FOUND, NO_PICTURE)
    cache = KEEP if v == pic.version else ASK_AGAIN
    return Response(pic.image, media_type=JPEG, headers={"Cache-Control": cache})
