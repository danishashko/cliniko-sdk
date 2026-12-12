"""The HTTP client: auth, paging, pacing and retries."""

from __future__ import annotations

import json
import math
import os
import random
import re
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from types import TracebackType
from typing import Any
from urllib.parse import urlsplit

import httpx

from .auth import basic_auth, build_user_agent, is_valid_user_agent, parse_api_key
from .errors import ClinikoError, message_from
from .filters import build_query
from .jsonutil import parse_json

Id = str

_ID = re.compile(r"[0-9]+", re.ASCII)
_ABSOLUTE = re.compile(r"https?://", re.IGNORECASE)
_LINK_ID = re.compile(r"/([0-9]+)/?(?:[?#].*)?\Z", re.ASCII)


def path_id(id: Id | int) -> str:
    """Ids are 64-bit integers kept as strings.

    An int is accepted and returned as its digits. A float or bool is refused,
    because a float may have lost precision on the way in.

    Python ints never lose precision, so path_id(2**60) works here. The
    TypeScript edition refuses that number. That difference is intended.
    """
    if isinstance(id, (bool, float)):
        raise ValueError(f"Id {id!r} may have lost precision. Keep Cliniko ids as strings.")
    if isinstance(id, int):
        if id < 0:
            raise ValueError(f'Not a Cliniko id: "{id}"')
        return str(id)
    s = str(id).strip()
    if not _ID.fullmatch(s):
        raise ValueError(f'Not a Cliniko id: "{s}"')
    return s


@dataclass
class Page:
    """One page of a list endpoint."""

    items: list[Any]
    page: int
    total: int | None = None
    #: URL of the next page, when there is one.
    next: str | None = None
    has_more: bool = False


LinkLike = str | dict[str, Any] | None


def link_url(link: LinkLike) -> str | None:
    if not link:
        return None
    if isinstance(link, str):
        return link
    links = link.get("links")
    self_url = links.get("self") if isinstance(links, dict) else None
    return self_url if isinstance(self_url, str) else None


def id_from_link(link: LinkLike) -> Id | None:
    """Take the id from the end of a link.

    Cliniko returns relations as {"links": {"self": ".../patients/123"}}, not as ids.
    """
    url = link_url(link)
    if not url:
        return None
    m = _LINK_ID.search(url)
    return m.group(1) if m else None


def to_page(env: Any, page: int) -> Page:
    """Read a list envelope: one array named after the resource, plus total_entries and links."""
    if isinstance(env, list):
        return Page(items=env, page=page, has_more=False)
    if not isinstance(env, dict):
        return Page(items=[], page=page, has_more=False)
    key = next((k for k, v in env.items() if k != "links" and isinstance(v, list)), None)
    items = env[key] if key else []
    links = env.get("links")
    nxt = links.get("next") if isinstance(links, dict) else None
    nxt = nxt if isinstance(nxt, str) else None
    total = env.get("total_entries")
    return Page(
        items=items,
        page=page,
        total=total if isinstance(total, int) and not isinstance(total, bool) else None,
        next=nxt,
        has_more=bool(nxt),
    )


class _Pacer:
    """Spreads requests so a burst does not use the whole per-minute budget at once."""

    def __init__(self, per_minute: float) -> None:
        self._per_minute = per_minute
        self._per_second = per_minute / 60.0
        self._burst = max(1.0, min(10.0, per_minute))
        self._tokens = self._burst
        self._last = time.monotonic()
        self._lock = threading.Lock()

    def take(self) -> None:
        if self._per_minute <= 0:
            return
        while True:
            with self._lock:
                now = time.monotonic()
                self._tokens = min(self._burst, self._tokens + (now - self._last) * self._per_second)
                self._last = now
                if self._tokens >= 1:
                    self._tokens -= 1
                    return
                wait = (1 - self._tokens) / self._per_second
            time.sleep(wait)


def _origin(url: str) -> str:
    p = urlsplit(url)
    host = (p.hostname or "").lower()
    if ":" in host:
        host = f"[{host}]"
    scheme = p.scheme.lower()
    port = p.port
    default = {"http": 80, "https": 443}.get(scheme)
    return f"{scheme}://{host}" if port in (None, default) else f"{scheme}://{host}:{port}"


def _drop_none(body: Any) -> Any:
    """Leave out keys that are None, the way an unset field is left out of a JSON body."""
    if isinstance(body, dict):
        return {k: v for k, v in body.items() if v is not None}
    return body


class HttpClient:
    """Sync HTTP client for one Cliniko account.

    on_retry is called with a dict: attempt, delay (seconds), status (0 for a
    network error), method and path.
    """

    def __init__(
        self,
        *,
        api_key: str | None = None,
        user_agent: str | None = None,
        app_name: str | None = None,
        contact_email: str | None = None,
        base_url: str | None = None,
        requests_per_minute: float = 180,
        max_retries: int = 3,
        max_retry_wait: float = 65.0,
        timeout: float = 60.0,
        transport: httpx.BaseTransport | None = None,
        on_retry: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        env = os.environ
        key = api_key if api_key is not None else env.get("CLINIKO_API_KEY")
        if not key:
            raise ValueError(
                "Cliniko API key missing. Pass api_key=... or set CLINIKO_API_KEY "
                "(My info > Manage API keys in Cliniko)."
            )
        parsed = parse_api_key(key)
        self.shard: str = parsed["shard"]
        self.base_url: str = (base_url or parsed["base_url"]).rstrip("/")
        self._origin = _origin(self.base_url)
        self._auth = basic_auth(key)
        ua = user_agent
        if ua is None:
            ua = (
                build_user_agent(app_name, contact_email)
                if app_name and contact_email
                else env.get("CLINIKO_USER_AGENT")
            )
        if not ua:
            raise ValueError(
                "Cliniko requires a User-Agent with your app name and a real contact email, or it may block requests. "
                'Pass user_agent="My app (me@example.com)" or app_name and contact_email, or set CLINIKO_USER_AGENT.'
            )
        if not is_valid_user_agent(ua):
            raise ValueError(f'User-Agent must look like "App name (you@example.com)". Got: {ua}')
        self.user_agent: str = ua
        self.timeout = timeout
        self.transport = transport
        self._client = httpx.Client(transport=transport, timeout=timeout, follow_redirects=False)
        self._pacer = _Pacer(requests_per_minute)
        self._max_retries = max_retries
        self._max_retry_wait = max_retry_wait
        self._on_retry = on_retry
        self._count_lock = threading.Lock()
        self._request_count = 0
        #: Tests replace this so retries do not wait.
        self._sleep: Callable[[float], None] = time.sleep

    @property
    def request_count(self) -> int:
        """Requests sent so far (each retry counts)."""
        return self._request_count

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "HttpClient":
        return self

    def __exit__(
        self, exc_type: type[BaseException] | None, exc: BaseException | None, tb: TracebackType | None
    ) -> None:
        self.close()

    def url(self, path_or_url: str, query: str = "") -> str:
        """Make an absolute URL from a path.

        An absolute URL (a link Cliniko sent) is checked to be on this account's host.
        """
        if _ABSOLUTE.match(path_or_url):
            origin = _origin(path_or_url)
            if origin != self._origin:
                raise ValueError(f"Refusing to send the API key to another host: {origin}")
            u = path_or_url
        else:
            u = self.base_url + (path_or_url if path_or_url.startswith("/") else f"/{path_or_url}")
        if not query:
            return u
        return u + ("&" if "?" in u else "?") + query

    def _backoff(self, attempt: int) -> float:
        return min(1.0 * 2**attempt + random.randint(0, 249) / 1000.0, 15.0)

    def request(self, method: str, path_or_url: str, *, query: str | None = None, body: Any = None) -> Any:
        url = self.url(path_or_url, query or "")
        path = url.removeprefix(self._origin)
        headers = {"Authorization": self._auth, "Accept": "application/json", "User-Agent": self.user_agent}
        content: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            content = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        # A POST (create) may have gone through before a 5xx, so it is never repeated.
        # 429 means Cliniko did not run the request, so it is always retried.
        idempotent = method in ("GET", "PATCH", "DELETE")

        attempt = 0
        while True:
            self._pacer.take()
            with self._count_lock:
                self._request_count += 1
            try:
                res = self._client.request(method, url, headers=headers, content=content)
            except httpx.TransportError:
                if idempotent and attempt < self._max_retries:
                    delay = self._backoff(attempt)
                    self._notify(attempt + 1, delay, 0, method, path)
                    self._sleep(delay)
                    attempt += 1
                    continue
                raise

            text = res.text
            if res.is_success:
                if not text:
                    return None
                try:
                    return parse_json(text)
                except ValueError:
                    return text

            parsed: Any = text
            try:
                parsed = parse_json(text) if text else None
            except ValueError:
                pass
            reset_at = _reset_at(res.headers.get("x-ratelimit-reset"))

            retryable = res.status_code == 429 or (res.status_code in (502, 503, 504) and idempotent)
            if retryable and attempt < self._max_retries:
                delay = self._backoff(attempt)
                if res.status_code == 429 and reset_at is not None:
                    delay = max(0.0, reset_at - time.time()) + 0.25
                if delay <= self._max_retry_wait:
                    self._notify(attempt + 1, delay, res.status_code, method, path)
                    self._sleep(delay)
                    attempt += 1
                    continue
            raise ClinikoError(
                status=res.status_code,
                method=method,
                path=path,
                body=parsed,
                message=message_from(res.status_code, parsed),
                reset_at=reset_at,
            )

    def _notify(self, attempt: int, delay: float, status: int, method: str, path: str) -> None:
        if self._on_retry:
            self._on_retry({"attempt": attempt, "delay": delay, "status": status, "method": method, "path": path})

    def get(self, path_or_url: str, query: str | None = None) -> Any:
        return self.request("GET", path_or_url, query=query)

    def post(self, path: str, body: Any = None) -> Any:
        """POST. Keys with a None value are left out, like an unset field."""
        return self.request("POST", path, body=_drop_none(body))

    def patch(self, path: str, body: Any) -> Any:
        """PATCH. A None value is sent as JSON null, so a field can be cleared. Leave a key out to keep it."""
        return self.request("PATCH", path, body=body)

    def delete(self, path: str) -> Any:
        return self.request("DELETE", path)

    def page(self, path: str, *, extra: dict[str, Any] | None = None, **opts: Any) -> Page:
        """One page of a list endpoint. opts: filters, include_archived, include_cancelled, sort, per_page, page."""
        env = self.get(path, build_query(extra=extra, **opts))
        return to_page(env, opts.get("page") or 1)

    def paginate(
        self, path: str, *, max: int | None = None, extra: dict[str, Any] | None = None, **opts: Any
    ) -> Iterator[Any]:
        """Every item, following links.next (only on this account's host). Stops after max items."""
        if opts.get("per_page") is None:
            opts["per_page"] = 100
        env = self.get(path, build_query(extra=extra, **opts))
        yielded = 0
        page = opts.get("page") or 1
        while True:
            p = to_page(env, page)
            for item in p.items:
                yield item
                yielded += 1
                if max is not None and yielded >= max:
                    return
            if not p.next or not p.items:
                return
            env = self.get(p.next)
            page += 1

    def all(self, path: str, *, max: int | None = None, extra: dict[str, Any] | None = None, **opts: Any) -> list[Any]:
        return list(self.paginate(path, max=max, extra=extra, **opts))

    def count(self, path: str, **opts: Any) -> int:
        """How many match, in one small call (per_page=1, total_entries)."""
        opts["per_page"] = 1
        opts["page"] = 1
        p = self.page(path, **opts)
        return p.total if p.total is not None else len(p.items)

    def follow(self, link: LinkLike) -> Any:
        """Follow a link object ({"links": {"self": ...}}) or URL that Cliniko returned."""
        url = link_url(link)
        if not url:
            raise ValueError("No link to follow.")
        return self.get(url)


def _reset_at(header: str | None) -> float | None:
    if not header:
        return None
    try:
        v = float(header)
    except ValueError:
        return None
    return v if math.isfinite(v) and v > 0 else None

