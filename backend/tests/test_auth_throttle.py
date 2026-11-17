"""Sign-in throttling (SPEC 6.3): after 10 failed sign-ins in 15 minutes for an account or from an
address, sign-in answers 429 with Retry-After until the window passes, without checking the
password; client-secret failures on the token endpoint are throttled the same way."""

from __future__ import annotations

from typing import Any, Final

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bluemeld.config import get_settings
from bluemeld.core import router_auth
from bluemeld.core.throttle import STATE_ATTRIBUTE, FailureThrottle, Limits, ThrottledError

from small_org import PASSWORD, SmallOrg

WRONG: Final = "The email or password is wrong"
LIMIT: Final = 10
WINDOW_SECONDS: Final = 15 * 60
THROTTLED: Final = "Too many failed sign-ins; try again in 15 minutes"
LEAD: Final = "inv@other.test"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


class Clock:
    """A clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def _from(app: FastAPI, address: str = "203.0.113.5") -> TestClient:
    """A browser at `address`."""
    return TestClient(app, client=(address, 50000))


def _sign_in(c: TestClient, email: str = LEAD, password: str = "wrong password") -> Any:
    return c.post("/v1/auth/login", json={"email": email, "password": password})


def _fail(c: TestClient, times: int, email: str = LEAD) -> list[int]:
    return [_sign_in(c, email).status_code for _ in range(times)]


def _token(c: TestClient, client_id: str, secret: str) -> Any:
    return c.post(
        "/v1/oauth/token", data={"grant_type": "client_credentials", "client_id": client_id, "client_secret": secret}
    )


def _frozen_clock(app: FastAPI) -> Clock:
    """Give the app a throttle on a clock the test moves."""
    clock = Clock()
    setattr(app.state, STATE_ATTRIBUTE, FailureThrottle(clock))
    return clock


# ---- sign-in --------------------------------------------------------------------------------


def test_ten_failed_sign_ins_answer_401_and_the_eleventh_429(app, org):
    c = _from(app)

    statuses = _fail(c, LIMIT)
    r = _sign_in(c)

    assert statuses == [401] * LIMIT
    assert (r.status_code, r.json()["detail"]) == (429, THROTTLED)
    assert 0 < int(r.headers["retry-after"]) <= WINDOW_SECONDS


def test_a_throttled_sign_in_is_refused_before_the_password_is_checked(app, org, monkeypatch):
    c = _from(app)
    _fail(c, LIMIT)
    checked: list[str] = []

    def record_the_check(password: str, hashed: str | None) -> bool:
        checked.append(password)
        return False

    monkeypatch.setattr(router_auth, "verify_password", record_the_check)

    r = _sign_in(c, password=PASSWORD)

    assert r.status_code == 429 and "set-cookie" not in r.headers
    assert not checked


def test_an_account_is_throttled_whatever_address_tries_it(app, org):
    _fail(_from(app, "203.0.113.5"), LIMIT)

    r = _sign_in(_from(app, "198.51.100.9"), password=PASSWORD)

    assert r.status_code == 429


def test_an_address_is_throttled_whatever_account_it_tries(app, org):
    c = _from(app)
    for n in range(LIMIT):
        _sign_in(c, f"nobody{n}@other.test")

    r = _sign_in(c, LEAD, PASSWORD)

    assert r.status_code == 429


def test_an_email_with_no_account_is_throttled_like_one_with_an_account(app, org):
    c = _from(app)

    statuses = _fail(c, LIMIT + 1, email="nobody@other.test")

    assert statuses == [401] * LIMIT + [429]


def test_other_accounts_and_addresses_still_sign_in(app, org):
    _fail(_from(app, "203.0.113.5"), LIMIT)

    r = _sign_in(_from(app, "198.51.100.9"), "root@other.test", PASSWORD)

    assert r.status_code == 200


def test_sign_in_works_again_once_the_window_has_passed(app, org):
    clock = _frozen_clock(app)
    c = _from(app)
    _fail(c, LIMIT)
    retry_after = int(_sign_in(c).headers["retry-after"])

    clock.now += retry_after
    r = _sign_in(c, password=PASSWORD)

    assert retry_after == WINDOW_SECONDS
    assert r.status_code == 200


def test_a_second_short_of_the_window_is_still_throttled(app, org):
    clock = _frozen_clock(app)
    c = _from(app)
    _fail(c, LIMIT)

    clock.now += WINDOW_SECONDS - 1
    r = _sign_in(c, password=PASSWORD)

    assert (r.status_code, r.headers["retry-after"]) == (429, "1")


def test_a_successful_sign_in_forgets_the_accounts_failures(app, org):
    _fail(_from(app, "203.0.113.5"), LIMIT - 1)
    assert _sign_in(_from(app, "203.0.113.6"), password=PASSWORD).status_code == 200

    statuses = _fail(_from(app, "198.51.100.9"), LIMIT)

    assert statuses == [401] * LIMIT


def test_the_limits_are_settings(app, org, monkeypatch):
    monkeypatch.setattr(get_settings(), "sign_in_failure_limit", 3)
    monkeypatch.setattr(get_settings(), "sign_in_window_minutes", 1)
    c = _from(app)

    statuses = _fail(c, 4)
    r = _sign_in(c)

    assert statuses == [401, 401, 401, 429]
    assert r.json()["detail"] == "Too many failed sign-ins; try again in 1 minute"
    assert int(r.headers["retry-after"]) <= 60


# ---- client credentials -------------------------------------------------------------------


def test_ten_failed_client_secrets_then_the_token_endpoint_answers_429(app, org):
    client = org.api_client(["reports:read"])
    c = _from(app)

    statuses = [_token(c, client["client_id"], "wrong").status_code for _ in range(LIMIT)]
    r = _token(_from(app, "198.51.100.9"), client["client_id"], client["client_secret"])

    assert statuses == [401] * LIMIT
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
    assert r.json()["detail"] == "Too many failed attempts with these credentials; try again in 15 minutes"


def test_failed_client_secrets_do_not_throttle_people_signing_in_from_that_address(app, org):
    client = org.api_client(["reports:read"])
    c = _from(app)
    for _ in range(LIMIT):
        _token(c, client["client_id"], "wrong")

    r = _sign_in(c, password=PASSWORD)

    assert r.status_code == 200


# ---- the throttle itself ------------------------------------------------------------------


@pytest.mark.unit
def test_the_throttle_lets_the_limit_through_then_says_when_to_retry():
    clock = Clock()
    throttle = FailureThrottle(clock)
    limits = Limits(failures=3, window_seconds=60)
    for _ in range(3):  # at 1000, 1010 and 1020
        throttle.attempt(["a"], limits)
        clock.now += 10

    with pytest.raises(ThrottledError) as refused:
        throttle.attempt(["a"], limits)  # at 1030: the one at 1000 leaves the window at 1060

    assert refused.value.retry_after_seconds == 30


@pytest.mark.unit
def test_a_success_takes_its_count_back_and_forgets_what_it_is_told():
    throttle = FailureThrottle(Clock())
    limits = Limits(failures=1, window_seconds=60)
    first = throttle.attempt(["account", "address"], limits)

    throttle.succeeded(first, forget=["account"])

    throttle.attempt(["account"], limits)
    throttle.attempt(["address"], limits)


@pytest.mark.unit
def test_keys_are_counted_apart():
    throttle = FailureThrottle(Clock())
    limits = Limits(failures=1, window_seconds=60)
    throttle.attempt(["a"], limits)

    throttle.attempt(["b"], limits)

    with pytest.raises(ThrottledError):
        throttle.attempt(["a", "c"], limits)
