from datetime import date
import unittest
from unittest.mock import patch
from backend.wb_analytics import AnalyticsClient, ORDER_FEED, refresh_activity, merge_activity_history
from backend.wildberries import WildberriesApiError


def order(identity='new',status='created',created='2026-12-08T12:00:00+03:00',updated=None,**extra):
    return dict(srid=identity,nmId=10,createdAt=created,updatedAt=updated or created,
                status=status,isMp=False,warehouseName='СК Великий Камень (Беларусь)',**extra)


class OrderFeedTests(unittest.TestCase):
    def setUp(self):
        clock=patch('backend.wb_analytics.today',return_value=date(2026,12,9))
        clock.start()
        self.addCleanup(clock.stop)

    def test_repairs_the_51_vs_58_scenario_and_counts_real_statuses(self):
        api=AnalyticsClient('token')
        days=['2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06','2026-12-07','2026-12-08']
        complete=[order(f'{day}-{i}',created=day+'T12:00:00+03:00')
                  for day,count in zip(days,[2,6,3,4,3,21,19]) for i in range(count)]
        missing={complete[i]['srid'] for i in [3,20,30,40,44,50,54]}
        legacy={'days':[{'date':day,'orders':0,'sales':0,'returns':0} for day in days],
                'by_item':[],'history_orders':[{'id':r['srid'],'date':r['createdAt'][:19],
                'sku':'10','cancelled':False,'model':'FBW','changed_at':r['updatedAt'][:19]}
                for r in complete if r['srid'] not in missing], 'history_sales':[], 'articles':{}}
        self.assertEqual(len(legacy['history_orders']),51)
        complete[0]['status']='cancel'
        complete[0]['cancelType']='receipt'
        with patch.object(api,'statistics_activity',return_value=legacy), \
             patch.object(api,'fetch',return_value={'data':{'snapshotTime':'2026-12-09T10:00:00Z','orders':complete}}) as fetch, \
             patch('backend.wb_analytics.today',return_value=date(2026,12,9)):
            result=api.activity(date(2026,12,2),date(2026,12,8))
        self.assertEqual(len(result['history_orders']),58)
        self.assertEqual([r['orders'] for r in result['days']],[2,6,3,4,3,21,19])
        self.assertEqual(sum(r['orders'] for r in result['demand']),57)
        self.assertEqual(result['history_orders'][0]['cancel_type'],'receipt')
        self.assertEqual(result['order_feed_version'],1)
        self.assertEqual(fetch.call_args.args[0],ORDER_FEED)
        request=fetch.call_args.kwargs['body']
        self.assertEqual(request['pagination'],{'limit':10000,'offset':0})
        self.assertTrue(request['selectedPeriod']['start'].endswith('+03:00'))

    def test_pagination_keeps_first_snapshot_and_uses_actual_offset(self):
        api=AnalyticsClient('token')
        first=[order(str(i)) for i in range(10000)]
        with patch.object(api,'fetch',side_effect=[
             {'data':{'snapshotTime':'2026-12-09T10:00:00Z','orders':first}},
             {'data':{'snapshotTime':'2026-12-09T10:00:00Z','orders':[order('last')]}}]) as fetch:
            result=api.order_feed(date(2026,12,2),date(2026,12,8))
        self.assertEqual(len(result),10001)
        self.assertNotIn('snapshotTime',fetch.call_args_list[0].kwargs['body']['pagination'])
        self.assertEqual(fetch.call_args_list[1].kwargs['body']['pagination'],
                         {'limit':10000,'offset':10000,'snapshotTime':'2026-12-09T10:00:00Z'})

    def test_rejects_changed_snapshot_or_unknown_status(self):
        api=AnalyticsClient('token')
        first=[order(str(i)) for i in range(10000)]
        for responses in [
            [{'data':{'snapshotTime':'one','orders':first}}, {'data':{'snapshotTime':'two','orders':[]}}],
            [{'data':{'snapshotTime':'one','orders':[order(status='unknown')]}}],
            [{'data':{'orders':'invalid'}}],
        ]:
            with patch.object(api,'fetch',side_effect=responses), self.assertRaises(WildberriesApiError):
                api.order_feed(date(2026,12,2),date(2026,12,8))

    def test_moscow_dates_and_old_order_status_do_not_create_new_order(self):
        api=AnalyticsClient('token')
        legacy={'days':[{'date':'2026-12-08','orders':0,'sales':0,'returns':0}],
                'history_orders':[], 'history_sales':[], 'by_item':[]}
        feed=[order('older','buyout',created='2026-12-01T22:30:00Z',updated='2026-12-08T09:00:00Z'),
              order('new','returnDefective',created='2026-12-07T22:30:00Z',updated='2026-12-08T09:00:00Z')]
        with patch.object(api,'statistics_activity',return_value=legacy),patch.object(api,'order_feed',return_value=feed):
            result=api.activity(date(2026,12,8),date(2026,12,8))
        self.assertEqual(result['days'][0]['orders'],1)
        self.assertEqual(result['history_orders'][0]['date'],'2026-12-02T01:30:00')
        self.assertEqual(result['history_orders'][1]['status'],'returned')

    def test_old_cache_is_backfilled_once_then_recent_status_changes_are_merged(self):
        from unittest.mock import Mock
        start,end=date(2026,12,2),date(2026,12,9)
        previous={'days':[{'date':str(date(2026,12,i))} for i in range(2,10)],
                  'history_orders':[],'demand_by_day':[]}
        full={**previous,'order_feed_version':1,'order_feed_from':str(start)}
        api=Mock();api.activity.return_value=full
        with patch('backend.wb_analytics.today',return_value=end):
            result=refresh_activity(api,previous,start,end,True)
            api.activity.assert_called_once_with(start,end)
            api.reset_mock()
            refresh_activity(api,result,start,end,True)
            api.activity.assert_called_once_with(date(2026,12,8),end)
        authoritative={'id':'one','date':'2026-12-02','status':'sold','source':'order_feed','changed_at':'2026-12-03'}
        stale={**authoritative,'status':'ordered','source':'statistics','changed_at':'2026-12-09'}
        merged=merge_activity_history({'history_orders':[authoritative]}, {'history_orders':[stale]}, start,end)
        self.assertEqual(merged['history_orders'][0]['status'],'sold')

    def test_feed_permission_error_does_not_silently_claim_complete_history(self):
        api=AnalyticsClient('token')
        with patch.object(api,'statistics_activity',return_value={'history_orders':[]}), \
             patch.object(api,'order_feed',side_effect=WildberriesApiError('Нужна Аналитика')), \
             self.assertRaises(WildberriesApiError):
            api.activity(date(2026,12,2),date(2026,12,8))

    def test_full_refresh_preserves_durable_feed_orders_outside_remote_retention(self):
        from unittest.mock import Mock
        start,end=date(2026,10,1),date(2026,12,9)
        old={'id':'older','sku':'10','date':'2026-10-10T12:00:00','source':'order_feed','status':'sold'}
        previous={'history_orders':[old]}
        api=Mock();api.activity.return_value={'history_orders':[],'history_sales':[],'order_feed_version':1}
        result=refresh_activity(api,previous,start,end,False)
        self.assertEqual(result['history_orders'],[old])

    def test_single_page_of_97_orders_does_not_require_a_pagination_cursor(self):
        api=AnalyticsClient('token')
        rows=[order(str(i)) for i in range(97)]
        for cursor in ({}, {'snapshotTime':''}, {'snapshotTime':None}, {'snapshotTime':' '}):
            with self.subTest(cursor=cursor), patch.object(api,'fetch',return_value={'data':{'orders':rows,'currency':'RUB',**cursor}}) as fetch:
                result=api.order_feed(date(2026,12,2),date(2026,12,9))
                self.assertEqual(result,rows)
                fetch.assert_called_once()

    def test_empty_short_page_is_valid_without_a_cursor(self):
        api=AnalyticsClient('token')
        with patch.object(api,'fetch',return_value={'data':{'orders':[]}}):
            self.assertEqual(api.order_feed(date(2026,12,2),date(2026,12,9)),[])

    def test_full_page_without_cursor_is_not_saved_or_paginated(self):
        api=AnalyticsClient('token')
        rows=[order(str(i)) for i in range(10000)]
        with patch.object(api,'fetch',return_value={'data':{'orders':rows,'snapshotTime':''}}) as fetch:
            with self.assertRaisesRegex(WildberriesApiError,'snapshotTime'):
                api.order_feed(date(2026,12,2),date(2026,12,9))
            fetch.assert_called_once()

    def test_final_page_may_omit_cursor_but_requests_keep_the_first_one(self):
        api=AnalyticsClient('token')
        first=[order(str(i)) for i in range(10000)]
        with patch.object(api,'fetch',side_effect=[
             {'data':{'snapshotTime':'first','orders':first}},
             {'data':{'orders':[order('last')]}}]) as fetch:
            result=api.order_feed(date(2026,12,2),date(2026,12,9))
        self.assertEqual(len(result),10001)
        self.assertEqual(fetch.call_args.kwargs['body']['pagination']['snapshotTime'],'first')

    def test_invalid_order_collection_and_cursor_type_fail_with_specific_errors(self):
        api=AnalyticsClient('token')
        for response,field in [({},'data.orders'),({'data':{'orders':{}}},'data.orders'),
                               ({'data':{'orders':[],'snapshotTime':12}},'snapshotTime')]:
            with patch.object(api,'fetch',return_value=response),self.assertRaisesRegex(WildberriesApiError,field):
                api.order_feed(date(2026,12,2),date(2026,12,9))
