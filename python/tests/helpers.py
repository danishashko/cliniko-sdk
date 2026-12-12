"""Test helpers: a queue-based mock transport that records every request."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote, urlsplit

import httpx

from cliniko_sdk import Cliniko

KEY = "MS0xMjM0NTY3ODkwLWFiY2RlZg-uk2"
UA = "Kit tests (dev@example.com)"
BASE = "https://api.uk2.cliniko.com/v1"


@dataclass
class Call:
    url: str
    method: str
    headers: httpx.Headers
    body: Any = None
    raw: bytes = field(default=b"", repr=False)


Reply = dict[str, Any] | Callable[[Call], dict[str, Any]]


def mock(replies: list[Reply]) -> tuple[httpx.MockTransport, list[Call]]:
    """A transport that answers from a queue and records every request.

    A reply is a dict {status, body, headers} or a callable that takes the
    Call and returns one. A request with no reply left raises. transport.queue
    holds the replies not used yet.
    """
    calls: list[Call] = []
    queue = list(replies)

    def handler(request: httpx.Request) -> httpx.Response:
        call = Call(url=str(request.url), method=request.method, headers=request.headers, raw=request.content)
        if request.content and "json" in request.headers.get("content-type", ""):
            call.body = json.loads(request.content)
        calls.append(call)
        if not queue:
            raise AssertionError(f"Unexpected request {call.method} {call.url}")
        nxt = queue.pop(0)
        r = nxt(call) if callable(nxt) else nxt
        status = r.get("status", 200)
        body = r.get("body")
        if status == 204 or body is None:
            content = b""
        elif isinstance(body, str):
            content = body.encode()
        else:
            content = json.dumps(body).encode()
        return httpx.Response(status, content=content, headers=r.get("headers"))

    transport = httpx.MockTransport(handler)
    transport.queue = queue  # type: ignore[attr-defined]
    return transport, calls


def cliniko(replies: list[Reply], **opts: Any) -> tuple[Cliniko, list[Call], Callable[[], int]]:
    """A client wired to the mock transport, with pacing off and retry waits skipped.

    Returns (client, calls, left). left() is how many replies were not used.
    """
    transport, calls = mock(replies)
    settings: dict[str, Any] = {"api_key": KEY, "user_agent": UA, "transport": transport, "requests_per_minute": 0}
    settings.update(opts)
    c = Cliniko(**settings)
    c.http._sleep = lambda seconds: None
    return c, calls, lambda: len(transport.queue)  # type: ignore[attr-defined]


def list_env(key: str, items: list[Any], next: str | None = None, total: int | None = None) -> dict[str, Any]:
    """A Cliniko list envelope."""
    links = {"self": "https://api.uk2.cliniko.com/v1/x"}
    if next:
        links["next"] = next
    return {key: items, "total_entries": len(items) if total is None else total, "links": links}


def path(url: str) -> str:
    return urlsplit(url).path


def query(url: str) -> str:
    """Query string with q[] decoded, for readable asserts."""
    return unquote(urlsplit(url).query)


def link(p: str) -> dict[str, Any]:
    return {"links": {"self": f"{BASE}{p}"}}
