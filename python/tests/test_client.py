from datetime import datetime, timezone

import pytest
from helpers import BASE, KEY, UA, cliniko, list_env, path, query

from cliniko_sdk import Cliniko, ClinikoError, basic_auth, build_query, id_from_link, parse_api_key, path_id, q
from cliniko_sdk.jsonutil import parse_json


def test_key_suffix_picks_region():
    """the key's suffix picks the region, and old keys without one use au1"""
    assert parse_api_key("abc-uk2") == {"shard": "uk2", "base_url": "https://api.uk2.cliniko.com/v1"}
    assert parse_api_key("abc-CA1")["shard"] == "ca1"
    assert parse_api_key("abcdef")["shard"] == "au1"
    assert parse_api_key("abc-notashard")["shard"] == "au1"
    assert basic_auth("k1") == "Basic azE6"


def test_user_agent_required(monkeypatch):
    """a User-Agent with a contact email is required, as Cliniko asks"""
    monkeypatch.delenv("CLINIKO_USER_AGENT", raising=False)
    with pytest.raises(ValueError, match="User-Agent"):
        Cliniko(api_key=KEY)
    with pytest.raises(ValueError, match="App name"):
        Cliniko(api_key=KEY, user_agent="curl/8")
    ua = Cliniko(api_key=KEY, app_name="My app", contact_email="me@example.com").http.user_agent
    assert ua == "My app (me@example.com)"
    with pytest.raises(ValueError, match="(?i)key"):
        Cliniko(user_agent=UA, api_key="")


def test_requests_go_to_key_region():
    """requests go to the key's region with Basic auth, Accept and User-Agent"""
    c, calls, _ = cliniko([{"body": {"id": "1", "first_name": "Ana"}}])
    me = c.me()
    assert me["first_name"] == "Ana"
    assert calls[0].url == f"{BASE}/user"
    assert calls[0].headers["Authorization"] == basic_auth(KEY)
    assert calls[0].headers["User-Agent"] == UA
    assert calls[0].headers["Accept"] == "application/json"
    assert calls[0].headers.get("Content-Type") is None


def test_big_ids_survive_json():
    """64-bit ids survive JSON parsing as exact strings"""
    r = parse_json(
        '{"id": 1234567890123456789, "n": 42, "s": "9007199254740993 in text", "list": [9007199254740993, -1.5e3]}'
    )
    assert r["id"] == "1234567890123456789"
    assert r["n"] == 42
    assert r["s"] == "9007199254740993 in text"
    assert r["list"] == ["9007199254740993", -1500]


def test_ids_checked_before_path():
    """ids are checked before they go into a path

    Intended difference: Python ints are exact, so path_id(2**60) is accepted. Floats and bools are refused.
    """
    assert path_id("1234567890123456789") == "1234567890123456789"
    assert path_id(42) == "42"
    with pytest.raises(ValueError, match="Not a Cliniko id"):
        path_id("12/../../user")
    assert path_id(2**60) == "1152921504606846976"
    with pytest.raises(ValueError, match="precision"):
        path_id(float(2**60))
    with pytest.raises(ValueError, match="precision"):
        path_id(True)
    assert id_from_link({"links": {"self": f"{BASE}/patients/77"}}) == "77"
    assert id_from_link(f"{BASE}/practitioners/5/") == "5"
    assert id_from_link(None) is None


def test_filters_become_q_params():
    """filters become repeated q[] with Cliniko's operators, and per_page is capped at 100"""
    from urllib.parse import unquote

    qs = unquote(
        build_query(
            filters=[
                *q.between(
                    "starts_at", datetime(2026, 12, 1, tzinfo=timezone.utc), datetime(2026, 12, 2, tzinfo=timezone.utc)
                ),
                q.eq("practitioner_id", ["1", "2"]),
                q.like("last_name", "Sm%th"),
            ],
            sort="starts_at:desc",
            per_page=500,
            include_archived=True,
        )
    )
    assert qs == (
        "q[]=starts_at:>=2026-12-01T00:00:00Z&q[]=starts_at:<=2026-12-02T00:00:00Z&q[]=practitioner_id:=1,2"
        "&q[]=last_name:~~Sm%th&q[]=archived_at:*&sort=starts_at:desc&per_page=100"
    )
    with pytest.raises(ValueError, match="Bad filter field"):
        q.eq("name; drop", "x")


def test_lists_follow_next_link():
    """lists follow links.next, stop at max, and count reads total_entries"""
    c, calls, _ = cliniko(
        [
            {"body": list_env("patients", [{"id": "1"}, {"id": "2"}], f"{BASE}/patients?page=2&per_page=100", 3)},
            {"body": list_env("patients", [{"id": "3"}])},
            {"body": list_env("patients", [{"id": "1"}], None, 1234)},
            {"body": list_env("patients", [{"id": "1"}, {"id": "2"}], f"{BASE}/patients?page=2")},
        ]
    )
    everyone = c.patients.all()
    assert [p["id"] for p in everyone] == ["1", "2", "3"]
    assert query(calls[0].url) == "per_page=100"
    assert calls[1].url == f"{BASE}/patients?page=2&per_page=100"
    assert c.patients.count() == 1234
    assert query(calls[2].url).endswith("per_page=1")
    two = c.patients.all(max=2)
    assert len(two) == 2
    assert len(calls) == 4


def test_key_never_sent_to_other_host():
    """the key is never sent to a host other than the account's"""
    c, calls, _ = cliniko([{"body": list_env("patients", [{"id": "1"}], "https://evil.example/steal")}])
    with pytest.raises(ValueError, match="another host"):
        c.patients.all()
    assert len(calls) == 1


def test_429_waits_for_reset():
    """429 waits until X-RateLimit-Reset, then retries"""
    reset = str(int(datetime.now(timezone.utc).timestamp()))
    retries = []
    c, calls, _ = cliniko(
        [{"status": 429, "headers": {"X-RateLimit-Reset": reset}}, {"body": {"id": "1"}}],
        on_retry=retries.append,
    )
    c.me()
    assert len(calls) == 2
    assert [r["status"] for r in retries] == [429]
    assert retries[0]["delay"] == pytest.approx(0.25, abs=0.05)


def test_far_rate_limit_is_error():
    """a rate limit that resets too far away becomes a clear error"""
    reset = str(int(datetime.now(timezone.utc).timestamp()) + 3600)
    c, _, _ = cliniko([{"status": 429, "headers": {"X-RateLimit-Reset": reset}, "body": ""}], max_retry_wait=1.0)
    with pytest.raises(ClinikoError, match="200 requests per minute") as info:
        c.me()
    assert info.value.is_rate_limited
    assert info.value.reset_at == float(reset)


def test_create_never_repeated():
    """a create is never repeated after a 503, but a read is"""
    one, one_calls, _ = cliniko([{"status": 503, "body": ""}])
    with pytest.raises(ClinikoError) as info:
        one.patients.create({"first_name": "A", "last_name": "B"})
    assert info.value.status == 503
    assert len(one_calls) == 1
    two, two_calls, _ = cliniko([{"status": 503, "body": ""}, {"body": {"id": "9"}}])
    assert two.patients.get("9")["id"] == "9"
    assert len(two_calls) == 2


def test_validation_errors_keep_body():
    """validation errors keep Cliniko's body and give a readable message"""
    c, _, _ = cliniko(
        [{"status": 422, "body": {"errors": {"starts_at": ["is not available"]}, "message": "Validation failed"}}]
    )
    with pytest.raises(ClinikoError) as info:
        c.individual_appointments.create({"starts_at": "x"})
    e = info.value
    assert e.is_validation_error
    assert str(e).startswith("422: ")
    assert e.body["errors"] == {"starts_at": ["is not available"]}


def test_401_explains_region_suffix():
    """401 explains the region suffix"""
    c, calls, _ = cliniko([{"status": 401, "body": ""}])
    with pytest.raises(ClinikoError, match="shard suffix") as info:
        c.me()
    assert info.value.is_auth_error
    assert path(calls[0].url) == "/v1/user"
