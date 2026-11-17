"""Profile pictures (SPEC 4.26): a person's own picture, shown in place of their initials wherever
their avatar is.

An upload is read with Pillow and saved again as a square JPEG, so what is stored and served is only
pixels: never the file that was sent, so none of its metadata (a photo's location) and nothing that
isn't an image. Every person signed in to the organization sees every picture in it.
"""

from __future__ import annotations

import hashlib
import io
import struct
import threading
from typing import Final

from PIL import ExifTags, Image, ImageOps
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db import utcnow
from .audit import audit
from .models import User, UserPicture
from .principal import Principal
from .request_errors import InputError

MAX_PICTURE_MB: Final = 5
# The readers Pillow may try on an upload; "JPEG" also opens a camera's JPEG with a preview inside,
# which Pillow names "MPO".
READERS: Final = ("JPEG", "PNG", "WEBP", "GIF")
JPEG_FORMATS: Final = frozenset({"JPEG", "MPO"})
# The most pixels an image may have, checked before it is decoded. A JPEG decodes straight at a
# fraction of its size, so a phone's 48-megapixel photo costs little; the others decode whole.
MAX_JPEG_PIXELS: Final = 50_000_000
MAX_OTHER_PIXELS: Final = 16_000_000
# Modes Pillow scales as they are; any other (16-bit, CMYK) is turned into RGBA first.
SCALABLE_MODES: Final = frozenset({"1", "L", "LA", "P", "RGB", "RGBA"})
# The stored picture: a square this many pixels wide, as a JPEG of this quality. An upload is first
# shrunk to at most `WORKING_SIZE` on a side, so nothing after that works on all its pixels.
PICTURE_SIZE: Final = 256
WORKING_SIZE: Final = PICTURE_SIZE * 4
JPEG_QUALITY: Final = 85
# How much of the picture's SHA-256 its version keeps.
VERSION_CHARS: Final = 16
# Transparency is put on this.
BACKGROUND: Final = (255, 255, 255)
# How many uploads are decoded at once (`decoding`), each holding up to about 150 MB (a 16-megapixel PNG
# with transparency), and how long another waits for its turn.
DECODING_AT_ONCE: Final = 2
DECODE_WAIT_SECONDS: Final = 10
# What turns a picture upright, by its EXIF orientation (as ImageOps.exif_transpose does). It is done to
# the finished square: cropping the middle square and turning it give the same picture either way round.
TURNS: Final = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}

NOT_A_PICTURE: Final = "A profile picture must be a PNG, JPEG, WebP or GIF image."
TOO_MANY_PIXELS: Final = (
    f"The picture has too many pixels: a JPEG may have up to {MAX_JPEG_PIXELS // 1_000_000} megapixels, "
    f"and a PNG, WebP or GIF up to {MAX_OTHER_PIXELS // 1_000_000}. Choose a smaller one."
)
TOO_LARGE: Final = f"A profile picture is limited to {MAX_PICTURE_MB} MB."
BUSY: Final = "Other pictures are being saved just now; try again in a moment."
NO_PICTURE: Final = "This person has no profile picture"
# What Pillow raises for a file it can't read as an image: unknown, truncated or malformed (a broken
# PNG chunk is a SyntaxError, a broken EXIF block a struct.error).
_UNREADABLE: Final = (OSError, SyntaxError, ValueError, EOFError, struct.error)

# Held while an upload is decoded, so a burst of uploads can't hold more memory than this many do.
decoding: Final = threading.BoundedSemaphore(DECODING_AT_ONCE)


def _orientation(im: Image.Image) -> int:
    """The image's EXIF (or XMP) orientation; 1, upright, when it has none or it can't be read."""
    try:
        value = im.getexif().get(ExifTags.Base.Orientation, 1)
    except _UNREADABLE:
        return 1
    return value if isinstance(value, int) else 1


def _on_background(im: Image.Image) -> Image.Image:
    """The image in RGB, with any transparency put on `BACKGROUND`."""
    rgba = im.convert("RGBA")
    ground = Image.new("RGB", rgba.size, BACKGROUND)
    ground.paste(rgba, mask=rgba.getchannel("A"))
    return ground


def _square(im: Image.Image) -> Image.Image:
    """The picture made from an opened image: shrunk first (a JPEG decodes small to begin with),
    then put on white, cropped to its middle square, and turned upright."""
    turn = TURNS.get(_orientation(im))
    im.draft("RGB", (WORKING_SIZE, WORKING_SIZE))  # a JPEG only: decoded at a half, quarter or eighth
    small = im if im.mode in SCALABLE_MODES else im.convert("RGBA")
    small.thumbnail((WORKING_SIZE, WORKING_SIZE), Image.Resampling.LANCZOS)
    square = ImageOps.fit(_on_background(small), (PICTURE_SIZE, PICTURE_SIZE), Image.Resampling.LANCZOS)
    return square.transpose(turn) if turn is not None else square


def square_jpeg(data: bytes) -> bytes:
    """The picture to store for an upload: its middle square, `PICTURE_SIZE` pixels wide and turned the
    way the camera held it, as a JPEG with no metadata (a GIF gives its first frame). `InputError` for
    anything but a PNG, JPEG, WebP or GIF image, or one with too many pixels. Hold `decoding` around it."""
    try:
        opened = Image.open(io.BytesIO(data), formats=READERS)
    except Image.DecompressionBombError as exc:
        raise InputError(TOO_MANY_PIXELS) from exc
    except _UNREADABLE as exc:
        raise InputError(NOT_A_PICTURE) from exc
    with opened as im:
        limit = MAX_JPEG_PIXELS if im.format in JPEG_FORMATS else MAX_OTHER_PIXELS
        if im.width * im.height > limit:
            raise InputError(TOO_MANY_PIXELS)
        try:
            square = _square(im)
        except _UNREADABLE as exc:
            raise InputError(NOT_A_PICTURE) from exc
    out = io.BytesIO()
    square.save(out, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    return out.getvalue()


def save_picture(db: Session, p: Principal, image: bytes) -> None:
    """Make `image` (from `square_jpeg`) the caller's picture, replacing any they had; audited. The
    caller is a person (`require_user`), and the caller commits."""
    version = hashlib.sha256(image).hexdigest()[:VERSION_CHARS]
    picture = db.get(UserPicture, p.id)
    if picture is None:
        db.add(UserPicture(user_id=p.id, org_id=p.org_id, image=image, version=version, updated_at=utcnow()))
    else:
        picture.image, picture.version, picture.updated_at = image, version, utcnow()
    audit(db, p, "user.picture_set", target_type="user", target_id=p.id, version=version)


def remove_picture(db: Session, p: Principal, user: User, action: str) -> None:
    """Remove `user`'s picture, recording `action` when there was one to remove; the caller commits."""
    removed = db.execute(delete(UserPicture).where(UserPicture.user_id == user.id))
    if removed.rowcount:  # type: ignore[attr-defined]  # a DELETE's result is a CursorResult
        audit(db, p, action, target_type="user", target_id=user.id)


def picture_versions(db: Session, org_id: str) -> dict[str, str]:
    """The version of each picture in the organization, by person: what `/v1/me` tells the browser,
    so it asks only for the pictures there are, and asks again only when one changes. In the same
    order every time, so an unchanged list reads the same."""
    rows = db.execute(
        select(UserPicture.user_id, UserPicture.version)
        .where(UserPicture.org_id == org_id)
        .order_by(UserPicture.user_id)
    )
    # a Result has keys(), so dict() would read it as a mapping: hand it the pairs
    return dict(rows.tuples().all())


def picture_of(db: Session, p: Principal, user_id: str) -> UserPicture | None:
    """A person's picture, for someone in their organization; None when there is none, or the person
    is in another organization."""
    picture = db.get(UserPicture, user_id)
    return picture if picture is not None and picture.org_id == p.org_id else None
