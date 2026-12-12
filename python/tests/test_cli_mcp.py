"""CLI and MCP server tests, the same cases as test/cli-mcp.test.ts."""

from __future__ import annotations

import json
from typing import Any

import pytest
from helpers import cliniko, list_env, path
from mcp.shared.memory import create_connected_server_and_client_session

from cliniko_sdk import Cliniko, ClinikoError, reason_code, redact
from cliniko_sdk.cli import HELP, format_error, main, run
from cliniko_sdk.mcp_server import build_server

PATIENT = {
    "id": "3",
    "first_name": "Ana",
    "last_name": "Lee",
    "email": "ana@example.test",
    "date_of_birth": "1990-05-01",
    "patient_phone_numbers": [{"number": "0400 000 000", "phone_type": "Mobile"}],
    "address_1": "1 Main St",
    "medicare": "1234",
    "notes": "Knee pain since March",
    "occupation": "Teacher",
}

BOOK_ARGS = {
    "business_id": "1",
    "practitioner_id": "2",
    "appointment_type_id": "3",
    "patient_id": "4",
    "starts_at": "2099-01-02T10:00:00Z",
    "confirm": True,
}


async def call(c: Cliniko, env: dict[str, str], name: str, arguments: dict[str, Any]) -> Any:
    async with create_connected_server_and_client_session(build_server(env, c)._mcp_server) as session:
        return await session.call_tool(name, arguments)


async def tool_names(env: dict[str, str]) -> list[str]:
    c, _, _ = cliniko([])
    async with create_connected_server_and_client_session(build_server(env, c)._mcp_server) as session:
        return [t.name for t in (await session.list_tools()).tools]


def text_of(result: Any) -> str:
    return result.content[0].text


def cli(c: Cliniko, argv: list[str], capsys: pytest.CaptureFixture[str]) -> tuple[int, str, str]:
    code = main(argv, env={}, client=c)
    out, err = capsys.readouterr()
    return code, out, err


@pytest.mark.anyio
async def test_mcp_is_read_only_and_clinical_tools_are_off() -> None:
    """MCP is read-only, and clinical tools are off, unless the clinic turns them on"""
    base = await tool_names({})
    assert len(base) == 16
    assert not any(
        word in n for n in base for word in ("book", "cancel_appointment", "memo", "arrived", "treatment", "alert")
    )
    assert not any(word in n for n in base for word in ("delete", "archive"))
    writes = await tool_names({"CLINIKO_MCP_ALLOW_WRITES": "true"})
    assert sorted(n for n in writes if n not in base) == [
        "add_memo",
        "book_appointment",
        "cancel_appointment",
        "mark_arrived",
    ]
    clinical = await tool_names({"CLINIKO_MCP_INCLUDE_CLINICAL": "true"})
    assert sorted(n for n in clinical if n not in base) == ["list_medical_alerts", "list_treatment_notes"]
    assert len(clinical) == 18
    assert len(writes) == 20


@pytest.mark.anyio
async def test_mcp_hides_contact_details_and_clinical_notes() -> None:
    """MCP hides contact details and clinical notes by default"""
    c, _, _ = cliniko([{"body": PATIENT}, {"body": PATIENT}])
    plain = json.loads(text_of(await call(c, {}, "get_patient", {"patient_id": "3"})))
    assert sorted(plain) == ["first_name", "id", "last_name", "occupation"]
    full = json.loads(
        text_of(await call(c, {"CLINIKO_MCP_INCLUDE_CONTACT": "true"}, "get_patient", {"patient_id": "3"}))
    )
    assert full["email"] == "ana@example.test"
    assert "notes" not in full


@pytest.mark.anyio
async def test_mcp_will_not_book_a_time_cliniko_does_not_offer() -> None:
    """MCP will not book a time that Cliniko does not offer"""
    offered = {"body": list_env("available_times", [{"appointment_start": "2099-01-02T09:00:00Z"}])}
    c, calls, _ = cliniko([{"body": {"id": "1", "time_zone_identifier": "UTC"}}, offered, offered, offered])
    r = await call(c, {"CLINIKO_MCP_ALLOW_WRITES": "true"}, "book_appointment", BOOK_ARGS)
    assert r.isError is True
    assert "not open" in text_of(r)
    assert all(x.method == "GET" for x in calls)


@pytest.mark.anyio
async def test_mcp_books_an_offered_time_and_reports_any_clash() -> None:
    """MCP books an offered time and reports any clash"""
    c, calls, _ = cliniko(
        [
            {"body": {"id": "1", "time_zone_identifier": "UTC"}},
            {"body": list_env("available_times", [{"appointment_start": "2099-01-02T09:00:00Z"}])},
            {"body": {"id": "50", "starts_at": "2099-01-02T09:00:00Z", "patient_name": "Ana Lee"}},
            {"body": {"conflicts": {"exist": False}}},
        ]
    )
    args = {**BOOK_ARGS, "starts_at": "2099-01-02T09:00:00.000Z"}
    r = json.loads(text_of(await call(c, {"CLINIKO_MCP_ALLOW_WRITES": "true"}, "book_appointment", args)))
    assert r["booked"]["id"] == "50"
    assert r["conflicts"] is False
    post = next(x for x in calls if x.method == "POST")
    assert post.body == {
        "business_id": "1",
        "practitioner_id": "2",
        "appointment_type_id": "3",
        "patient_id": "4",
        "starts_at": "2099-01-02T09:00:00Z",
    }


@pytest.mark.anyio
async def test_mcp_write_tools_refuse_without_confirm() -> None:
    """MCP write tools refuse to run without confirm: true"""
    c, calls, _ = cliniko([])
    r = await call(
        c, {"CLINIKO_MCP_ALLOW_WRITES": "true"}, "cancel_appointment", {"appointment_id": "6", "reason": "sick"}
    )
    assert r.isError is True
    assert len(calls) == 0


def test_cli_writes_only_say_what_they_would_do_until_yes(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI writes only say what they would do until --yes"""
    c, calls, _ = cliniko([{"body": {"id": "6", "patient_name": "Ana Lee", "starts_at": "2099-01-02T09:00:00Z"}}])
    code, _, err = cli(c, ["cancel", "6", "--reason", "sick"], capsys)
    assert code == 2
    assert "would cancel appointment 6 (Ana Lee" in err
    assert "Nothing was changed" in err
    assert all(x.method == "GET" for x in calls)


def test_cli_cancel_with_yes_sends_the_reason(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI cancel with --yes sends the reason"""
    c, calls, _ = cliniko(
        [
            {"body": {"id": "6"}},
            {"status": 204},
            {"body": {"id": "6", "cancelled_at": "2026-12-12T08:00:00Z"}},
        ]
    )
    code, out, _ = cli(c, ["cancel", "6", "--reason", "away", "--yes", "--json"], capsys)
    assert code == 0
    assert calls[1].body == {"cancellation_reason": 40, "apply_to_repeats": False}
    assert json.loads(out)["cancelled_at"] == "2026-12-12T08:00:00Z"


def test_cli_book_checks_the_time_is_open_before_it_asks(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI book checks the time is open before it asks"""
    empty = {"body": list_env("available_times", [])}
    c, calls, _ = cliniko([{"body": {"id": "1", "time_zone_identifier": "UTC"}}, empty, empty, empty])
    argv = ["book", "--business", "1", "--practitioner", "2", "--type", "3", "--patient", "4"]
    code, _, err = cli(c, [*argv, "--at", "2099-01-02T09:00:00Z", "--yes"], capsys)
    assert code == 2
    assert "not one of the open times" in err
    assert all(x.method == "GET" for x in calls)


def test_cli_shows_the_region_and_hides_contact_details(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI shows the region and hides contact details unless asked"""
    c, _, _ = cliniko([{"body": {"id": "1", "first_name": "Ana", "email": "ana@example.test"}}, {"body": PATIENT}])
    me = json.loads(cli(c, ["me", "--json"], capsys)[1])
    assert me["shard"] == "uk2"
    assert "email" not in me["user"]
    p = json.loads(cli(c, ["patients", "get", "3", "--json", "--contact"], capsys)[1])
    assert p["email"] == "ana@example.test"
    assert "notes" not in p


def test_cli_rejects_bad_ids_and_help_needs_no_key(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI rejects ids that are not Cliniko ids, and help needs no key"""
    c, calls, _ = cliniko([])
    with pytest.raises(ValueError, match="digits only"):
        main(["patients", "get", "../user"], env={}, client=c)
    capsys.readouterr()
    assert len(calls) == 0
    code, out, _ = cli(c, ["--help"], capsys)
    assert code == 0
    assert "CLINIKO_USER_AGENT" in out


def test_reason_names_map_to_codes_and_redaction_reaches_nested_records() -> None:
    """reason names map to Cliniko's codes, and redaction reaches nested records"""
    assert reason_code("Sick") == 30
    assert reason_code("feeling better") == 10
    assert reason_code("60") == 60
    with pytest.raises(ValueError, match="Unknown cancellation reason"):
        reason_code("bored")
    nested = {"items": [{"id": "1", "email": "x@y.z", "telehealth_url": "https://t", "number": 12}]}
    assert redact(nested) == {"items": [{"id": "1", "number": 12}]}
    assert path("https://api.uk2.cliniko.com/v1/user") == "/v1/user"


# Python-only checks: the same behaviour through the console script and the tool schemas.


def test_help_without_arguments_prints_the_help_text(capsys: pytest.CaptureFixture[str]) -> None:
    """Running cliniko with no command prints the help and exits 0"""
    assert main([], env={}) == 0
    assert capsys.readouterr().out == HELP


def test_flags_may_follow_positionals(capsys: pytest.CaptureFixture[str]) -> None:
    """Flags may come after positional arguments, as in the TypeScript parser"""
    c, calls, _ = cliniko([{"body": {"id": "9"}}])
    code, out, _ = cli(c, ["memo", "3", "Called", "back", "--kind", "call", "--yes", "--json"], capsys)
    assert code == 0
    assert json.loads(out) == {"id": "9"}
    assert calls[0].body == {"category_code": 12, "type_code": 3, "patient_id": "3", "content": "Called back"}


def test_unknown_flag_raises_instead_of_exiting_2() -> None:
    """An unknown flag raises an error, so the exit code is 1 and never the gated-write code 2"""
    with pytest.raises(ValueError, match="--bogus"):
        main(["me", "--bogus"], env={}, client=cliniko([])[0])


def test_run_prints_errors_to_stderr_and_returns_1(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """run() turns an error into a message on stderr and exit code 1"""
    monkeypatch.delenv("CLINIKO_API_KEY", raising=False)
    assert run(["me"]) == 1
    out, err = capsys.readouterr()
    assert out == ""
    assert "API key missing" in err


def test_format_error_covers_api_and_config_errors() -> None:
    """format_error names the request for API errors and passes other messages through"""
    api = ClinikoError(status=404, method="GET", path="/v1/patients/1", message="404: Not found.")
    assert format_error(api) == "Cliniko API error on GET /v1/patients/1: 404: Not found."
    assert format_error(ValueError("Cliniko API key missing.")) == "Cliniko API key missing."


@pytest.mark.anyio
async def test_tool_schemas_match_the_typescript_server() -> None:
    """Tool annotations, required lists and the from argument match src/mcp.ts"""
    c, _, _ = cliniko([])
    env = {"CLINIKO_MCP_ALLOW_WRITES": "true", "CLINIKO_MCP_INCLUDE_CLINICAL": "true"}
    async with create_connected_server_and_client_session(build_server(env, c)._mcp_server) as session:
        tools = {t.name: t for t in (await session.list_tools()).tools}
    assert tools["list_appointments"].inputSchema["required"] == ["from", "to"]
    assert "from" in tools["available_times"].inputSchema["properties"]
    assert tools["available_times"].inputSchema["required"] == ["business_id", "practitioner_id", "appointment_type_id"]
    assert (
        tools["book_appointment"].inputSchema["required"][-1] == "confirm"
        or "confirm" in tools["book_appointment"].inputSchema["required"]
    )
    assert tools["whoami"].annotations.readOnlyHint is True
    assert tools["cancel_appointment"].annotations.destructiveHint is True
    assert tools["book_appointment"].annotations.readOnlyHint is False
    assert tools["whoami"].outputSchema is None


@pytest.mark.anyio
async def test_a_tool_error_comes_back_as_is_error() -> None:
    """An API error is returned to the agent as an error result with the request named"""
    c, _, _ = cliniko([{"status": 404, "body": {"message": "gone"}}])
    r = await call(c, {}, "get_patient", {"patient_id": "3"})
    assert r.isError is True
    assert "GET" in text_of(r)
    assert "gone" in text_of(r)


@pytest.mark.anyio
async def test_from_argument_reaches_the_tools() -> None:
    """The wire argument "from" reaches list_appointments, available_times and first_available"""
    times = {"body": list_env("available_times", [{"appointment_start": "2099-01-02T09:00:00Z"}])}
    c, calls, _ = cliniko([{"body": {"id": "1", "time_zone_identifier": "UTC"}}, times])
    ids = {"business_id": "1", "practitioner_id": "2", "appointment_type_id": "3"}
    args = {**ids, "from": "2099-01-01", "to": "2099-01-03"}
    r = await call(c, {}, "available_times", args)
    assert r.isError is not True, text_of(r)
    assert json.loads(text_of(r)) == ["2099-01-02T09:00:00Z"]
    assert "from=2099-01-01" in calls[-1].url

    c, calls, _ = cliniko([{"body": list_env("individual_appointments", [])}])
    r = await call(c, {}, "list_appointments", {"from": "2099-01-01", "to": "2099-01-03"})
    assert r.isError is not True, text_of(r)
    assert "2099-01-01" in calls[-1].url

    c, _, _ = cliniko([{"body": {"id": "1", "time_zone_identifier": "UTC"}}, {"body": list_env("practitioners", [])}])
    r = await call(c, {}, "first_available", {"business_id": "1", "appointment_type_id": "3", "from": "2099-01-01"})
    assert r.isError is not True, text_of(r)
