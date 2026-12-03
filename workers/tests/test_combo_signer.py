"""venues/kalshi/combo_signer.py: the one signer, for combo creation only (CLAUDE.md §1's exception).

No network: every test injects a transport. The key is generated here.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import unittest

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, padding, rsa

from venues.kalshi import combo_signer as cs

PATH = "/trade-api/v2/multivariate_event_collections/KXMVETEST"
LEGS = [cs.ComboLeg("KXNBAGAME-26DEC03LALBOS-LAL", "KXNBAGAME-26DEC03LALBOS", "yes"),
        cs.ComboLeg("KXNBAPTS-26DEC03LALBOS-LJAMES-25", "KXNBAPTS-26DEC03LALBOS", "no")]
KEY_ID = "abcd1234-0000-4000-8000-feedfacecafe"


def _pem(key) -> str:
    return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption()).decode()


def _wrap(s: str, n: int) -> list[str]:
    return [s[i:i + n] for i in range(0, len(s), n)]


class FakeTransport:
    def __init__(self, status: int = 200, body: object | None = None, exc: Exception | None = None) -> None:
        self.calls: list[tuple[str, str, dict[str, str], bytes]] = []
        self.status = status
        self.body = {"event_ticker": "KXMVETEST-S1", "market_ticker": "KXMVETEST-S1-M1"} if body is None else body
        self.exc = exc

    def __call__(self, method: str, url: str, headers, body: bytes):
        self.calls.append((method, url, dict(headers), body))
        if self.exc:
            raise self.exc
        return self.status, self.body


class Signer(unittest.TestCase):
    def setUp(self) -> None:
        self.key = ed25519.Ed25519PrivateKey.generate()
        self.signer = cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": _pem(self.key)})
        self.recorded: list[tuple[str, str]] = []

    def create(self, transport: FakeTransport, collection: str = "KXMVETEST", record=None) -> cs.ComboAnswer:
        return self.signer.create_combo(collection, LEGS, record=record or (lambda m, p: self.recorded.append((m, p))),
                                        transport=transport, now_ms=lambda: 1764800000123)

    def test_signature_verifies_with_the_public_key(self) -> None:
        t = FakeTransport()
        self.create(t)
        method, url, headers, _ = t.calls[0]
        self.assertEqual((method, url), ("POST", "https://external-api.kalshi.com" + PATH))
        self.assertEqual(headers["KALSHI-ACCESS-KEY"], KEY_ID)
        self.assertEqual(headers["KALSHI-ACCESS-TIMESTAMP"], "1764800000123")
        sig = base64.b64decode(headers["KALSHI-ACCESS-SIGNATURE"])
        self.key.public_key().verify(sig, f"1764800000123POST{PATH}".encode())  # raises if wrong

    def test_body_is_selected_markets(self) -> None:
        t = FakeTransport()
        self.create(t)
        self.assertEqual(json.loads(t.calls[0][3]), {"selected_markets": [
            {"market_ticker": l.market_ticker, "event_ticker": l.event_ticker, "side": l.side} for l in LEGS]})
        self.assertEqual(t.calls[0][2]["Content-Type"], "application/json")

    def test_record_runs_before_signing_and_a_failing_record_sends_nothing(self) -> None:
        order: list[str] = []
        t = FakeTransport()
        real = t.__call__
        t_wrapped = lambda *a: (order.append("send"), real(*a))[1]  # noqa: E731
        self.signer.create_combo("KXMVETEST", LEGS, record=lambda m, p: order.append(f"record {m} {p}"),
                                 transport=t_wrapped)
        self.assertEqual(order, [f"record POST {PATH}", "send"])

        t2 = FakeTransport()

        def boom(m: str, p: str) -> None:
            raise RuntimeError("db down")

        with self.assertRaises(RuntimeError):
            self.create(t2, record=boom)
        self.assertEqual(t2.calls, [])

    def test_refuses_bad_collection_before_signing(self) -> None:
        for bad in ("kxmve", "../portfolio", "A/B", "", "KX MVE"):
            with self.subTest(bad=bad):
                t = FakeTransport()
                self.recorded.clear()
                with self.assertRaises(ValueError):
                    self.create(t, collection=bad)
                self.assertEqual((t.calls, self.recorded), ([], []))

    def test_refuses_bad_legs_before_signing(self) -> None:
        t = FakeTransport()
        with self.assertRaises(ValueError):
            self.signer.create_combo("KXMVETEST", [], record=lambda m, p: None, transport=t)
        with self.assertRaises(ValueError):
            self.signer.create_combo("KXMVETEST", [cs.ComboLeg("A", "B", "maybe")], record=lambda m, p: None,
                                     transport=t)
        self.assertEqual(t.calls, [])

    def test_private_request_refuses_any_other_method_or_path(self) -> None:
        for method, path in (("GET", PATH), ("DELETE", PATH), ("POST", "/trade-api/v2/portfolio/orders"),
                             ("POST", "/trade-api/v2/multivariate_event_collections"),
                             ("POST", "/trade-api/v2/multivariate_event_collections/KXMVE/../../portfolio/orders"),
                             ("POST", "/trade-api/v2/communications/rfqs")):
            with self.subTest(method=method, path=path), self.assertRaises(ValueError):
                cs._check(method, path)
        cs._check("POST", PATH)  # the one allowed

    def test_key_formats(self) -> None:
        pem = _pem(self.key)
        for label, value in (("real newlines", pem), ("literal \\n", pem.replace("\n", "\\n")),
                             ("base64 of the PEM", base64.b64encode(pem.encode()).decode())):
            with self.subTest(label=label):
                s = cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": value})
                t = FakeTransport()
                s.create_combo("KXMVETEST", LEGS, record=lambda m, p: None, transport=t, now_ms=lambda: 1)
                sig = base64.b64decode(t.calls[0][2]["KALSHI-ACCESS-SIGNATURE"])
                self.key.public_key().verify(sig, f"1POST{PATH}".encode())
        with self.assertRaisesRegex(ValueError, "KALSHI_COMBO_PRIVATE_KEY has no PEM private key"):
            cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": "not a key"})

    def test_a_paste_that_lost_its_line_breaks_still_loads(self) -> None:
        """Railway's single-line box (or a copy) can turn the PEM's newlines into spaces, CRLF, or wrap base64."""
        pem = _pem(self.key)
        body = pem.split("-----")[2]
        for label, value in (("spaces", pem.replace("\n", " ")), ("no breaks", pem.replace("\n", "")),
                             ("CRLF", pem.replace("\n", "\r\n")), ("quoted", f'"{pem}"'),
                             ("wrapped base64", "\n".join(_wrap(base64.b64encode(pem.encode()).decode(), 76)))):
            with self.subTest(label=label):
                s = cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": value})
                t = FakeTransport()
                s.create_combo("KXMVETEST", LEGS, record=lambda m, p: None, transport=t, now_ms=lambda: 1)
                self.key.public_key().verify(base64.b64decode(t.calls[0][2]["KALSHI-ACCESS-SIGNATURE"]), f"1POST{PATH}".encode())
        self.assertTrue(body.strip())

    def test_an_rsa_key_signs_with_rsa_pss_sha256(self) -> None:
        """Kalshi offers RSA keys too (PKCS#1 "BEGIN RSA PRIVATE KEY"): PSS, MGF1 SHA-256, salt = digest length."""
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pkcs1 = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                  serialization.NoEncryption()).decode()
        self.assertIn("BEGIN RSA PRIVATE KEY", pkcs1)
        for value in (pkcs1, _pem(key), pkcs1.replace("\n", " ")):
            s = cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": value})
            t = FakeTransport()
            s.create_combo("KXMVETEST", LEGS, record=lambda m, p: None, transport=t, now_ms=lambda: 7)
            key.public_key().verify(base64.b64decode(t.calls[0][2]["KALSHI-ACCESS-SIGNATURE"]), f"7POST{PATH}".encode(),
                                    padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
                                    hashes.SHA256())

    def test_another_key_type_is_named_never_echoed(self) -> None:
        from cryptography.hazmat.primitives.asymmetric import ec
        pem = _pem(ec.generate_private_key(ec.SECP256R1()))
        with self.assertRaisesRegex(ValueError, "KALSHI_COMBO_PRIVATE_KEY is an EC key; Kalshi keys are Ed25519 or RSA") as r:
            cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": pem})
        self.assertNotIn(pem.split("-----")[2].strip()[:20], str(r.exception))
        broken = _pem(self.key).replace("MC4CAQ", "MC4CAX")
        with self.assertRaisesRegex(ValueError, "KALSHI_COMBO_PRIVATE_KEY could not be read as a PEM private key") as r:
            cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID, "KALSHI_COMBO_PRIVATE_KEY": broken})
        self.assertNotIn("MC4CAX", str(r.exception))

    def test_from_env_none_when_unset(self) -> None:
        self.assertIsNone(cs.ComboSigner.from_env({}))
        self.assertIsNone(cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": KEY_ID}))
        self.assertIsNone(cs.ComboSigner.from_env({"KALSHI_COMBO_PRIVATE_KEY": _pem(self.key)}))
        self.assertIsNone(cs.ComboSigner.from_env({"KALSHI_COMBO_KEY_ID": " ", "KALSHI_COMBO_PRIVATE_KEY": " "}))

    def test_status_mapping(self) -> None:
        self.assertEqual(self.create(FakeTransport()), cs.ComboAnswer("KXMVETEST-S1", "KXMVETEST-S1-M1"))
        with self.assertRaises(cs.ComboRefused) as r:
            self.create(FakeTransport(400, {"error": {"code": "invalid_market_combination", "message": "x"}}))
        self.assertEqual((r.exception.status, r.exception.code), (400, "invalid_market_combination"))
        with self.assertRaises(cs.ComboRefused) as r:
            self.create(FakeTransport(429, None or {}))
        self.assertEqual((r.exception.status, r.exception.code), (429, "too_many_requests"))
        for status in (401, 403):
            with self.subTest(status=status), self.assertRaises(cs.ComboAuthError):
                self.create(FakeTransport(status, {}))
        with self.assertRaises(cs.ComboError):
            self.create(FakeTransport(500, {}))
        with self.assertRaises(cs.ComboError):
            self.create(FakeTransport(exc=TimeoutError("timed out")))
        with self.assertRaises(cs.ComboError):
            self.create(FakeTransport(200, {"event_ticker": "X"}))  # no market ticker

    def test_secret_never_in_repr_or_logs(self) -> None:
        pem = _pem(self.key)
        buf = io.StringIO()
        handler = logging.StreamHandler(buf)
        logging.getLogger("valemont").addHandler(handler)
        logging.getLogger("valemont").setLevel(logging.DEBUG)
        try:
            self.create(FakeTransport())
            with self.assertRaises(cs.ComboRefused):
                self.create(FakeTransport(400, {"error": {"code": "duplicated_legs"}}))
        finally:
            logging.getLogger("valemont").removeHandler(handler)
        body = pem.split("-----")[2].strip().splitlines()[0]
        for text in (repr(self.signer), str(self.signer), buf.getvalue()):
            self.assertNotIn(body, text)
            self.assertNotIn(KEY_ID, text)

    def test_only_create_combo_is_public(self) -> None:
        self.assertEqual(sorted(cs.__all__), sorted(
            ["ComboLeg", "ComboAnswer", "ComboRefused", "ComboAuthError", "ComboError", "ComboSigner"]))
        public = sorted(n for n in vars(cs.ComboSigner) if not n.startswith("_"))
        self.assertEqual(public, ["create_combo", "from_env"])


if __name__ == "__main__":
    unittest.main()
