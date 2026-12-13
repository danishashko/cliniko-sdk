"""One error type for everything the Cliniko API can answer with."""

from __future__ import annotations

from typing import Any


class ClinikoError(Exception):
    """An error answer from Cliniko.

    body is the parsed JSON body, or raw text (Cliniko does not document its
    error body shape). reset_at is set for 429: when the limit resets, in
    seconds since the epoch, from X-RateLimit-Reset.
    """

    def __init__(
        self,
        *,
        status: int,
        method: str,
        path: str,
        message: str,
        body: Any = None,
        reset_at: float | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.method = method
        self.path = path
        self.body = body
        self.reset_at = reset_at

    @property
    def is_auth_error(self) -> bool:
        """401: wrong key, archived key, or the key's shard does not match the host."""
        return self.status == 401

    @property
    def is_forbidden(self) -> bool:
        """403: the key's user role cannot do this (for example /settings needs an administrator)."""
        return self.status == 403

    @property
    def is_not_found(self) -> bool:
        return self.status == 404

    @property
    def is_validation_error(self) -> bool:
        return self.status == 422

    @property
    def is_rate_limited(self) -> bool:
        return self.status == 429


_HINTS = {
    401: "Not authorised. Check the API key, and that its shard suffix (for example -au2) matches the host.",
    403: "This user's role is not allowed to do this.",
    404: "Not found. It may be archived: add include_archived, or check the id.",
    422: "Cliniko rejected the request body.",
    429: "Rate limit reached (200 requests per minute per Cliniko user).",
}


def message_from(status: int, body: Any) -> str:
    """Pull a readable message out of whatever Cliniko sent."""
    hint = _HINTS.get(status) or ("Cliniko server error." if status >= 500 else "Request failed.")
    if isinstance(body, dict):
        for k in ("message", "error", "errors", "error_description", "detail"):
            v = body.get(k)
            if isinstance(v, str) and v.strip():
                return f"{status}: {v.strip()}"
            if isinstance(v, list) and v:
                return f"{status}: " + "; ".join(str(x) for x in v)
            if isinstance(v, dict):
                parts = [f"{f} {', '.join(str(x) for x in m) if isinstance(m, list) else m}" for f, m in v.items()]
                if parts:
                    return f"{status}: " + "; ".join(parts)
    if isinstance(body, str) and body.strip() and not body.strip().startswith("<"):
        return f"{status}: {body.strip()[:300]}"
    return f"{status}: {hint}"


def format_error(err: BaseException) -> str:
    """The one-line text for an error, the same as the TypeScript edition."""
    if isinstance(err, ClinikoError):
        return f"Cliniko API error on {err.method} {err.path}: {err}"
    return str(err)
