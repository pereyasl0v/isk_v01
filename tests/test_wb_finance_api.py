import base64
import os
import secrets
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault('OZON_FBO_DATA_DIR',tempfile.mkdtemp())
os.environ.setdefault('ISK_ENCRYPTION_KEY',base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())
from fastapi.testclient import TestClient
from backend import main, wb_finance, wb_analytics
from backend.storage import Store
from backend.security import hash_password, encrypt_wb_token
from backend.wildberries import WildberriesApiError

HEAD={'Origin':'http://127.0.0.1:8000'}


class WbFinanceApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.store=Store(Path(self.tmp.name)/'db.sqlite',main.ENCRYPTION_KEY)
        self.patch=patch.object(main,'store',self.store);self.patch.start()
        password=secrets.token_urlsafe(24)
        uid=self.store.create_user('one',hash_password(password))['id']
        other=self.store.create_user('two',hash_password(secrets.token_urlsafe(24)))['id']
        token=encrypt_wb_token(secrets.token_urlsafe(24),main.ENCRYPTION_KEY)
        self.account=self.store.upsert_wb_account(uid,'one',token,seller_sid='b9a72d16-79ce-4321-a5ef-a398ba4267d1')['id']
        self.other=self.store.upsert_wb_account(other,'two',token,seller_sid='b9a72d16-79ce-4321-a5ef-a398ba4267d1')['id']
        self.client=TestClient(main.app)
        self.client.post('/api/auth/login',headers=HEAD,json={'username':'one','password':password}).raise_for_status()
        self.path='/api/wb/accounts/'+self.account

    def tearDown(self):
        self.client.close();self.patch.stop();self.tmp.cleanup()

    def put(self,suffix,body):
        r=self.client.put(self.path+suffix,headers=HEAD,json=body)
        self.assertEqual(r.status_code,200,r.text)
        return r.json()

    def test_costs_tax_and_expenses_are_durable_account_scoped_and_import_does_not_overwrite(self):
        self.put('/finance-inputs/costs/12%7C0%7C123',{'cost':34.56})
        self.put('/finance-inputs/tax-rate',{'rate':5})
        self.put('/finance-inputs/expenses/2026-12-05',{'amount':500})
        self.put('/finance-inputs/expenses/2026-12-04',{'amount':-10})
        data={'costs':{'12|0|123':100,'13|0|456':2},'expenses':{'2026-12-05':900},'tax_rate':6}
        r=self.client.post(self.path+'/finance-inputs/import',headers=HEAD,json=data)
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json(),{'costs':{'12|0|123':34.56,'13|0|456':2},
                                  'expenses':{'2026-12-04':-10,'2026-12-05':500},'tax_rate':5})
        self.assertEqual(Store(self.store.path,main.ENCRYPTION_KEY).wb_finance_inputs(self.account),r.json())
        self.put('/finance-inputs/costs/12%7C0%7C123',{'cost':None})
        r=self.client.post(self.path+'/finance-inputs/import',headers=HEAD,json=data)
        self.assertIsNone(r.json()['costs']['12|0|123'])
        self.assertEqual(self.store.wb_finance_inputs(self.other)['costs'],{})
        with self.store.db() as c:
            payload=c.execute('SELECT payload FROM wb_finance_inputs WHERE input_key=?',('expense:2026-12-05',)).fetchone()[0]
        self.assertNotIn('500',payload)

    def test_cost_key_supports_size_with_slash(self):
        self.put('/finance-inputs/costs/12%7C42%2F44%7C123',{'cost':1.23})
        self.assertEqual(self.store.wb_finance_inputs(self.account)['costs']['12|42/44|123'],1.23)

    def test_reads_do_not_call_marketplace_and_sync_returns_cached(self):
        self.store.save_digitization_day('wb:'+self.account,'2026-12-04',{
            **wb_finance.combine([]),'published':True,'checked_on':'2026-12-06'})
        with patch.object(wb_analytics.AnalyticsClient,'finance') as fetch:
            for _ in range(3):
                r=self.client.get(self.path+'/finance?date_from=2026-12-04&date_to=2026-12-04')
                self.assertEqual(r.status_code,200,r.text)
                self.assertTrue(r.json()['cache']['complete'])
            r=self.client.post(self.path+'/analytics/sync',headers=HEAD,json={
                'section':'finance','date_from':'2026-12-04','date_to':'2026-12-04'})
            self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(r.json(),{'started':False,'cached':True})
            fetch.assert_not_called()

    def test_foreign_account_and_validation(self):
        foreign='/api/wb/accounts/'+self.other
        for suffix in ('/finance-inputs','/finance?date_from=2026-12-04&date_to=2026-12-04'):
            self.assertEqual(self.client.get(foreign+suffix).status_code,404)
        self.assertEqual(self.client.put(foreign+'/finance-inputs/tax-rate',headers=HEAD,json={'rate':6}).status_code,404)
        for suffix,data in [('/costs/12%7C0%7C123',{'cost':-1}),('/tax-rate',{'rate':101}),
                            ('/expenses/not-a-date',{'amount':5}),('/costs/invalid',{'cost':1})]:
            self.assertEqual(self.client.put(self.path+'/finance-inputs'+suffix,headers=HEAD,json=data).status_code,422)
        self.assertEqual(self.client.put(self.path+'/finance-inputs/tax-rate',json={'rate':6}).status_code,403)

    def test_429_cooldown_does_not_retry_on_repeated_clicks_or_restart(self):
        wb_finance.record_failure(self.store,self.account,WildberriesApiError('Лимит',status_code=429,retry_after=3600))
        with patch.object(wb_analytics.AnalyticsClient,'finance') as fetch:
            for _ in range(2):
                r=self.client.post(self.path+'/analytics/sync',headers=HEAD,json={
                    'section':'finance','date_from':'2026-12-04','date_to':'2026-12-04'})
                self.assertEqual(r.status_code,200,r.text)
                self.assertFalse(r.json()['started'])
                self.assertEqual(r.json()['error'],'Лимит')
            fetch.assert_not_called()
