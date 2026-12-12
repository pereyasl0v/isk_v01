from datetime import date
import unittest
from unittest.mock import patch

from backend.wb_analytics import AnalyticsClient, forecast, summarize_finance
from backend.wildberries import WildberriesApiError


def report(report_id, for_pay, delivery, storage, processing, payable):
    return {'reportId': report_id, 'dateFrom': '2026-11-23', 'dateTo': '2026-11-23',
            'currency': 'RUB', 'retailAmountSum': for_pay, 'forPaySum': for_pay,
            'deliveryServiceSum': delivery, 'paidStorageSum': storage,
            'paidAcceptanceSum': processing, 'bankPaymentSum': payable}


class WbAnalyticsTests(unittest.TestCase):
    def test_api_finance_uses_both_report_types_and_counts_only_sales_and_returns(self):
        main = report(1, '2406.88', '369', '0.33', '130', '1907.55')
        buyout = report(2, '117.26', '49.30', '0', '0', '67.96')
        rows = [
            {'reportId': 1, 'rrdId': 1, 'docTypeName': 'Продажа', 'quantity': 7, 'nmId': 10},
            {'reportId': 1, 'rrdId': 2, 'docTypeName': 'Возврат', 'quantity': 1, 'nmId': 10},
            {'reportId': 1, 'rrdId': 3, 'docTypeName': '', 'quantity': 15, 'nmId': 10},
            {'reportId': 2, 'rrdId': 4, 'docTypeName': 'Продажа', 'quantity': 1, 'nmId': 20},
        ]
        client = AnalyticsClient('token')
        with patch.object(client, 'fetch', side_effect=[[main, buyout], rows + rows[:1], []]) as fetch:
            data = client.finance(date(2026, 11, 23), date(2026, 11, 29))
        self.assertTrue(all(call.kwargs['body']['period'] == 'daily' for call in fetch.call_args_list))
        self.assertEqual(data['days']['2026-11-23']['totals'], data['totals'])
        self.assertNotIn('2026-11-24', data['days'])
        self.assertEqual(fetch.call_args.kwargs['body']['rrdId'], 0)
        self.assertEqual(fetch.call_count, 2)  # No empty final page request.
        self.assertEqual(data['totals']['payable'], 1975.51)
        self.assertEqual(sum(r['quantity'] for r in data['items']), 7)
        self.assertTrue(all(r['detail'] for r in data['reports']))

    def test_daily_reports_keep_returns_and_expenses_on_their_own_date(self):
        first = report(9007199254740992, 100, 0, 0, 0, 100)
        second = dict(report(9007199254740993, -100, 8, 0, 0, -108),
                      dateFrom='2026-11-24', dateTo='2026-11-24')
        rows = [dict(reportId=r['reportId'], rrdId=i, docTypeName=doc, quantity=1, nmId=10)
                for i, (r, doc) in enumerate([(first, 'Продажа'), (second, 'Возврат')], 1)]
        client = AnalyticsClient('token')
        with patch.object(client, 'fetch', side_effect=[[first, second], rows, []]):
            data = client.finance(date(2026, 11, 23), date(2026, 11, 25))
        self.assertEqual(data['items'], [])
        self.assertEqual(data['totals']['payable'], -8)
        self.assertEqual(data['days']['2026-11-24']['items'][0]['quantity'], -1)
        self.assertEqual(data['days']['2026-11-24']['totals']['payable'], -108)
        self.assertNotIn('2026-11-25', data['days'])

    def test_activity_counts_cancelled_orders_in_chart_but_not_demand(self):
        day = '2026-11-23'
        product = {'date': day, 'nmId': 10, 'supplierArticle': 'Шпилькосъёмник',
                   'warehouseType': 'Склад WB'}
        client = AnalyticsClient('token')
        with patch.object(client, 'fetch', side_effect=[
            [{**product, 'srid': 'a', 'isCancel': False, 'lastChangeDate': day},
             {**product, 'srid': 'b', 'isCancel': True, 'lastChangeDate': day}],
            [{**product, 'saleID': 'S1', 'lastChangeDate': day}],
        ]):
            result = client.statistics_activity(date(2026, 11, 23), date(2026, 11, 24))
        self.assertEqual(result['by_item'], [
            {'nmId': '10', 'date': day, 'orders': 2, 'sales': 1, 'returns': 0},
        ])
        self.assertEqual(result['days'][0]['orders'], 2)
        self.assertEqual(result['days'][1]['orders'], 0)
        self.assertEqual(result['demand'], [{'nmId': '10', 'model': 'FBW', 'orders': 1}])
        self.assertEqual(result['demand_by_day'], [{'nmId': '10', 'model': 'FBW', 'date': day, 'orders': 1}])
        self.assertEqual(result['articles'], {'10': 'Шпилькосъёмник'})

    def test_stock_snapshot_preserves_reported_zero_and_missing_transit(self):
        client = AnalyticsClient('token')
        row = {'nmId': 10, 'chrtId': 12, 'warehouseId': 5, 'warehouseName': 'Склад WB РФ',
               'quantity': 0, 'inWayToClient': 0}
        with patch.object(client, 'fetch', side_effect=[{'data': {'items': [row]}}, {},
             {'data': {'items': [{'nmID': 10, 'name': 'Размерный товар'}]}}]) as fetch:
            data = client.stocks()
        self.assertEqual(fetch.call_args.kwargs['body']['nmIDs'], [10])
        self.assertEqual(data['products'], {'10': 'Размерный товар'})
        result = data['rows'][0]
        self.assertEqual(result['warehouse_id'], '5')
        self.assertEqual(result['quantity'], 0)
        self.assertEqual(result['to_client'], 0)
        self.assertIsNone(result['from_client'])

    def test_stock_snapshot_survives_a_rate_limit_on_names(self):
        client = AnalyticsClient('token')
        row = {'nmId': 10, 'chrtId': 12, 'quantity': 1}
        with patch.object(client, 'fetch', side_effect=[{'data': {'items': [row]}}, {},
                                                       WildberriesApiError('Лимит')]):
            result = client.stocks()
        self.assertEqual(result['rows'][0]['quantity'], 1)
        self.assertEqual(result['products'], {})

    def test_forecast_does_not_assign_seller_orders_to_wb_warehouses(self):
        rows = [{'nmId': '10', 'model': 'FBW', 'quantity': 5},
                {'nmId': '10', 'model': 'FBW', 'quantity': 9},
                {'nmId': '10', 'model': 'FBS', 'quantity': 30}]
        activity = {'start': '2026-11-23', 'end': '2026-11-29',
                    'demand': [{'nmId': '10', 'model': 'FBW', 'orders': 7}]}
        result = forecast({'at': '2026-11-30T00:00:00Z', 'rows': rows}, activity)
        self.assertEqual([r['days_left'] for r in result], [14, None])


class CreatedOrderSnapshotTests(unittest.TestCase):
    def test_repairs_yesterday_and_today_locally_without_changing_sales_or_demand(self):
        from backend.wb_analytics import all_created_orders
        from copy import deepcopy
        days=['2026-12-07','2026-12-08']
        orders=[{'id':f'{day}-{i}','date':day+'T12:00:00','sku':'10',
                 'cancelled':i>=net,'changed_at':day+'T15:00:00'}
                for day,total,net in zip(days,[21,18],[19,14]) for i in range(total)]
        old={'days':[{'date':day,'orders':net,'sales':2,'returns':1}
                     for day,net in zip(days,[19,14])],
             'by_item':[{'nmId':'10','date':day,'orders':net,'sales':2,'returns':1}
                        for day,net in zip(days,[19,14])],
             'history_orders':orders+[orders[0]],'demand':[{'orders':33}],
             'at':'2026-12-08T19:58:00Z'}
        original=deepcopy(old)
        result=all_created_orders(old)
        self.assertEqual([row['orders'] for row in result['days']],[21,18])
        self.assertEqual([row['orders'] for row in result['by_item']],[21,18])
        self.assertEqual([row['sales'] for row in result['days']],[2,2])
        self.assertEqual([row['returns'] for row in result['by_item']],[1,1])
        self.assertEqual(result['demand'],old['demand'])
        self.assertEqual(result['at'],old['at'])
        self.assertEqual(old,original)
        self.assertEqual(all_created_orders(result),result)

    def test_cancelled_only_product_is_in_chart_and_outside_dates_are_ignored(self):
        from backend.wb_analytics import all_created_orders
        old={'days':[{'date':'2026-12-08','orders':0,'sales':0,'returns':0}],
             'by_item':[], 'history_orders':[
                 {'id':'a','sku':'20','date':'2026-12-08T00:01:00','cancelled':True},
                 {'id':'b','sku':'20','date':'2026-12-07T23:59:00','cancelled':False}]}
        result=all_created_orders(old)
        self.assertEqual(result['days'][0]['orders'],1)
        self.assertEqual(result['by_item'],[{'nmId':'20','date':'2026-12-08','orders':1,'sales':0,'returns':0}])
        self.assertIsNone(all_created_orders(None))
        self.assertEqual(all_created_orders({'days':[]}),{'days':[]})

class SharedPlanningHistoryTests(unittest.TestCase):
    def test_yesterday_stock_still_produces_a_plan_for_history_including_today(self):
        activity={'start':'2026-12-01','end':'2026-12-12','demand':[{'nmId':'10','model':'FBW','orders':12}]}
        stocks={'at':'2026-12-11T15:00:00+00:00','rows':[{'nmId':'10','model':'FBW','quantity':24}]}
        result=forecast(stocks,activity)
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]['days_left'],24)

    def test_narrow_requests_keep_the_shared_cached_window_within_90_days(self):
        from backend.wb_analytics import retained_activity_period
        with patch('backend.wb_analytics.today',return_value=date(2026,12,12)):
            self.assertEqual(retained_activity_period({'start':'2026-11-01','end':'2026-12-12'},date(2026,12,1),date(2026,12,7)),
                             (date(2026,11,1),date(2026,12,12)))
            self.assertEqual(retained_activity_period({'start':'2026-01-01','end':'2026-12-12'},date(2026,12,1),date(2026,12,7))[0],date(2026,9,14))
