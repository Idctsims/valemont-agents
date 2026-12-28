"""The view-only reader of the owner's Kalshi account, for My Bets. Nothing else.

CLAUDE.md §1's second exception (owner, 2026-12-28; docs/superpowers/specs/
2026-12-28-my-bets-kalshi-design.md §4). Limited in layers:

*   The key: scope `read` only, on Railway only, as KALSHI_READ_KEY_ID /
    KALSHI_READ_PRIVATE_KEY. This is the only file that reads them
    (tests/test_kalshi_key_guard.py). Kalshi refuses every write from it.
*   `check_scopes` asks Kalshi what the key may do, and refuses unless the answer
    is exactly ["read"]: a key made without choosing scopes has full access. The
    job calls it before any account read.
*   GET only, for the exact PATHS below. `_check` refuses anything else BEFORE
    signing, and no request here can carry a body.

It shares no code with the link-creating key's module, on purpose. Never logs or
prints the key, the key id beyond its last 4, or any other key on the account.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Final, Iterator, Mapping

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey

__all__ = ["AccountAuthError", "AccountError", "AccountReader", "AccountScopeError"]

log = logging.getLogger("valemont.kalshi.account")

HOST: Final = "https://external-api.kalshi.com"
ROOT: Final = "/trade-api/v2"
PATHS: Final = frozenset(ROOT + p for p in (
    "/api_keys", "/portfolio/positions", "/portfolio/fills", "/portfolio/settlements",
    "/historical/positions", "/historical/fills"))
ONLY_SCOPES: Final = ["read"]
PAGE: Final = 200
#: 40,000 rows of one kind is a runaway cursor, not this account.
MAX_PAGES: Final = 200
TIMEOUT_S: Final = 20.0
#: Waits before each retry of a 429, a 5xx or no answer.
RETRY_S: Final = (2.0, 5.0, 15.0)
USER_AGENT: Final = "valemont-agents/0.1 (own account; read-only)"

_VAR: Final = "KALSHI_READ_PRIVATE_KEY"
_PEM: Final = re.compile(r"-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----(.*?)-----END \1-----", re.S)
Key = Ed25519PrivateKey | RSAPrivateKey
#: (url, headers) -> (HTTP status, parsed JSON or None); status 0 = no answer.
Transport = Callable[[str, Mapping[str, str]], tuple[int, Any]]


class AccountError(RuntimeError):
    """Kalshi or the network failed, or answered in a shape this cannot read."""


class AccountAuthError(AccountError):
    """401/403: the key is revoked, wrong or not allowed."""

    def __init__(self, status: int) -> None:
        super().__init__(f"Kalshi key refused ({status})")
        self.status = status


class AccountScopeError(AccountError):
    """The key can do more than read, or Kalshi does not say what it can do."""


def _check(method: str, path: str) -> None:
    """The only requests this module will sign. Raises before any signature."""
    if method != "GET" or path not in PATHS:
        raise ValueError("account_reader signs only a GET of its listed account paths")


def _load_key(value: str) -> Key:
    """A PEM (newlines real, written as \\n, or lost in a paste), or its base64.
    Errors name the variable, never its value."""
    text = value.strip().strip("'\"").replace("\\n", "\n")
    if "-----BEGIN" not in text:
        try:
            text = base64.b64decode(re.sub(r"\s+", "", text), validate=True).decode("ascii")
        except Exception:
            text = ""
    m = _PEM.search(text)
    if not m:
        raise ValueError(f"{_VAR} has no PEM private key (-----BEGIN ... PRIVATE KEY-----)") from None
    body = re.sub(r"\s+", "", m.group(2))
    lines = [f"-----BEGIN {m.group(1)}-----", *(body[i:i + 64] for i in range(0, len(body), 64)),
             f"-----END {m.group(1)}-----", ""]
    try:
        key = serialization.load_pem_private_key("\n".join(lines).encode("ascii"), password=None)
    except Exception:
        raise ValueError(f"{_VAR} could not be read as a PEM private key") from None
    if not isinstance(key, (Ed25519PrivateKey, RSAPrivateKey)):
        raise ValueError(f"{_VAR} is not an Ed25519 or RSA key")
    return key


def _sign(key: Key, message: bytes) -> bytes:
    if isinstance(key, RSAPrivateKey):
        return key.sign(message, padding.PSS(mgf=padding.MGF1(hashes.SHA256()),
                                             salt_length=padding.PSS.DIGEST_LENGTH), hashes.SHA256())
    return key.sign(message)


def _http(url: str, headers: Mapping[str, str]) -> tuple[int, Any]:
    request = urllib.request.Request(url, headers=dict(headers), method="GET")
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, None
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, None


class AccountReader:
    __slots__ = ("_key_id", "_key", "_transport", "_now_ms", "_sleep")

    def __init__(self, key_id: str, key: Key, *, transport: Transport = _http,
                 now_ms: Callable[[], int] = lambda: int(time.time() * 1000),
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._key_id, self._key = key_id, key
        self._transport, self._now_ms, self._sleep = transport, now_ms, sleep

    def __repr__(self) -> str:
        return f"AccountReader(key …{self._key_id[-4:]})"

    __str__ = __repr__

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None, **kw: Any) -> "AccountReader | None":
        """The reader, or None when either variable is unset (My Bets then says so)."""
        import os
        env = os.environ if env is None else env
        key_id = (env.get("KALSHI_READ_KEY_ID") or "").strip()
        pem = (env.get(_VAR) or "").strip()
        return cls(key_id, _load_key(pem), **kw) if key_id and pem else None

    def _get(self, path: str, params: Mapping[str, Any]) -> Any:
        full = ROOT + path
        _check("GET", full)
        query = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
        status = 0
        for wait in (*RETRY_S, None):
            stamp = str(self._now_ms())
            signature = base64.b64encode(_sign(self._key, f"{stamp}GET{full}".encode())).decode()
            status, body = self._transport(HOST + full + (f"?{query}" if query else ""), {
                "KALSHI-ACCESS-KEY": self._key_id, "KALSHI-ACCESS-TIMESTAMP": stamp,
                "KALSHI-ACCESS-SIGNATURE": signature, "Accept": "application/json", "User-Agent": USER_AGENT})
            log.debug("kalshi account %s: HTTP %s", path, status)
            if status == 200:
                return body
            if status in (401, 403):
                raise AccountAuthError(status)
            if not (status in (0, 429) or status >= 500) or wait is None:
                break
            self._sleep(wait)
        raise AccountError(f"Kalshi account {path}: " + (f"HTTP {status}" if status else "no answer"))

    def check_scopes(self) -> None:
        """Raise AccountScopeError unless Kalshi says this key can read and nothing more."""
        try:
            body = self._get("/api_keys", {})
        except AccountAuthError as exc:
            if exc.status == 401:
                raise
            raise AccountScopeError("Kalshi would not say what the key can do (403); nothing was read") from None
        listed = body.get("api_keys") if isinstance(body, dict) else None
        mine = [k for k in listed if isinstance(k, dict) and k.get("api_key_id") == self._key_id] \
            if isinstance(listed, list) else []
        scopes = mine[0].get("scopes") if len(mine) == 1 else None
        if not isinstance(scopes, list) or not scopes:
            raise AccountScopeError("Kalshi did not say what the key can do; nothing was read")
        if scopes != ONLY_SCOPES:
            raise AccountScopeError("the Kalshi key can do more than read, or not read; nothing was read. "
                                    "Delete it on kalshi.com and make one with only the read permission")
        log.info("kalshi account key …%s: read only, as required", self._key_id[-4:])

    def _pages(self, path: str, field: str, **params: Any) -> Iterator[dict[str, Any]]:
        cursor: str | None = None
        for _ in range(MAX_PAGES):
            body = self._get(path, {**params, "limit": PAGE, "cursor": cursor})
            rows = body.get(field) if isinstance(body, dict) else None
            if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
                raise AccountError(f"Kalshi account {path}: no list of {field}")
            yield from rows
            cursor = body.get("cursor") or None
            if cursor is None:
                return
        raise AccountError(f"Kalshi account {path}: still paging after {MAX_PAGES} pages")

    def fills(self, *, min_ts: int | None) -> Iterator[dict[str, Any]]:
        return self._pages("/portfolio/fills", "fills", min_ts=min_ts)

    def settlements(self, *, min_ts: int | None) -> Iterator[dict[str, Any]]:
        return self._pages("/portfolio/settlements", "settlements", min_ts=min_ts)

    def positions(self, *, settled: bool = False) -> Iterator[dict[str, Any]]:
        return self._pages("/portfolio/positions", "market_positions",
                           settlement_status="settled" if settled else None)

    def archived_fills(self) -> Iterator[dict[str, Any]]:
        return self._pages("/historical/fills", "fills")

    def archived_positions(self) -> Iterator[dict[str, Any]]:
        return self._pages("/historical/positions", "market_positions")
