"""The view-only Kalshi account reader (CLAUDE.md §1, second exception). No network."""

from __future__ import annotations

import ast
import base64
import logging
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from venues.kalshi import account_reader as ar

KEY_ID = "11112222-3333-4444-5555-66667777abcd"
ED = Ed25519PrivateKey.generate()
RSA = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def pem(key) -> str:
    return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption()).decode()


class Wire:
    """A scripted Kalshi: a list of (status, body), and every request it saw."""

    def __init__(self, *answers) -> None:
        self.answers = list(answers)
        self.seen: list[tuple[str, dict]] = []

    def __call__(self, url, headers):
        self.seen.append((url, dict(headers)))
        return self.answers.pop(0)


def reader(*answers, key=ED):
    wire = Wire(*answers)
    r = ar.AccountReader.from_env({"KALSHI_READ_KEY_ID": KEY_ID, "KALSHI_READ_PRIVATE_KEY": pem(key)},
                                  transport=wire, now_ms=lambda: 1767000000000, sleep=lambda s: None)
    return r, wire


def keys(*scopes, key_id=KEY_ID, **extra):
    return 200, {"api_keys": [{"api_key_id": "other", "name": "SECRET-NAME", "scopes": ["read", "write"]},
                              {"api_key_id": key_id, "name": "valemont-read", "scopes": list(scopes), **extra}]}


class TheOnlyRequests(unittest.TestCase):
    def test_allowed(self) -> None:
        self.assertEqual(ar.PATHS, frozenset("/trade-api/v2" + p for p in (
            "/api_keys", "/portfolio/positions", "/portfolio/fills", "/portfolio/settlements",
            "/historical/positions", "/historical/fills")))
        for p in ar.PATHS:
            ar._check("GET", p)

    def test_refused(self) -> None:
        ok = "/trade-api/v2/portfolio/fills"
        for method, path in [("POST", ok), ("DELETE", ok), ("PUT", ok), ("get", ok), ("GET", ok + "/x"),
                             ("GET", ok + "?a=1"), ("GET", "/trade-api/v2/portfolio/orders"),
                             ("GET", "/trade-api/v2/portfolio/balance"), ("GET", "/portfolio/fills"),
                             ("GET", ok + "\n")]:
            with self.subTest(method=method, path=path), self.assertRaises(ValueError):
                ar._check(method, path)

    def test_refused_before_signing(self) -> None:
        r, wire = reader()
        with self.assertRaises(ValueError):
            r._get("/portfolio/balance", {})
        self.assertEqual(wire.seen, [])

    def test_the_module_can_only_get(self) -> None:
        """No verb but GET in any string, no request body, no other HTTP call."""
        tree = ast.parse(Path(ar.__file__).read_text(encoding="utf-8"))
        strings = {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
        self.assertFalse(strings & {"POST", "PUT", "DELETE", "PATCH"})
        calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)
                 and isinstance(n.func, ast.Attribute) and n.func.attr == "Request"]
        self.assertEqual(len(calls), 1)
        self.assertNotIn("data", {k.arg for k in calls[0].keywords})
        self.assertEqual(len(calls[0].args), 1)
        self.assertIn(("method", "GET"), {(k.arg, getattr(k.value, "value", None)) for k in calls[0].keywords})


class Signing(unittest.TestCase):
    def test_both_key_types_sign_the_path_without_its_query(self) -> None:
        for key in (ED, RSA):
            with self.subTest(type(key).__name__):
                r, wire = reader((200, {"fills": [], "cursor": ""}), key=key)
                self.assertEqual(list(r.fills(min_ts=123)), [])
                url, h = wire.seen[0]
                self.assertEqual(parse_qs(urlsplit(url).query)["min_ts"], ["123"])
                self.assertTrue(url.startswith("https://external-api.kalshi.com/trade-api/v2/portfolio/fills?"))
                msg = b"1767000000000GET/trade-api/v2/portfolio/fills"
                sig = base64.b64decode(h["KALSHI-ACCESS-SIGNATURE"])
                if key is ED:
                    ED.public_key().verify(sig, msg)
                else:
                    RSA.public_key().verify(sig, msg, padding.PSS(padding.MGF1(hashes.SHA256()), 32), hashes.SHA256())

    def test_no_key_no_reader(self) -> None:
        self.assertIsNone(ar.AccountReader.from_env({}))
        self.assertIsNone(ar.AccountReader.from_env({"KALSHI_READ_KEY_ID": KEY_ID}))

    def test_a_bad_key_names_the_variable_not_the_value(self) -> None:
        with self.assertRaises(ValueError) as e:
            ar.AccountReader.from_env({"KALSHI_READ_KEY_ID": KEY_ID, "KALSHI_READ_PRIVATE_KEY": "hunter2"})
        self.assertIn("KALSHI_READ_PRIVATE_KEY", str(e.exception))
        self.assertNotIn("hunter2", str(e.exception))

    def test_pasted_forms_load(self) -> None:
        p = pem(ED)
        for form in (p.replace("\n", "\\n"), p.replace("\n", " "), f'"{p}"', base64.b64encode(p.encode()).decode()):
            self.assertIsNotNone(ar.AccountReader.from_env({"KALSHI_READ_KEY_ID": KEY_ID,
                                                            "KALSHI_READ_PRIVATE_KEY": form}))

    def test_repr_shows_the_last_four(self) -> None:
        r, _ = reader()
        self.assertEqual((repr(r), str(r)), ("AccountReader(key …abcd)",) * 2)


class Scopes(unittest.TestCase):
    def test_read_only_passes(self) -> None:
        reader(keys("read"))[0].check_scopes()

    def test_anything_else_refuses(self) -> None:
        bad = {"full": keys("read", "write"), "trade": keys("read", "write::trade"), "none": keys(),
               "child": keys("read::portfolio_balance"), "twice": keys("read", "read::portfolio_balance"),
               "not listed": keys("read", key_id="someone"), "no scopes": (200, {"api_keys": [{"api_key_id": KEY_ID}]}),
               "no list": (200, {}), "403": (403, {"error": {"code": "x"}}), "not a list": (200, {"api_keys": "read"})}
        for name, answer in bad.items():
            with self.subTest(name), self.assertRaises(ar.AccountScopeError):
                reader(answer)[0].check_scopes()

    def test_a_revoked_key_and_an_outage_are_not_scope_errors(self) -> None:
        with self.assertRaises(ar.AccountAuthError):
            reader((401, None))[0].check_scopes()
        with self.assertRaises(ar.AccountError) as e:
            reader((500, None), (500, None), (500, None), (500, None))[0].check_scopes()
        self.assertNotIsInstance(e.exception, (ar.AccountScopeError, ar.AccountAuthError))

    def test_other_keys_are_never_logged(self) -> None:
        muted = logging.root.manager.disable
        logging.disable(logging.NOTSET)  # the suite mutes logging
        self.addCleanup(logging.disable, muted)
        with self.assertLogs("valemont.kalshi.account", logging.DEBUG) as got:
            reader(keys("read"))[0].check_scopes()
            with self.assertRaises(ar.AccountScopeError) as e:
                reader(keys("write"))[0].check_scopes()
        text = "\n".join(got.output) + str(e.exception)
        self.assertNotIn("SECRET-NAME", text)
        self.assertNotIn(KEY_ID, text)


class Reading(unittest.TestCase):
    def test_pages(self) -> None:
        r, wire = reader((200, {"settlements": [{"ticker": "A"}], "cursor": "n"}),
                         (200, {"settlements": [{"ticker": "B"}], "cursor": ""}))
        self.assertEqual([s["ticker"] for s in r.settlements(min_ts=None)], ["A", "B"])
        self.assertNotIn("min_ts", wire.seen[0][0])
        self.assertIn("cursor=n", wire.seen[1][0])

    def test_each_reader_asks_its_own_path(self) -> None:
        r, wire = reader((200, {"market_positions": [{"ticker": "A"}], "event_positions": []}),
                         (200, {"market_positions": []}), (200, {"fills": []}), (200, {"market_positions": []}))
        self.assertEqual(list(r.positions()), [{"ticker": "A"}])
        list(r.positions(settled=True)), list(r.archived_fills()), list(r.archived_positions())
        self.assertEqual([urlsplit(u).path.removeprefix("/trade-api/v2") for u, _ in wire.seen],
                         ["/portfolio/positions", "/portfolio/positions", "/historical/fills", "/historical/positions"])
        self.assertIn("settlement_status=settled", wire.seen[1][0])

    def test_a_changed_shape_is_loud(self) -> None:
        for body in ({}, {"fills": {}}, {"fills": ["x"]}, None):
            with self.subTest(body=body), self.assertRaises(ar.AccountError):
                list(reader((200, body))[0].fills(min_ts=None))

    def test_a_runaway_cursor_is_loud(self) -> None:
        r, wire = reader(*[(200, {"fills": [], "cursor": "same"})] * (ar.MAX_PAGES + 1))
        with self.assertRaisesRegex(ar.AccountError, "still paging"):
            list(r.fills(min_ts=None))
        self.assertEqual(len(wire.seen), ar.MAX_PAGES)

    def test_retries_then_gives_up(self) -> None:
        r, wire = reader((429, None), (503, None), (200, {"fills": []}))
        self.assertEqual(list(r.fills(min_ts=None)), [])
        r, wire = reader(*[(429, None)] * 4)
        with self.assertRaisesRegex(ar.AccountError, "429"):
            list(r.fills(min_ts=None))
        self.assertEqual(len(wire.seen), 4)

    def test_auth_is_never_retried(self) -> None:
        for status in (401, 403):
            r, wire = reader((status, None))
            with self.assertRaises(ar.AccountAuthError):
                list(r.fills(min_ts=None))
            self.assertEqual(len(wire.seen), 1)


if __name__ == "__main__":
    unittest.main()
