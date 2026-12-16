import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import patch

from store import Store


class VideoDailyTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cfg = SimpleNamespace(accounts_file=tmp.name+"/accounts.json", tasks_file=tmp.name+"/tasks.json")
        self.db = Store(self.cfg)
        self.db.accounts = [{"id": "a"}, {"id": "b"}]

    def rows(self, aid="a"):
        return self.db.public_account(self.db.get_account(aid))["video_days"]

    def test_parallel_first_limit_and_restart(self):
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(self.db.record_video, ["a"]*12))
        self.db.record_video("a", limited=True)
        self.db.record_video("a")
        self.db.record_video("a", limited=True)
        self.db = Store(self.cfg)
        row = self.rows()[0]
        self.assertEqual((row["success"],row["atLimit"]), (13,12))
        self.assertRegex(row["firstLimit"], r"^\d\d:\d\d:\d\d$")
        self.assertEqual(self.rows("b")[0]["success"],0)

    def test_midnight_and_history(self):
        for day in range(1,10):
            stamp = time.strptime(f"2026-12-{day:02d}", "%Y-%m-%d")
            with patch("store.time.localtime", return_value=stamp):
                self.db.record_video("a")
        self.assertEqual(len(self.db.get_account("a")["video_history"]),7)
        with patch("store.time.strftime", return_value="2026-12-10"):
            self.assertEqual(self.rows()[0]["success"],0)
            self.assertEqual(self.rows()[1]["success"],1)
