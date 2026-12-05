import secrets
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import Mock, patch

from backend.wb_analytics import AnalyticsClient, activity_fresh, refresh_activity


def snapshot(start, end):
    return {
        "start": str(start), "end": str(end), "at": "2026-12-05T18:00:00+00:00",
        "days": [{"date": str(start + timedelta(days=i)), "orders": 1, "sales": 0, "returns": 0}
                 for i in range((end-start).days+1)],
        "by_item": [{"nmId": "10", "date": str(start), "orders": 1, "sales": 0, "returns": 0}],
        "articles": {"10": "Товар"},
        "demand_by_day": [{"nmId": "10", "date": str(start), "model": "FBW", "orders": 1}],
        "demand": [{"nmId": "10", "model": "FBW", "orders": 1}],
    }


class WbLiveActivityTests(unittest.TestCase):
    def test_current_day_orders_and_cancellations_are_counted(self):
        client = AnalyticsClient(secrets.token_urlsafe())
        base = {"date": "2026-12-05T12:54:00", "lastChangeDate": "2026-12-05T13:00:00",
                "nmId": 10, "supplierArticle": "Заколка", "warehouseType": "Склад WB"}
        orders = [{**base, "srid": "a", "isCancel": False},
                  {**base, "srid": "b", "isCancel": False},
                  {**base, "srid": "b", "isCancel": True}]
        with patch.object(client, "fetch", side_effect=[orders, []]):
            result = client.activity(date(2026, 12, 4), date(2026, 12, 5))
        self.assertEqual(result["days"][-1]["orders"], 1)
        self.assertEqual(result["by_item"][0]["orders"], 1)
        self.assertEqual(result["demand_by_day"][0]["date"], "2026-12-05")

    def test_automatic_refresh_replaces_recent_days_and_preserves_history(self):
        start, end = date(2026, 11, 22), date(2026, 12, 5)
        previous = snapshot(start, end-timedelta(days=1))
        previous["demand_by_day"].append({"nmId": "10", "date": "2026-12-04", "model": "FBW", "orders": 4})
        recent = snapshot(date(2026, 12, 4), end)
        recent["days"][0]["orders"] = 0
        recent["days"][1]["orders"] = 3
        recent["by_item"] = [{"nmId": "10", "date": "2026-12-05", "orders": 3, "sales": 0, "returns": 0}]
        recent["demand_by_day"] = [{"nmId": "10", "date": "2026-12-05", "model": "FBW", "orders": 3}]
        api = Mock()
        api.activity.return_value = recent
        with patch("backend.wb_analytics.today", return_value=end):
            result = refresh_activity(api, previous, start, end, True)
        api.activity.assert_called_once_with(date(2026, 12, 4), end)
        self.assertEqual(len(result["days"]), 14)
        self.assertEqual(result["days"][0]["date"], "2026-11-22")
        self.assertEqual(result["days"][-2]["orders"], 0)
        self.assertEqual(result["days"][-1]["orders"], 3)
        self.assertEqual(result["demand"], [{"nmId": "10", "model": "FBW", "orders": 4}])

    def test_legacy_or_incomplete_cache_gets_full_period_once(self):
        start, end = date(2026, 11, 22), date(2026, 12, 5)
        for previous in (None, {}, snapshot(date(2026, 11, 30), end)):
            api = Mock()
            with patch("backend.wb_analytics.today", return_value=end):
                refresh_activity(api, previous, start, end, True)
            api.activity.assert_called_once_with(start, end)

    def test_freshness_uses_ten_minutes_and_requested_coverage(self):
        previous = snapshot(date(2026, 11, 22), date(2026, 12, 5))
        now = datetime(2026, 12, 5, 18, 9, 59, tzinfo=timezone.utc)
        self.assertTrue(activity_fresh(previous, date(2026, 11, 22), date(2026, 12, 5), now))
        self.assertFalse(activity_fresh(previous, date(2026, 11, 22), date(2026, 12, 5), now+timedelta(seconds=1)))
        self.assertFalse(activity_fresh(previous, date(2026, 11, 21), date(2026, 12, 5), now))
        self.assertFalse(activity_fresh(previous, date(2026, 11, 22), date(2026, 12, 6), now))
