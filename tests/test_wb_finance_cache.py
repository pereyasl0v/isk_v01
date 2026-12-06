import base64
import secrets
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

from backend.storage import Store
from backend import wb_finance, wb_analytics
from backend.legacy import MOSCOW_TZ
from backend.security import encrypt_wb_token
from backend.wildberries import WildberriesApiError


def finance_day(day, quantity=1, revenue=100):
    return {'totals': {'sales':revenue,'for_pay':revenue,'delivery':5,'storage':2,'processing':1,'payable':revenue-8},
            'reports':[{'id':day,'start':day,'end':day,'detail':True}],
            'items':[{'nmId':'12','article':'Товар','size':'0','barcode':'123','quantity':quantity}],
            'published':True,'checked_on':'2026-12-06'}


class WbFinanceCacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=Path(self.tmp.name)/'db.sqlite'
        self.store=Store(self.path)
        self.now=datetime(2026,12,6,9,tzinfo=MOSCOW_TZ)
        self.scope='wb:shop'

    def tearDown(self):
        self.tmp.cleanup()

    def save(self, day, **kwargs):
        self.store.save_digitization_day(self.scope,day,finance_day(day,**kwargs))

    def test_reads_arbitrary_periods_without_api_and_survives_restart(self):
        self.save('2026-12-03',revenue=100)
        self.save('2026-12-04',revenue=200)
        self.save('2026-12-05',quantity=-1,revenue=-100)
        restarted=Store(self.path)
        result=wb_finance.read_finance(restarted,'shop',date(2026,12,4),date(2026,12,6),self.now)
        self.assertEqual(result['totals']['sales'],100)
        self.assertEqual(result['items'],[])
        self.assertEqual(result['end'],'2026-12-05')
        self.assertTrue(result['current_day_excluded'])
        self.assertTrue(result['cache']['complete'])
        self.assertEqual(result['cache']['source'],'sqlite-daily')
        self.assertEqual(result['cache']['missing_days'],[])
        self.assertEqual(result['days']['2026-12-05']['items'][0]['quantity'],-1)

    def test_requests_only_gaps_and_keeps_days_after_second_group_failure(self):
        self.save('2026-12-03')
        self.save('2026-12-05')
        api=Mock()
        api.finance.side_effect=[{'days':{'2026-12-02':finance_day('2026-12-02')}},WildberriesApiError('Лимит')]
        with self.assertRaises(WildberriesApiError):
            wb_finance.sync_finance(self.store,'shop',api,date(2026,12,2),date(2026,12,5),self.now)
        self.assertEqual(api.finance.call_args_list[0].args,(date(2026,12,2),date(2026,12,2)))
        self.assertEqual(api.finance.call_args_list[1].args,(date(2026,12,4),date(2026,12,4)))
        self.assertEqual(self.store.digitization_missing_days(self.scope,'2026-12-02','2026-12-05'),['2026-12-04'])
        api.reset_mock();api.finance.side_effect=None
        wb_finance.sync_finance(self.store,'shop',api,date(2026,12,2),date(2026,12,3),self.now)
        api.finance.assert_not_called()

    def test_empty_days_are_persisted_without_repeated_requests_but_not_finalized_as_zero(self):
        api=Mock();api.finance.return_value={'days':{}}
        for _ in range(3):
            wb_finance.sync_finance(self.store,'shop',api,date(2026,12,5),date(2026,12,5),self.now)
        api.finance.assert_called_once()
        data=wb_finance.read_finance(self.store,'shop',date(2026,12,5),date(2026,12,5),self.now)
        self.assertEqual(data['cache']['pending_days'],['2026-12-05'])
        self.assertEqual(data['reports'],[])
        tomorrow=self.now+timedelta(days=1)
        self.assertEqual(wb_finance.due_days(self.store,'shop',date(2026,12,5),date(2026,12,5),tomorrow),['2026-12-05'])
        later=self.now+timedelta(days=30)
        self.assertEqual(wb_finance.due_days(self.store,'shop',date(2026,12,5),date(2026,12,5),later),[])

    def test_migrates_existing_daily_snapshots_once_without_network(self):
        self.store.save(self.scope,'wb_finance',{'days':{'2026-12-04':finance_day('2026-12-04')}})
        wb_finance.migrate_snapshot(self.store,'shop')
        before=self.store.digitization_days_between(self.scope,'2026-12-04','2026-12-04')
        wb_finance.migrate_snapshot(self.store,'shop')
        after=self.store.digitization_days_between(self.scope,'2026-12-04','2026-12-04')
        self.assertEqual(before,after)
        self.assertEqual(after[0]['totals']['sales'],100)

    def test_yesterday_not_downloaded_before_eight_moscow(self):
        early=self.now.replace(hour=7,minute=59)
        api=Mock()
        wb_finance.sync_finance(self.store,'shop',api,date(2026,12,5),date(2026,12,6),early)
        api.finance.assert_not_called()
        read=wb_finance.read_finance(self.store,'shop',date(2026,12,4),date(2026,12,6),early)
        self.assertEqual(read['cache']['eligible_missing_days'],['2026-12-04'])
        self.assertEqual(read['cache']['missing_days'],['2026-12-04','2026-12-05'])

    def test_backoff_is_persisted_and_does_not_discard_cached_reports(self):
        self.save('2026-12-04')
        wb_finance.record_failure(self.store,'shop',WildberriesApiError('Лимит',status_code=429,retry_after=3600))
        restarted=Store(self.path)
        api=Mock()
        wb_finance.sync_finance(restarted,'shop',api,date(2026,12,4),date(2026,12,5),self.now)
        api.finance.assert_not_called()
        data=wb_finance.read_finance(restarted,'shop',date(2026,12,4),date(2026,12,5),self.now)
        self.assertEqual(data['totals']['sales'],100)
        self.assertEqual(data['cache']['error'],'Лимит')

    def test_endpoint_limits_persist_across_clients_and_honor_retry_after(self):
        with patch('backend.storage.time.time',return_value=100):
            self.assertEqual(self.store.reserve_wb_request('shop','orders',60),0)
            self.assertEqual(Store(self.path).reserve_wb_request('shop','orders',60),60)
            self.assertEqual(self.store.reserve_wb_request('other','orders',60),0)
            self.assertEqual(self.store.reserve_wb_request('shop','sales',60),0)
            self.store.postpone_wb_request('shop','orders',600)
            self.assertEqual(self.store.reserve_wb_request('shop','orders',60),600)

    def test_scheduler_starts_yesterday_once_and_does_not_backfill_unrequested_history(self):
        key=secrets.token_bytes(32)
        uid=self.store.create_user('user',secrets.token_urlsafe())['id']
        account=self.store.upsert_wb_account(uid,'shop',encrypt_wb_token(secrets.token_urlsafe(),key),seller_sid='b9a72d16-79ce-4321-a5ef-a398ba4267d1')
        self.assertTrue(self.store.connected_wb_accounts())
        early=self.now.replace(hour=7)
        with patch('backend.wb_analytics.jobs.begin') as begin:
            wb_finance.schedule(self.store,key,early)
            begin.assert_not_called()
        with patch('threading.Thread') as thread,patch('backend.wb_analytics.jobs.begin',return_value=True):
            wb_finance.schedule(self.store,key,self.now)
            self.assertEqual(thread.call_count,1)
            args=thread.call_args.kwargs['args']
            self.assertEqual(args[-1],['2026-12-05'])
            self.assertEqual(args[4],date(2026,12,5))
            wb_finance.schedule(self.store,key,self.now)
            self.assertEqual(thread.call_count,1)  # Persistent one-morning claim.
