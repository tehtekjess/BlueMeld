"""Profile pictures (SPEC 4.26): a person sets, replaces and removes their own; everyone in their
organization sees it and nobody outside it does; what is stored is a square JPEG made from the upload,
without its metadata; anything but an image is refused; an admin removes one that shouldn't be shown;
and each change is audited."""

from __future__ import annotations

import io
import struct
from typing import Any

import pytest
from kit_testkit import new_org
from PIL import Image

from bluemeld.core import router_pictures
from bluemeld.core.pictures import (
    BUSY,
    DECODING_AT_ONCE,
    MAX_PICTURE_MB,
    NOT_A_PICTURE,
    PICTURE_SIZE,
    TOO_LARGE,
    TOO_MANY_PIXELS,
    decoding,
)

from conftest import UserClient
from picture_kit import RED, UPLOAD_PATH, image_bytes, upload
from small_org import SmallOrg

BLUE = (30, 30, 200)
WHITE = (255, 255, 255)
# EXIF tags: the camera's make, which way the camera was held, and bits per sample (a number).
EXIF_MAKE = 0x010F
EXIF_ORIENTATION = 0x0112
EXIF_BITS_PER_SAMPLE = 0x0102
# TIFF field types: text, and a 16-bit number.
TIFF_ASCII, TIFF_SHORT = 2, 3
# "Rotate 90° clockwise to show it" (EXIF orientation 6).
HELD_SIDEWAYS = 6
# How far a JPEG's colour may stray from what was drawn.
JPEG_SLACK = 40


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _id(c: UserClient) -> str:
    return str(c.ok("get", "/v1/me")["user"]["id"])


def _set(c: UserClient, data: bytes, name: str = "me.png", mime: str = "image/png") -> Any:
    """`c` uploads `data` as their picture; the `/me` it answers (untyped JSON)."""
    return c.ok("post", UPLOAD_PATH, **upload(data, name, mime))


def _picture(c: UserClient, user_id: str) -> Image.Image:
    """The picture `c` is served of `user_id`, decoded."""
    r = c.get(f"/v1/users/{user_id}/picture")
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg", r.text
    im = Image.open(io.BytesIO(r.content))
    im.load()
    return im


def _near(pixel: Any, color: tuple[int, int, int]) -> bool:
    return all(abs(a - b) <= JPEG_SLACK for a, b in zip(pixel, color, strict=True))


def _sideways_photo() -> Image.Image:
    """A landscape photo whose left half is red, as a camera held on its side sees a portrait."""
    sideways = Image.new("RGB", (80, 40), BLUE)
    sideways.paste(RED, (0, 0, 40, 40))
    return sideways


def _assert_upright(im: Image.Image) -> None:
    """Turned upright, the photo's left half is on top; the middle square keeps a little of each."""
    assert _near(im.getpixel((PICTURE_SIZE // 2, 10)), RED)
    assert _near(im.getpixel((PICTURE_SIZE // 2, PICTURE_SIZE - 10)), BLUE)


def _tiff(entries: list[tuple[int, int, int, bytes]]) -> bytes:
    """A little-endian TIFF block with one IFD of (tag, type, count, value): a value of up to four bytes
    in its entry, a longer one after the IFD."""
    after_ifd = 8 + 2 + 12 * len(entries) + 4
    ifd, extra = struct.pack("<H", len(entries)), b""
    for tag, kind, count, value in sorted(entries):
        if len(value) <= 4:
            ifd += struct.pack("<HHI", tag, kind, count) + value.ljust(4, b"\0")
        else:
            ifd += struct.pack("<HHII", tag, kind, count, after_ifd + len(extra))
            extra += value
    return b"II*\0" + struct.pack("<I", 8) + ifd + struct.pack("<I", 0) + extra


def _jpeg_with_exif(im: Image.Image, tiff: bytes) -> bytes:
    """`im` as a JPEG carrying `tiff` as its EXIF block, written as is (Pillow won't write a broken one)."""
    out = io.BytesIO()
    im.save(out, format="JPEG")
    jpeg, app1 = out.getvalue(), b"Exif\0\0" + tiff
    return jpeg[:2] + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + jpeg[2:]


def _audit(org: SmallOrg, action: str) -> list[tuple[str, str, Any]]:
    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": action})
    return [(e["action"], e["target_id"], e["detail"]) for e in entries]


def test_a_person_sets_their_picture_and_everyone_in_the_organization_sees_it(org):
    lead = _id(org.lead)
    me = _set(org.lead, image_bytes())
    version = me["pictures"][lead]
    assert org.intel_lead.ok("get", "/v1/me")["pictures"] == {lead: version}
    im = _picture(org.intel_lead, lead)
    assert im.format == "JPEG" and im.size == (PICTURE_SIZE, PICTURE_SIZE)
    assert _near(im.getpixel((PICTURE_SIZE // 2, PICTURE_SIZE // 2)), RED)


def test_the_versioned_address_is_kept_and_the_plain_one_asked_again(org):
    lead = _id(org.lead)
    version = _set(org.lead, image_bytes())["pictures"][lead]
    kept = org.mgmt.get(f"/v1/users/{lead}/picture", params={"v": version})
    plain = org.mgmt.get(f"/v1/users/{lead}/picture")
    assert "immutable" in kept.headers["cache-control"]
    assert plain.headers["cache-control"] == "private, no-cache"
    assert kept.content == plain.content


def test_a_new_picture_replaces_the_old_with_a_new_version(org):
    lead = _id(org.lead)
    first = _set(org.lead, image_bytes())["pictures"][lead]
    second = _set(org.lead, image_bytes(color=BLUE))["pictures"][lead]
    assert first != second
    assert _near(_picture(org.mgmt, lead).getpixel((10, 10)), BLUE)


def test_the_stored_picture_leaves_the_uploads_metadata_behind(org):
    exif = Image.Exif()
    exif[EXIF_MAKE] = "Camera Co"
    _set(org.lead, image_bytes("JPEG", exif=exif.tobytes()), "photo.jpg", "image/jpeg")
    im = _picture(org.mgmt, _id(org.lead))
    assert not im.getexif() and "exif" not in im.info


def test_a_picture_is_turned_the_way_the_camera_held_it_then_cropped_to_its_middle(org):
    exif = Image.Exif()
    exif[EXIF_ORIENTATION] = HELD_SIDEWAYS
    out = io.BytesIO()
    _sideways_photo().save(out, format="JPEG", exif=exif.tobytes())
    _set(org.lead, out.getvalue(), "photo.jpg", "image/jpeg")
    _assert_upright(_picture(org.mgmt, _id(org.lead)))


def test_regression_a_photo_whose_exif_has_a_tag_of_the_wrong_type_is_still_turned_upright(org):
    # Regression (review of the first version): rewriting such an EXIF block to turn the photo raised
    # struct.error, a 500. The block is read, never written.
    exif = _tiff(
        [
            (EXIF_BITS_PER_SAMPLE, TIFF_ASCII, 10, b"Camera Co\0"),
            (EXIF_ORIENTATION, TIFF_SHORT, 1, struct.pack("<H", HELD_SIDEWAYS)),
        ]
    )
    _set(org.lead, _jpeg_with_exif(_sideways_photo(), exif), "photo.jpg", "image/jpeg")
    _assert_upright(_picture(org.mgmt, _id(org.lead)))


@pytest.mark.filterwarnings("ignore:Corrupt EXIF data")  # Pillow says so, then reads no orientation
def test_an_exif_block_that_cannot_be_read_leaves_the_photo_as_it_is(org):
    _set(org.lead, _jpeg_with_exif(_sideways_photo(), b"II*\0" + b"\xff" * 12), "photo.jpg", "image/jpeg")
    im = _picture(org.mgmt, _id(org.lead))
    assert _near(im.getpixel((10, PICTURE_SIZE // 2)), RED)  # not turned: the red half stays on the left


def test_a_cameras_jpeg_with_a_preview_inside_is_taken(org):
    photo, preview = Image.new("RGB", (64, 48), RED), Image.new("RGB", (32, 24), BLUE)
    out = io.BytesIO()
    photo.save(out, format="MPO", save_all=True, append_images=[preview])
    _set(org.lead, out.getvalue(), "photo.jpg", "image/jpeg")
    assert _near(_picture(org.mgmt, _id(org.lead)).getpixel((5, 5)), RED)


def test_transparency_is_shown_on_white(org):
    _set(org.lead, image_bytes(mode="RGBA", color=(0, 0, 0, 0)))
    assert _near(_picture(org.mgmt, _id(org.lead)).getpixel((5, 5)), WHITE)


def test_a_gif_gives_its_first_frame(org):
    frames = [Image.new("RGB", (32, 32), color) for color in (RED, BLUE)]
    out = io.BytesIO()
    frames[0].save(out, format="GIF", save_all=True, append_images=frames[1:])
    _set(org.lead, out.getvalue(), "me.gif", "image/gif")
    assert _near(_picture(org.mgmt, _id(org.lead)).getpixel((5, 5)), RED)


@pytest.mark.parametrize(
    ("name", "data", "mime"),
    [
        ("notes.txt", b"not a picture", "text/plain"),
        ("doc.pdf", b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "application/pdf"),
        ("logo.svg", b'<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml"),
        ("old.bmp", image_bytes("BMP"), "image/bmp"),
        ("cut.png", image_bytes()[:60], "image/png"),
    ],
    ids=["text", "pdf", "svg", "bmp", "cut-short png"],
)
def test_anything_but_a_png_jpeg_webp_or_gif_image_is_refused(org, name, data, mime):
    r = org.lead.post(UPLOAD_PATH, **upload(data, name, mime))
    assert r.status_code == 422 and r.json()["detail"] == NOT_A_PICTURE
    assert org.lead.ok("get", "/v1/me")["pictures"] == {}


def test_a_webp_is_taken(org):
    _set(org.lead, image_bytes("WEBP"), "me.webp", "image/webp")
    assert _id(org.lead) in org.lead.ok("get", "/v1/me")["pictures"]


@pytest.mark.parametrize(
    ("size", "status"), [(MAX_PICTURE_MB * 1024 * 1024, 422), (MAX_PICTURE_MB * 1024 * 1024 + 1, 413)]
)
def test_a_file_over_the_size_limit_is_refused_and_one_at_it_is_read(org, size, status):
    r = org.lead.post(UPLOAD_PATH, **upload(b"\0" * size))
    assert r.status_code == status and r.json()["detail"] == (TOO_LARGE if status == 413 else NOT_A_PICTURE)


@pytest.mark.filterwarnings("ignore::PIL.Image.DecompressionBombWarning")
@pytest.mark.parametrize(
    ("fmt", "size", "taken"),
    [
        ("PNG", (4000, 4000), True),  # 16 megapixels: the most a PNG, WebP or GIF may have
        ("PNG", (4000, 4001), False),
        ("JPEG", (10000, 5000), True),  # 50 megapixels: the most a JPEG may have
        ("JPEG", (10000, 5001), False),
        ("PNG", (10000, 9000), False),  # past where Pillow warns of a decompression bomb
        ("PNG", (15000, 12000), False),  # past where Pillow refuses to open it at all
    ],
    ids=[
        "png at the limit",
        "png past it",
        "jpeg at the limit",
        "jpeg past it",
        "past pillow's warning",
        "past pillow's refusal",
    ],
)
def test_an_image_of_too_many_pixels_is_refused_before_it_is_decoded(org, fmt, size, taken):
    # one bit (one byte for a JPEG) a pixel, so the test holds 180 megapixels in about 23 MB
    mode, color = ("L", 120) if fmt == "JPEG" else ("1", 1)
    r = org.lead.post(UPLOAD_PATH, **upload(image_bytes(fmt, size, mode, color)))
    if taken:
        assert r.status_code == 200, r.text
    else:
        assert r.status_code == 422 and r.json()["detail"] == TOO_MANY_PIXELS


def test_an_upload_waits_its_turn_and_is_turned_away_when_others_take_too_long(org, monkeypatch):
    monkeypatch.setattr(router_pictures, "DECODE_WAIT_SECONDS", 0.05)
    # every turn taken, as by uploads still decoding; released below, which a with statement can't span
    held = [decoding.acquire(blocking=False) for _ in range(DECODING_AT_ONCE)]  # pylint: disable=consider-using-with
    try:
        assert all(held)
        r = org.lead.post(UPLOAD_PATH, **upload(image_bytes()))
    finally:
        for _ in held:
            decoding.release()
    assert r.status_code == 503 and r.json()["detail"] == BUSY
    assert org.lead.ok("get", "/v1/me")["pictures"] == {}
    _set(org.lead, image_bytes())  # once there is room, it goes through


def test_a_person_removes_their_picture_and_their_initials_show_again(org):
    lead = _id(org.lead)
    _set(org.lead, image_bytes())
    assert org.lead.ok("delete", UPLOAD_PATH)["pictures"] == {}
    assert org.mgmt.get(f"/v1/users/{lead}/picture").status_code == 404
    assert org.lead.ok("delete", UPLOAD_PATH)["pictures"] == {}  # removing none is no error


def test_pictures_stay_in_their_organization(app, db, org):
    lead = _id(org.lead)
    _set(org.lead, image_bytes())
    _, other_admin = new_org(app, db)
    assert other_admin.get(f"/v1/users/{lead}/picture").status_code == 404
    assert other_admin.ok("get", "/v1/me")["pictures"] == {}
    assert other_admin.delete(f"/v1/admin/users/{lead}/picture").status_code == 404


def test_a_service_account_neither_has_nor_reads_pictures(org):
    lead = _id(org.lead)
    _set(org.lead, image_bytes())
    headers = org.bearer(org.api_client(["reports:read"]))
    assert org.anon.get("/v1/me", headers=headers).json()["pictures"] == {}
    assert org.anon.get(f"/v1/users/{lead}/picture", headers=headers).status_code == 403
    assert org.anon.post(UPLOAD_PATH, headers=headers, **upload(image_bytes())).status_code == 403


def test_an_admin_removes_a_picture_that_should_not_be_shown(org):
    lead = _id(org.lead)
    _set(org.lead, image_bytes())
    assert org.admin.ok("delete", f"/v1/admin/users/{lead}/picture") == {"ok": True}
    assert org.lead.ok("get", "/v1/me")["pictures"] == {}
    assert _audit(org, "admin.user.picture_removed") == [("admin.user.picture_removed", lead, {})]


def test_setting_and_removing_a_picture_are_audited_and_removing_none_is_not(org):
    lead = _id(org.lead)
    version = _set(org.lead, image_bytes())["pictures"][lead]
    org.lead.ok("delete", UPLOAD_PATH)
    org.lead.ok("delete", UPLOAD_PATH)
    org.admin.ok("delete", f"/v1/admin/users/{lead}/picture")
    assert _audit(org, "user.picture") == [
        ("user.picture_removed", lead, {}),
        ("user.picture_set", lead, {"version": version}),
    ]
    assert _audit(org, "admin.user.picture") == []


def test_a_person_changes_their_picture_while_the_incident_is_archived(org):
    lead = _id(org.lead)
    org.admin.ok("post", "/v1/admin/organization/archive")
    assert lead in _set(org.lead, image_bytes())["pictures"]
    assert org.lead.ok("delete", UPLOAD_PATH)["pictures"] == {}
