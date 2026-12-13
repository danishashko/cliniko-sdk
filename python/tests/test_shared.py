import pytest
from helpers import path

import cliniko_sdk
from cliniko_sdk import ClinikoError, format_error, reason_code, redact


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


def test_error_text_names_the_request_for_api_errors_and_passes_other_messages_through() -> None:
    """error text names the request for API errors and passes other messages through"""
    api = ClinikoError(status=404, method="GET", path="/v1/patients/1", message="404: Not found.")
    assert format_error(api) == "Cliniko API error on GET /v1/patients/1: 404: Not found."
    assert format_error(ValueError("Cliniko API key missing.")) == "Cliniko API key missing."


def test_the_package_root_exports_the_helpers_the_mcp_server_and_cli_use() -> None:
    """the package root exports the helpers the MCP server and CLI use"""
    need = [
        "Cliniko", "ClinikoError", "format_error", "parse_iso", "redact", "slim_patient",
        "slim_appointment", "reason_code", "is_id", "q", "since_to_date", "today_in",
    ]  # fmt: skip
    assert [n for n in need if n not in cliniko_sdk.__all__ or not hasattr(cliniko_sdk, n)] == []
