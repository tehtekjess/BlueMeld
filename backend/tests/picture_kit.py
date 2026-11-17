"""Images to upload as profile pictures (SPEC 4.26), made with Pillow as the server reads them."""

from __future__ import annotations

import io
from typing import Any, Final

from PIL import Image

RED: Final = (200, 30, 30)
UPLOAD_PATH: Final = "/v1/me/picture"


def image_bytes(
    fmt: str = "PNG", size: tuple[int, int] = (64, 48), mode: str = "RGB", color: Any = RED, **save: Any
) -> bytes:
    """An image of one colour, saved as `fmt` with Pillow's `save` options."""
    out = io.BytesIO()
    Image.new(mode, size, color).save(out, format=fmt, **save)
    return out.getvalue()


def upload(data: bytes, name: str = "me.png", mime: str = "image/png") -> dict[str, Any]:
    """The multipart files of a picture upload."""
    return {"files": {"file": (name, io.BytesIO(data), mime)}}
