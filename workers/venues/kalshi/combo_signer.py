"""The one Kalshi signer: combo creation for a parlay ticket the owner tapped. Nothing else.

CLAUDE.md §1's one exception (owner, 2026-12-03). Kalshi has no combos-only
permission: creating a combo needs `write::trade`, the same scope as orders. So
this key is limited here, in layers (docs/superpowers/specs/2026-12-03-kalshi-
combo-link-design.md §6):

*   The key: scope `write::trade` only (no read, no transfer), Ed25519, on
    Railway only, as KALSHI_COMBO_KEY_ID / KALSHI_COMBO_PRIVATE_KEY. This is the
    only file that reads them (tests/test_kalshi_key_guard.py fails otherwise).
*   One request: `POST /trade-api/v2/multivariate_event_collections/<T>`. The
    path is built here, and `_check` refuses anything else BEFORE signing. No
    generic request function exists; `create_combo` is the only way in.
*   The record: `create_combo` calls `record(method, path)` before it signs;
    the job writes and commits a kalshi_signed_calls row there (db/104). If the
    record fails, nothing is sent.
*   No order, quote, RFQ, position or balance call exists anywhere in this
    system. A combo created here is a market page, not a bet: the owner buys
    it, or not, by hand on Kalshi.

Never logs or prints the key, and the key id only as its last 4 characters.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Final, Literal, Mapping, Sequence

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey

__all__ = ["ComboLeg", "ComboAnswer", "ComboRefused", "ComboAuthError", "ComboError", "ComboSigner"]

log = logging.getLogger("valemont.kalshi.combo_signer")

HOST: Final = "https://external-api.kalshi.com"
PREFIX: Final = "/trade-api/v2/multivariate_event_collections/"
_COLLECTION: Final = re.compile(r"^[A-Z0-9_-]+$")
_PATH: Final = re.compile(r"^/trade-api/v2/multivariate_event_collections/[A-Z0-9_-]+$")
TIMEOUT_S: Final = 15.0
USER_AGENT: Final = "valemont-agents/0.1 (combo links; owner places by hand)"

#: (method, url, headers, body) -> (HTTP status, parsed JSON or None).
SignedTransport = Callable[[str, str, Mapping[str, str], bytes], tuple[int, Any]]


@dataclass(frozen=True)
class ComboLeg:
    market_ticker: str
    event_ticker: str
    side: Literal["yes", "no"]


@dataclass(frozen=True)
class ComboAnswer:
    event_ticker: str
    market_ticker: str
    http_status: int = 200


class ComboError(RuntimeError):
    """Anything Kalshi or the network did that is not a named refusal."""


class ComboRefused(ComboError):
    """Kalshi refused the combination (a 4xx with its error code, or 429)."""

    def __init__(self, status: int, code: str) -> None:
        super().__init__(f"Kalshi refused ({status}): {code}")
        self.status = status
        self.code = code


class ComboAuthError(ComboError):
    """401/403: the key is missing on Kalshi's side, revoked or wrong."""

    def __init__(self, status: int) -> None:
        super().__init__(f"Kalshi answered {status}: key revoked or invalid")
        self.status = status


def _check(method: str, path: str) -> None:
    """The only request this module will sign. Raises before any signature."""
    if method != "POST" or not _PATH.fullmatch(path):
        raise ValueError("combo_signer signs only POST /trade-api/v2/multivariate_event_collections/<collection>")


_PEM = re.compile(r"-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----(.*?)-----END \1-----", re.S)
_KEY = "KALSHI_COMBO_PRIVATE_KEY"
#: Kalshi's two key types (docs.kalshi.com, API keys): Ed25519 (the default,
#: PKCS#8 "BEGIN PRIVATE KEY") and RSA (PKCS#1 "BEGIN RSA PRIVATE KEY"), which
#: signs with RSA-PSS, MGF1 SHA-256, salt = the digest length.
SigningKey = Ed25519PrivateKey | RSAPrivateKey


def _load_key(value: str) -> SigningKey:
    """PEM (real or literal \\n newlines, or line breaks a paste turned into spaces or
    nothing; quoted or not), or base64 of the PEM (wrapped or not). The PEM is
    rebuilt from its header, base64 body and footer. Errors name what was found,
    never the key."""
    text = value.strip().strip("'\"").replace("\\n", "\n")
    if "-----BEGIN" not in text:
        try:
            text = base64.b64decode(re.sub(r"\s+", "", text), validate=True).decode("ascii")
        except Exception:
            text = ""
    m = _PEM.search(text)
    if not m:
        raise ValueError(f"{_KEY} has no PEM private key (-----BEGIN ... PRIVATE KEY-----)") from None
    body = re.sub(r"\s+", "", m.group(2))
    lines = [f"-----BEGIN {m.group(1)}-----", *(body[i:i + 64] for i in range(0, len(body), 64)),
             f"-----END {m.group(1)}-----", ""]
    try:
        key = serialization.load_pem_private_key("\n".join(lines).encode("ascii"), password=None)
    except Exception:
        raise ValueError(f"{_KEY} could not be read as a PEM private key") from None
    if isinstance(key, (Ed25519PrivateKey, RSAPrivateKey)):
        return key
    kind = "EC" if "EllipticCurve" in type(key).__name__ else type(key).__name__.removesuffix("PrivateKey")
    raise ValueError(f"{_KEY} is an {kind} key; Kalshi keys are Ed25519 or RSA")


def _sign(key: SigningKey, message: bytes) -> bytes:
    if isinstance(key, RSAPrivateKey):
        return key.sign(message, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
                        hashes.SHA256())
    return key.sign(message)  # Ed25519 signs the message itself


def _urllib_transport(method: str, url: str, headers: Mapping[str, str], body: bytes) -> tuple[int, Any]:
    request = urllib.request.Request(url, data=body, method=method, headers=dict(headers))
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as exc:
        status, raw = exc.code, exc.read()
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, None


class ComboSigner:
    __slots__ = ("_key_id", "_key")

    def __init__(self, key_id: str, key: SigningKey) -> None:
        self._key_id = key_id
        self._key = key

    def __repr__(self) -> str:
        return f"ComboSigner(key …{self._key_id[-4:]})"

    __str__ = __repr__

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "ComboSigner | None":
        """The signer, or None when either variable is unset (the button then says "Kalshi key not set")."""
        import os
        env = os.environ if env is None else env
        key_id = (env.get("KALSHI_COMBO_KEY_ID") or "").strip()
        pem = (env.get("KALSHI_COMBO_PRIVATE_KEY") or "").strip()
        if not key_id or not pem:
            return None
        return cls(key_id, _load_key(pem))

    def create_combo(self, collection: str, legs: Sequence[ComboLeg], *, record: Callable[[str, str], None],
                     transport: SignedTransport | None = None,
                     now_ms: Callable[[], int] = lambda: int(time.time() * 1000)) -> ComboAnswer:
        """Find or create the combo market for exactly these legs in `collection`.

        `record(method, path)` runs before the request is signed; if it raises,
        nothing is sent. Raises ComboRefused, ComboAuthError or ComboError.
        """
        if not isinstance(collection, str) or not _COLLECTION.fullmatch(collection):
            raise ValueError(f"not a collection ticker: {collection!r}")
        if not legs or any(l.side not in ("yes", "no") or not l.market_ticker or not l.event_ticker for l in legs):
            raise ValueError("legs must be non-empty, each with a market, an event and side yes or no")
        path = PREFIX + collection
        _check("POST", path)
        body = json.dumps({"selected_markets": [
            {"market_ticker": l.market_ticker, "event_ticker": l.event_ticker, "side": l.side} for l in legs]},
            separators=(",", ":")).encode()
        record("POST", path)
        stamp = str(now_ms())
        signature = base64.b64encode(_sign(self._key, f"{stamp}POST{path}".encode())).decode()
        headers = {"KALSHI-ACCESS-KEY": self._key_id, "KALSHI-ACCESS-TIMESTAMP": stamp,
                   "KALSHI-ACCESS-SIGNATURE": signature, "Content-Type": "application/json",
                   "Accept": "application/json", "User-Agent": USER_AGENT}
        try:
            status, answer = (transport or _urllib_transport)("POST", HOST + path, headers, body)
        except Exception as exc:
            raise ComboError(f"Kalshi unreachable: {type(exc).__name__}") from exc
        log.info("kalshi combo %s: %s legs, key …%s, HTTP %s", collection, len(legs), self._key_id[-4:], status)
        if status in (401, 403):
            raise ComboAuthError(status)
        if status == 429:
            raise ComboRefused(429, "too_many_requests")
        if 400 <= status < 500:
            code = ((answer or {}).get("error") or {}).get("code") if isinstance(answer, dict) else None
            raise ComboRefused(status, str(code or "refused"))
        if status != 200 and status != 201:
            raise ComboError(f"Kalshi answered HTTP {status}")
        if not isinstance(answer, dict) or not answer.get("event_ticker") or not answer.get("market_ticker"):
            raise ComboError("Kalshi's answer carried no combo tickers")
        return ComboAnswer(str(answer["event_ticker"]), str(answer["market_ticker"]), status)
