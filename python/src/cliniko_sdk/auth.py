"""API key and User-Agent helpers."""

from __future__ import annotations

import base64
import re

_SHARD = re.compile(r"[a-z]{2}[0-9]{1,2}", re.IGNORECASE | re.ASCII)
_UA = re.compile(r".+ \([^\s()@]+@[^\s()@]+\.[^\s()]+\)", re.ASCII)


def parse_api_key(api_key: str) -> dict[str, str]:
    """Return the shard and base URL for a key.

    Cliniko puts the data region ("shard") at the end of the API key:
    "MS0x...-au2" must call https://api.au2.cliniko.com/v1. Keys made before
    sharding have no suffix and belong to au1.
    """
    key = api_key.strip()
    if not key:
        raise ValueError("Cliniko API key is empty.")
    dash = key.rfind("-")
    suffix = key[dash + 1 :] if dash > 0 else ""
    shard = suffix.lower() if _SHARD.fullmatch(suffix) else "au1"
    return {"shard": shard, "base_url": f"https://api.{shard}.cliniko.com/v1"}


def basic_auth(api_key: str) -> str:
    """Basic auth: the key is the user name and the password is empty."""
    return "Basic " + base64.b64encode(f"{api_key.strip()}:".encode()).decode("ascii")


def build_user_agent(app_name: str, contact_email: str) -> str:
    """Cliniko asks for "App name (contact@email)" and may block requests without it."""
    ua = f"{app_name.strip()} ({contact_email.strip()})"
    if not _UA.fullmatch(ua):
        raise ValueError(f'User-Agent must look like "App name (you@example.com)". Got: {ua}')
    return ua


def is_valid_user_agent(ua: str) -> bool:
    return bool(_UA.fullmatch(ua.strip()))
