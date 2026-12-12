import pytest


@pytest.fixture
def anyio_backend() -> str:
    """The MCP tests run under asyncio only."""
    return "asyncio"
