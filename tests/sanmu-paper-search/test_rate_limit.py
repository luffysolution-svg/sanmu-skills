import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
from urllib.error import HTTPError, URLError

SCRIPTS = Path(__file__).resolve().parents[2] / "skills" / "sanmu-paper-search" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import _ai4scholar
import _epmc
import _exa
import _rate_limit
import _sciverse
from _providers import Client, SourceError
from _rate_limit import RateLimiter


class ProviderRetryTests(unittest.TestCase):
    def request(self, invoke, status, header):
        def fail(req, timeout):
            if status is None:
                raise URLError("offline")
            raise HTTPError(req.full_url, status, "fixture", {"rETRy-aFtEr": header}, io.BytesIO(b"{}"))

        env = {"AI4SCHOLAR_API_KEY": "fake-ai", "SCIVERSE_API_KEY": "fake-sci", "EXA_API_KEY": "fake-exa"}
        sleep = mock.Mock()
        limiter = mock.Mock()
        limiter.wait.return_value = 0
        client = Client(env, fail, sleep, rate_limiter=limiter)
        with self.assertRaises(SourceError) as error, mock.patch("random.uniform", return_value=0.125):
            invoke(client)
        self.assertEqual(error.exception.status, status)
        self.assertEqual([item["attempt"] for item in client.raw], list(range(1, len(client.raw) + 1)))
        return (len(client.raw), [c.args[0] for c in sleep.call_args_list],
                [c.args[-1] for c in limiter.cooldown.call_args_list])

    def test_rate_limit_reservations_and_server_delay_share_ten_seconds(self):
        limiter = mock.Mock()
        limiter.wait.return_value = 2.0
        sleep = mock.Mock()

        def unavailable(req, timeout):
            raise HTTPError(req.full_url, 503, "fixture", {"Retry-After": "4"}, io.BytesIO(b"{}"))

        client = Client({"EXA_API_KEY": "fixture-key"}, unavailable, sleep, rate_limiter=limiter)
        with self.assertRaises(SourceError):
            _exa.post(client, {})
        self.assertEqual([call.args[-1] for call in limiter.wait.call_args_list], [10.0, 4.0])
        sleep.assert_called_once_with(4.0)
        self.assertEqual(len(client.raw), 2)

    def test_server_directed_retries_persist_even_the_last_rate_limit(self):
        for invoke in (lambda c: _epmc.request_epmc(c, "https://example.org"), lambda c: _exa.post(c, {})):
            with self.subTest(invoke=invoke):
                self.assertEqual(self.request(invoke, 503, "2.5"), (3, [2.5, 2.5], []))
                self.assertEqual(self.request(invoke, 503, "nan"), (3, [1.125, 2.125], []))
                self.assertEqual(self.request(invoke, 429, "0"), (3, [], [0, 0, 0]))
                self.assertEqual(self.request(invoke, 429, "30"), (1, [], [30]))
                self.assertEqual(self.request(invoke, 502, "6"), (2, [6], []))

    def test_gateway_retries_use_backoff_floor_and_skip_final_cooldown(self):
        for invoke in (lambda c: _sciverse.request_sciverse(c, "GET", "/test"),
                       lambda c: _ai4scholar.request_ai4scholar(c, "GET", "/test")):
            with self.subTest(invoke=invoke):
                self.assertEqual(self.request(invoke, 503, "30"), (3, [1.2, 2.2], []))
                self.assertEqual(self.request(invoke, 429, "0"), (3, [], [1.125, 2.125]))
                self.assertEqual(self.request(invoke, 429, "30"), (1, [], [30]))
                self.assertEqual(self.request(invoke, None, "0"), (1, [], []))

    def test_no_replay_of_metered_actions_and_different_network_errors(self):
        for invoke in (lambda c: _ai4scholar.request_ai4scholar(c, "POST", "/api/proxy/nano/draw"),
                       lambda c: _ai4scholar.request_ai4scholar(c, "POST", "/events", sse=True)):
            self.assertEqual(self.request(invoke, 429, "0"), (1, [], []))
        self.assertEqual(self.request(lambda c: _exa.post(c, {}), None, "0"), (1, [], []))
        self.assertEqual(self.request(lambda c: _epmc.request_epmc(c, "https://example.org"), None, "0"),
                         (3, [1.5, 3.0], []))


class LockDirTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        patcher = mock.patch.object(_rate_limit.tempfile, "gettempdir", return_value=str(self.root))
        patcher.start()
        self.addCleanup(patcher.stop)

    def limiter(self, directory):
        return RateLimiter(directory, clock=lambda: 0.0, sleep=lambda _: None)

    def test_owned_directory_is_used(self):
        primary = self.root / "shared"
        primary.mkdir()
        uid = os.lstat(primary).st_uid
        with mock.patch.object(_rate_limit.os, "getuid", return_value=uid, create=True):
            limiter = self.limiter(primary)
            limiter.wait("s2", "key")
            self.assertEqual(limiter._lock_dir(), primary)
        self.assertEqual(len(list(primary.glob("*.lock"))), 1)

    def test_foreign_owned_directory_falls_back_without_crashing(self):
        primary = self.root / "shared"
        primary.mkdir()
        foreign = os.lstat(primary).st_uid + 4242
        with mock.patch.object(_rate_limit.os, "getuid", return_value=foreign, create=True):
            limiter = self.limiter(primary)
            limiter.wait("s2", "key")
            chosen = limiter._lock_dir()
        self.assertNotEqual(chosen, primary)
        self.assertFalse(list(primary.glob("*.lock")))
        self.assertTrue(list(chosen.glob("*.lock")))

    @unittest.skipUnless(hasattr(os, "getuid") and hasattr(os, "symlink"), "POSIX only")
    def test_symlinked_directory_is_rejected(self):
        real = self.root / "elsewhere"
        real.mkdir()
        link = self.root / "shared"
        os.symlink(real, link)
        limiter = self.limiter(link)
        limiter.wait("s2", "key")
        self.assertEqual(limiter._lock_dir(), self.root / f"sanmu-paper-search-uid{os.getuid()}")
        self.assertFalse(list(real.glob("*.lock")))
        self.assertEqual(os.stat(limiter._lock_dir()).st_mode & 0o777, 0o700)


class ParallelExecutionTests(unittest.TestCase):
    def test_parallel_collect_preserves_deterministic_source_order(self):
        import paper_search
        import threading
        import time

        client = Client({}, opener=lambda *a, **kw: None, sleep=lambda _: None, allow_parallel=True)
        started = []
        lock = threading.Lock()

        class FakeAdapter:
            def __init__(self, c):
                self.client = c

            def search(self, source, query, limit):
                with lock:
                    started.append(source)
                # Make earlier source slower so concurrent completion arrives out-of-order.
                if source == "openalex":
                    time.sleep(0.05)
                return [{"title": f"paper-{source}"}], {"status": "ok", "fetched": 1}

        papers, statuses = paper_search.collect(
            FakeAdapter(client),
            ["openalex", "semantic-scholar", "crossref"],
            "search",
            "mxene",
            5,
        )
        self.assertEqual([p["title"] for p in papers], ["paper-openalex", "paper-semantic-scholar", "paper-crossref"])
        self.assertEqual(list(statuses.keys()), ["openalex", "semantic-scholar", "crossref"])


if __name__ == "__main__":
    unittest.main()
