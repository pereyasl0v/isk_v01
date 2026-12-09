import secrets
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import Mock, patch

from backend.wb_analytics import AnalyticsClient, SyncJobs, activity_fresh, refresh_activity


def snapshot(start, end):
    return {
        "order_feed_version": 1, "start": str(start), "end": str(end), "at": "2026-12-05T18:00:00+00:00",
        "days": [{"date": str(start + timedelta(days=i)), "orders": 1, "sales": 0, "returns": 0}
                 for i in range((end-start).days+1)],
        "by_item": [{"nmId": "10", "date": str(start), "orders": 1, "sales": 0, "returns": 0}],
        "articles": {"10": "Товар"},
        "history_orders": [], "history_sales": [],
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
            result = client.statistics_activity(date(2026, 12, 4), date(2026, 12, 5))
        self.assertEqual(result["days"][-1]["orders"], 2)
        self.assertEqual(result["by_item"][0]["orders"], 2)
        self.assertEqual(result["demand"][0]["orders"], 1)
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
            api.activity.return_value = snapshot(start, end)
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

    def test_details_include_cancellations_and_late_sales_for_older_orders(self):
        client = AnalyticsClient(secrets.token_urlsafe())
        order = {'srid':'old','gNumber':'9007199254740993','date':'2026-12-01T10:00:00',
                 'lastChangeDate':'2026-12-05T12:00:00','isCancel':True,'nmId':10,
                 'supplierArticle':'Заколка','warehouseName':'Склад','warehouseType':'Склад WB'}
        sale = {'srid':'old','saleID':'R1','date':'2026-12-05T11:00:00',
                'lastChangeDate':'2026-12-05T12:00:00','nmId':10}
        with patch.object(client,'fetch',side_effect=[[order],[sale,sale]]):
            result=client.statistics_activity(date(2026,12,4),date(2026,12,5))
        self.assertEqual(result['history_orders'][0]['id'],'old')
        self.assertEqual(result['history_orders'][0]['number'],'9007199254740993')
        self.assertTrue(result['history_orders'][0]['cancelled'])
        self.assertEqual(result['history_orders'][0]['model'],'FBW')
        self.assertEqual(result['history_sales'][0]['status'],'returned')
        self.assertEqual(len(result['history_sales']),1)
        self.assertEqual(result['days'][1]['returns'],1)
        self.assertEqual(result['days'][0]['orders'],0)

    def test_recent_refresh_updates_old_order_status_without_losing_other_orders(self):
        start,end=date(2026,11,22),date(2026,12,5)
        previous=snapshot(start,end)
        first={'id':'one','date':'2026-11-25T10:00:00','changed_at':'2026-11-25T11:00:00','sku':'10','cancelled':False}
        second={**first,'id':'two'}
        outside={**first,'id':'outside','date':'2026-11-01T10:00:00'}
        previous['history_orders']=[first,second,outside]
        previous['history_sales']=[{'order_id':'one','sale_id':'S1','date':'2026-11-26T10:00:00','status':'sold'}]
        recent=snapshot(date(2026,12,4),end)
        recent['history_orders']=[{**second,'cancelled':True,'changed_at':'2026-12-05T12:00:00'}]
        recent['history_sales']=[{'order_id':'one','sale_id':'R1','date':'2026-12-05T10:00:00','status':'returned'}]
        api=Mock();api.activity.return_value=recent
        with patch('backend.wb_analytics.today',return_value=end):
            result=refresh_activity(api,previous,start,end,True)
        api.activity.assert_called_once_with(date(2026,12,4),end)
        orders={row['id']:row for row in result['history_orders']}
        self.assertEqual(set(orders),{'one','two'})
        self.assertTrue(orders['two']['cancelled'])
        self.assertEqual(result['history_sales'][0]['status'],'returned')

    def test_history_schema_is_backfilled_once_for_an_existing_snapshot(self):
        start,end=date(2026,11,22),date(2026,12,5)
        previous=snapshot(start,end);del previous['history_orders']
        api=Mock();api.activity.return_value=snapshot(start,end)
        with patch('backend.wb_analytics.today',return_value=end):
            current=refresh_activity(api,previous,start,end,True)
            api.activity.assert_called_once_with(start,end)
            api.reset_mock()
            refresh_activity(api,current,start,end,True)
            api.activity.assert_called_once_with(date(2026,12,4),end)


class WbAccountRefreshTests(unittest.TestCase):
    def test_account_updates_orders_and_stocks_under_one_job(self):
        api=Mock();start=end=date(2026,12,8)
        api.activity.return_value=snapshot(start,end)
        api.stocks.return_value={'rows':[{'nmId':'10'}],'products':{}}
        store=Mock();store.latest.side_effect=lambda client,kind: {'products':{'10':'Заколка'}} if kind=='wb_stocks' else None
        jobs=SyncJobs();self.assertTrue(jobs.begin('one'));self.assertFalse(jobs.begin('one'))
        with patch('backend.wb_analytics.AnalyticsClient',return_value=api):
            jobs.run(store,'one','token','account',start,end,True)
        self.assertEqual([call.args[1] for call in store.save.call_args_list],['wb_activity','wb_stocks'])
        self.assertEqual(store.save.call_args_list[-1].args[2]['products'],{'10':'Заколка'})
        self.assertEqual(jobs.get('one'),{'running':False,'error':None})

    def test_account_keeps_successful_section_when_other_section_fails(self):
        from backend.wildberries import WildberriesApiError
        for failed in ('activity','stocks'):
            with self.subTest(failed=failed):
                api=Mock();start=end=date(2026,12,8)
                api.activity.return_value=snapshot(start,end)
                api.stocks.return_value={'rows':[],'products':{}}
                getattr(api,failed).side_effect=WildberriesApiError('WB temporarily unavailable')
                store=Mock();store.latest.return_value=None
                jobs=SyncJobs();jobs.begin('one')
                with patch('backend.wb_analytics.AnalyticsClient',return_value=api):
                    jobs.run(store,'one','token','account',start,end,True)
                store.save.assert_called_once()
                self.assertEqual(store.save.call_args.args[1],'wb_stocks' if failed=='activity' else 'wb_activity')
                self.assertIn('WB temporarily unavailable',jobs.get('one')['error'])
                self.assertFalse(jobs.get('one')['running'])
