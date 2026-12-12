"""Base classes for resources: list, read, write, archive, delete."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any, Generic, TypeVar
from urllib.parse import quote

from ..client import HttpClient, Id, Page, path_id
from ..filters import q

T = TypeVar("T")


def _get_query(include_archived: bool, include_cancelled: bool) -> str:
    parts: list[str] = []
    if include_archived:
        parts.append(f"q%5B%5D={quote('archived_at:*', safe='!~*()')}")
    if include_cancelled:
        parts.append(f"q%5B%5D={quote('cancelled_at:*', safe='!~*()')}")
    return "&".join(parts)


class ListOnly(Generic[T]):
    """A list endpoint: one page, every page, or a count.

    Options for list, iterate, all and count: filters, include_archived,
    include_cancelled, sort, per_page, page.
    """

    def __init__(self, http: HttpClient, path: str) -> None:
        self._http = http
        self.path = path

    def list(self, **opts: Any) -> Page:
        return self._http.page(self.path, **opts)

    def iterate(self, *, max: int | None = None, **opts: Any) -> Iterator[T]:
        return self._http.paginate(self.path, max=max, **opts)

    def all(self, *, max: int | None = None, **opts: Any) -> list[T]:
        return self._http.all(self.path, max=max, **opts)

    def count(self, **opts: Any) -> int:
        return self._http.count(self.path, **opts)

    def _by(self, field: str, id: Id, *, max: int | None = None, **opts: Any) -> list[T]:
        """Shortcut for a top-level list filtered by one id field (Cliniko's replacement for nested lists)."""
        filters = [*(opts.pop("filters", None) or []), q.eq(field, path_id(id))]
        return self.all(max=max, filters=filters, **opts)


class ReadOnly(ListOnly[T]):
    """List and read one."""

    def get(self, id: Id, include_archived: bool = False, include_cancelled: bool = False) -> T:
        return self._http.get(f"{self.path}/{path_id(id)}", _get_query(include_archived, include_cancelled))


class Writable(ReadOnly[T]):
    """Create and partial update (PATCH: only the fields you send change)."""

    def create(self, body: dict[str, Any]) -> T:
        return self._http.post(self.path, body)

    def update(self, id: Id, changes: dict[str, Any]) -> T:
        return self._http.patch(f"{self.path}/{path_id(id)}", changes)


class Archivable(Writable[T]):
    """Records that Cliniko archives rather than deletes."""

    def archive(self, id: Id) -> None:
        """Archive (Cliniko's "delete"). Returns nothing."""
        self._http.post(f"{self.path}/{path_id(id)}/archive")


class Unarchivable(Archivable[T]):
    def unarchive(self, id: Id) -> T:
        return self._http.post(f"{self.path}/{path_id(id)}/unarchive")


class Deletable(Writable[T]):
    """The few records Cliniko really deletes."""

    def destroy(self, id: Id) -> None:
        """Permanent delete."""
        self._http.delete(f"{self.path}/{path_id(id)}")
