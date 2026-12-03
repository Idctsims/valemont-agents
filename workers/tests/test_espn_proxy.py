"""The ESPN passthrough (owner, 2026-12-03; infra/espn-proxy): ESPN answers
403 to Railway's addresses, so the worker may reach it through a Cloudflare
Worker named by ESPN_BASE_URL, carrying ESPN_PROXY_SECRET."""

from __future__ import annotations

import unittest
from datetime import date
from unittest import mock

from sports import espn

SECRET = "k" * 40


class Endpoints(unittest.TestCase):
    def test_unset_is_espn_directly(self) -> None:
        self.assertEqual(espn.endpoints({}), (espn.BASE, espn.CORE, {}))
        self.assertEqual(espn.endpoints({"ESPN_BASE_URL": "  "}), (espn.BASE, espn.CORE, {}))

    def test_set_routes_both_hosts_through_it_with_the_secret(self) -> None:
        base, core, headers = espn.endpoints({"ESPN_BASE_URL": "https://p.example.workers.dev/",
                                              "ESPN_PROXY_SECRET": SECRET})
        self.assertEqual(base, "https://p.example.workers.dev/apis/site/v2/sports/")
        self.assertEqual(core, "https://p.example.workers.dev/core/v2/sports/")
        self.assertEqual(headers, {"x-valemont-proxy": SECRET})

    def test_half_configured_refuses_loudly(self) -> None:
        for env in ({"ESPN_BASE_URL": "https://p.example"},
                    {"ESPN_BASE_URL": "https://p.example", "ESPN_PROXY_SECRET": "short"},
                    {"ESPN_BASE_URL": "http://p.example", "ESPN_PROXY_SECRET": SECRET}):
            with self.assertRaises(espn.ProxyMisconfigured):
                espn.endpoints(env)

    def test_the_scoreboard_and_the_course_use_the_proxy(self) -> None:
        calls: list[str] = []

        def http(url, params):
            calls.append(url)
            return espn.Resp(200, {"events": []}, 10)

        env = {"ESPN_BASE_URL": "https://p.example", "ESPN_PROXY_SECRET": SECRET}
        with mock.patch.dict("os.environ", env):
            client = espn.Espn(http, sleep=lambda s: None, courses={})
            lg = espn.League("nba", "basketball/nba", {}, "per_day", "game")
            client.scoreboard(lg, [date(2026, 12, 3)])
            client.course(espn.League("pga", "golf/pga", {}, "range", "golf_round"), "401")
        self.assertEqual(calls, ["https://p.example/apis/site/v2/sports/basketball/nba/scoreboard",
                                 "https://p.example/core/v2/sports/golf/leagues/pga/events/401"])


if __name__ == "__main__":
    unittest.main()
