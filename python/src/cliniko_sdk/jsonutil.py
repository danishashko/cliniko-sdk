"""JSON parsing that keeps Cliniko's 64-bit ids exact."""

from __future__ import annotations

import json
from typing import Any

SAFE_INTEGER = 2**53 - 1


def _int_or_str(literal: str) -> int | str:
    try:
        n = int(literal)
    except ValueError:
        return literal
    return n if abs(n) <= SAFE_INTEGER else literal


def parse_json(text: str) -> Any:
    """Parse JSON, turning any integer literal beyond +/-(2**53 - 1) into a string.

    Cliniko ids are 64-bit integers ("507944033264337974"). The API sends them
    as strings, but older payloads and some fields have used bare numbers. The
    TypeScript edition has to quote those to stop JavaScript rounding them, and
    this edition returns the same strings so both behave alike.
    """
    return json.loads(text, parse_int=_int_or_str)
