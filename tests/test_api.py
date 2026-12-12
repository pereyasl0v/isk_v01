import base64
import json
import os
import secrets
import sqlite3
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

scratch=tempfile.TemporaryDirectory()
os.environ['OZON_FBO_DATA_DIR']=scratch.name
os.environ['ISK_ENCRYPTION_KEY']=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode('ascii')

from fastapi.testclient import TestClient
from backend import main
from backend.storage import Store
from backend.import_legacy import import_legacy_database, LegacyImportError
from backend.security import decrypt_wb_token, hash_password, token_digest
from backend.ozon import ApiError

HEAD={'Origin':'http://127.0.0.1:8000'}
ADMIN_PASSWORD=secrets.token_urlsafe(24)
SELLER_PASSWORD=secrets.token_urlsafe(24)
WRONG_PASSWORD=secrets.token_urlsafe(24)
OZON_TEST_KEY=''+secrets.token_urlsafe(24)
OTHER_OZON_TEST_KEY=''+secrets.token_urlsafe(24)
REPLACEMENT_OZON_TEST_KEY=''+secrets.token_urlsafe(24)
WB_TEST_TOKEN=''+secrets.token_urlsafe(24)
FIRST_WB_TEST_TOKEN=''+secrets.token_urlsafe(24)
NEW_WB_TEST_TOKEN=''+secrets.token_urlsafe(24)
SECOND_WB_TEST_TOKEN=''+secrets.token_urlsafe(24)
OTHER_SELLER_WB_TEST_TOKEN='other-seller-'+secrets.token_urlsafe(24)
INVALID_WB_TEST_TOKEN='invalid-'+secrets.token_urlsafe(24)
SELLER_INFO_TEST_TOKEN=''+secrets.token_urlsafe(24)


class FakeOzon:
    def __init__(self,c,k,**kwargs):
        self.client_id=c
        self.api_key=k
    def roles(self):
        return {'roles':[{'name':'Read only'}],'expires_at':'2027-01-01T00:00:00Z'}
    def download(self,progress):
        return ([{'id':1,'sku':100,'offer_id':'A','name':'Товар'}],
                [{'product_id':1,'sku':100,'offer_id':'A','warehouse_id':1,'present':12,'reserved':2}])
    def fbs_stocks(self,products,progress):
        return {'quantity':0,'rows':[]}
    def analytics(self,p,s,progress):
        return [{'sku':100,'warehouse_id':1,'offer_id':'A','name':'Товар',
          'available_stock_count':10,'valid_stock_count':0,'transit_stock_count':0,
          'requested_stock_count':0,'ads':1}]
    def postings(self,days,progress):
        return {'since':'2020-01-01T00:00:00+03:00','to':'2030-01-01T00:00:00+03:00',
                'warehouse_attribution':True,'postings':[]}
    def fbo_posting_by_number(self,number):
        return {'number':number,'scheme':'FBO',
                'products':[{'sku':'100','quantity':2,'name':'Товар','offer_id':'A'}]}
    def cache_counters(self):
        return {'hits':0,'api_requests':0}


WB_SID='b9a72d16-79ce-4321-a5ef-a398ba4267d1'
OTHER_WB_SID='61e04b0a-d9b0-41cd-8099-e4be4a688e36'


class FakeWildberries:
    def __init__(self,api_token):
        self.api_token=api_token
    def ping_supplies(self):
        if self.api_token.startswith('invalid'):
            raise main.WildberriesApiError('Токен не имеет доступа к API Поставок.')
        return {'status':'OK','checked_at':'2026-11-28T00:00:00Z'}

    def seller_sid(self):
        return OTHER_WB_SID if 'other-seller' in self.api_token else WB_SID


class AuthApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        main.store=Store(Path(self.tmp.name)/'db.sqlite',encryption_key=main.ENCRYPTION_KEY)
        main.runtime_accounts.clear()
        main.store.create_user('admin',hash_password(ADMIN_PASSWORD),'admin')
        self.client=TestClient(main.app)
        self.mock=patch.object(main,'Ozon',FakeOzon)
        self.mock.start()
        self.wb_mock=patch.object(main,'Wildberries',FakeWildberries)
        self.wb_mock.start()
        self.login(self.client,'admin',ADMIN_PASSWORD)

    def tearDown(self):
        self.wb_mock.stop()
        self.mock.stop()
        self.client.close()
        self.tmp.cleanup()

    def login(self,client,username,password):
        r=client.post('/api/auth/login',headers=HEAD,json={'username':username,'password':password})
        self.assertEqual(r.status_code,200,r.text)
        self.assertNotIn(password,r.text)

    def connect(self,client=None,client_id='123',api_key=OZON_TEST_KEY):
        client=client or self.client
        r=client.post('/api/connect',headers=HEAD,json={'client_id':client_id,'api_key':api_key})
        self.assertEqual(r.status_code,200,r.text)
        self.assertNotIn(api_key,r.text)
        return r.json()

    def connect_wb(self,client_id='wb-123',api_token=WB_TEST_TOKEN):
        r=self.client.post('/api/wb/connect',headers=HEAD,json={'client_id':client_id,'api_token':api_token})
        self.assertEqual(r.status_code,200,r.text)
        self.assertNotIn(api_token,r.text)
        return r.json()

    def wait(self,client=None):
        client=client or self.client
        for _ in range(100):
            r=client.get('/api/state')
            if r.status_code!=200:
                self.fail(r.text)
            if not r.json()['job']['running']:
                return r.json()
            time.sleep(.01)
        self.fail('Background job did not finish')

    def test_wb_chart_repairs_cached_cancelled_orders_without_api_requests(self):
        account_id=self.connect_wb()['account_id']
        day=main.wb_analytics.today().isoformat()
        base={'start':day,'end':day,
              'days':[{'date':day,'orders':1,'sales':0,'returns':0}],
              'by_item':[{'date':day,'nmId':'10','orders':1,'sales':0,'returns':0}],
              'demand':[{'nmId':'10','model':'FBW','orders':1}],
              'history_orders':[{'id':str(i),'sku':'10','date':day+'T12:00:00','cancelled':bool(i)} for i in range(2)]}
        main.store.save('wb:'+account_id,'wb_activity',base)
        with patch.object(main.wb_analytics.AnalyticsClient,'activity',side_effect=AssertionError('No WB request expected')):
            response=self.client.get(f'/api/wb/accounts/{account_id}/analytics')
        self.assertEqual(response.status_code,200,response.text)
        result=response.json()['activity']
        self.assertEqual(result['days'][0]['orders'],2)
        self.assertEqual(result['by_item'][0]['orders'],2)
        self.assertEqual(result['demand'][0]['orders'],1)

    def test_wb_shared_cache_is_read_without_requests_and_not_trimmed_by_narrow_sync(self):
        from datetime import timedelta
        account_id=self.connect_wb()['account_id']
        today=main.wb_analytics.today()
        first=today-timedelta(days=30)
        days=[{'date':str(first+timedelta(days=i)),'orders':0,'sales':0,'returns':0} for i in range(31)]
        older={'id':'older','sku':'10','date':str(first)+'T12:00:00','model':'FBW','cancelled':False}
        base={'start':str(first),'end':str(today),'days':days,'by_item':[],'articles':{},
              'history_orders':[older],'history_sales':[],'demand_by_day':[],'demand':[],'order_feed_version':1}
        main.store.save('wb:'+account_id,'wb_activity',base)
        body={'section':'activity','date_from':str(today-timedelta(days=6)),
              'date_to':str(today-timedelta(days=1)),'refresh_if_stale':True}
        with patch.object(main.wb_analytics.AnalyticsClient,'activity') as fetch:
            self.assertEqual(self.client.get(f'/api/wb/accounts/{account_id}/analytics').status_code,200)
            result=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json=body)
            self.assertFalse(result.json()['started'])
            fetch.assert_not_called()
        with patch.object(main.wb_analytics.AnalyticsClient,'activity',return_value={**base,'history_orders':[]}) as fetch:
            response=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json={**body,'refresh_if_stale':False})
            self.assertEqual(response.status_code,200,response.text)
            fetch.assert_called_once_with(first,today)
        saved=main.store.latest('wb:'+account_id,'wb_activity')
        self.assertEqual((saved['start'],saved['end']),(str(first),str(today)))
        self.assertEqual(saved['history_orders'],[older])

    def test_wb_history_details_backfill_once_then_use_fresh_cache(self):
        account_id=self.connect_wb()['account_id']
        day=main.wb_analytics.today().isoformat()
        base={'start':day,'end':day,'days':[{'date':day,'orders':0,'sales':0,'returns':0}],
              'by_item':[],'articles':{},'demand_by_day':[],'demand':[]}
        main.store.save('wb:'+account_id,'wb_activity',base)
        detailed={**base,'history_orders':[],'history_sales':[],'order_feed_version':1}
        body={'section':'activity','date_from':day,'date_to':day,'refresh_if_stale':True}
        with patch.object(main.wb_analytics.AnalyticsClient,'activity',return_value=detailed) as activity:
            first=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json=body)
            self.assertEqual(first.status_code,200,first.text)
            self.assertTrue(first.json()['started'])
            second=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json=body)
            self.assertEqual(second.status_code,200,second.text)
            self.assertFalse(second.json()['started'])
            activity.assert_called_once()
        self.assertIn('history_orders',main.store.latest('wb:'+account_id,'wb_activity'))

    def test_wb_account_refresh_updates_both_sections_and_checks_date_limits(self):
        account_id=self.connect_wb()['account_id']
        day=main.wb_analytics.today().isoformat()
        activity={'start':day,'end':day,'days':[],'by_item':[],'articles':{},
                  'history_orders':[],'history_sales':[],'demand_by_day':[],'demand':[]}
        with patch.object(main.wb_analytics.AnalyticsClient,'activity',return_value=activity), \
             patch.object(main.wb_analytics.AnalyticsClient,'stocks',return_value={'rows':[],'products':{}}):
            response=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json={
                'section':'account','date_from':day,'date_to':day,'refresh_if_stale':True})
        self.assertEqual(response.status_code,200,response.text)
        self.assertTrue(response.json()['started'])
        for kind in ('wb_activity','wb_stocks'):
            self.assertIsNotNone(main.store.latest('wb:'+account_id,kind))
        response=self.client.post(f'/api/wb/accounts/{account_id}/analytics/sync',headers=HEAD,json={
            'section':'account','date_from':'2020-01-01','date_to':'2020-01-02'})
        self.assertEqual(response.status_code,422,response.text)

    def test_removed_slot_monitoring_endpoints_are_unavailable(self):
        account_id=self.connect_wb()['account_id']
        base=f'/api/wb/accounts/{account_id}'
        self.assertEqual(self.client.get(base+'/slot-options').status_code,404)
        self.assertEqual(self.client.get(base+'/slot-watches').status_code,404)
        for path in ('/slot-watches','/slot-watches/remove'):
            self.assertIn(self.client.post(base+path,headers=HEAD,json={}).status_code,(404,405))

    def test_wb_seller_info_uses_common_api_and_requires_sid(self):
        from backend.wildberries import Wildberries
        import httpx

        api=Wildberries(SELLER_INFO_TEST_TOKEN)
        with patch('backend.wildberries.httpx.get',return_value=httpx.Response(200,json={'sid':WB_SID})) as get:
            self.assertEqual(api.seller_sid(),WB_SID)
            get.assert_called_once_with('https://common-api.wildberries.ru/api/v1/seller-info',
                                        headers={'Authorization':SELLER_INFO_TEST_TOKEN},
                                        timeout=10.0,follow_redirects=False)
        with patch('backend.wildberries.httpx.get',return_value=httpx.Response(200,json={})):
            with self.assertRaisesRegex(main.WildberriesApiError,'SID'):
                api.seller_sid()

    def test_wb_connection_validates_token_and_stores_only_ciphertext(self):
        api_token=WB_TEST_TOKEN
        result=self.connect_wb(client_id='seller-001',api_token=api_token)
        self.assertEqual(result['marketplace'],'wb')
        self.assertEqual(result['scope'],'supplies')
        self.assertTrue(result['connected'])
        self.assertNotIn(api_token,json.dumps(result))

        me=self.client.get('/api/auth/me')
        self.assertEqual(me.status_code,200,me.text)
        wb_rows=[row for row in me.json()['accounts'] if row['marketplace']=='wb']
        self.assertEqual(len(wb_rows),1)
        self.assertEqual(wb_rows[0]['client_id'],WB_SID)
        self.assertEqual(wb_rows[0]['sid'],WB_SID)
        self.assertEqual(wb_rows[0]['roles'],['Поставки (FBW)'])
        self.assertNotIn(api_token,me.text)

        admin_id=main.store.get_user_by_username('admin')['id']
        stored=main.store.get_wb_account(result['account_id'],admin_id)
        self.assertIsNotNone(stored)
        self.assertNotIn(api_token,stored['api_token_ciphertext'])
        self.assertEqual(decrypt_wb_token(stored['api_token_ciphertext'],main.ENCRYPTION_KEY),api_token)
        directory=self.client.get('/api/accounts')
        self.assertEqual(directory.status_code,200,directory.text)
        self.assertEqual(directory.json()['accounts'][0]['marketplace'],'wb')
        self.assertNotIn(api_token,directory.text)

    def test_switching_to_wb_persists_across_requests_and_gates_ozon(self):
        ozon=self.connect()
        wb=self.connect_wb()
        wb_id=wb['account_id']
        selected=self.client.post('/api/accounts/select',headers=HEAD,json={'account_id':wb_id})
        self.assertEqual(selected.status_code,200,selected.text)
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],wb_id)
        self.assertEqual(self.client.get('/api/accounts').json()['active_account_id'],wb_id)
        self.assertEqual(self.client.get('/api/state').status_code,409)
        self.assertEqual(self.client.get('/api/inventory').status_code,409)
        self.assertEqual(self.client.post('/api/wb/disconnect',headers=HEAD,
                                         json={'account_id':wb_id}).status_code,200)
        self.assertEqual(self.client.post('/api/accounts/select',headers=HEAD,
                                         json={'account_id':wb_id}).status_code,404)
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],ozon['account_id'])
        self.assertEqual(self.client.get('/api/state').json()['account_id'],ozon['account_id'])

    def test_wb_deduplicates_by_sid_and_rejects_a_different_seller_on_renewal(self):
        response=self.client.post('/api/wb/connect',headers=HEAD,json={'api_token':FIRST_WB_TEST_TOKEN})
        self.assertEqual(response.status_code,200,response.text)
        account=response.json()
        self.assertEqual(account['sid'],WB_SID)
        duplicate=self.connect_wb(client_id='new-label',api_token=NEW_WB_TEST_TOKEN)
        self.assertEqual(duplicate['account_id'],account['account_id'])
        response=self.client.post('/api/wb/connect',headers=HEAD,json={
            'account_id':account['account_id'],'api_token':OTHER_SELLER_WB_TEST_TOKEN,
        })
        self.assertEqual(response.status_code,409,response.text)
        directory=self.client.get('/api/accounts').json()['accounts']
        self.assertEqual(len(directory),1)
        self.assertEqual(directory[0]['sid'],WB_SID)

    def test_legacy_wb_card_receives_sid_without_changing_its_id(self):
        legacy=self.connect_wb(client_id='wb-main')
        with main.store.db() as connection:
            connection.execute('UPDATE wb_accounts SET seller_sid=NULL WHERE id=?',(legacy['account_id'],))
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],legacy['account_id'])
        response=self.client.post('/api/wb/connect',headers=HEAD,json={
            'account_id':legacy['account_id'],'api_token':NEW_WB_TEST_TOKEN,
        })
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()['account_id'],legacy['account_id'])
        self.assertEqual(response.json()['sid'],WB_SID)
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],legacy['account_id'])

    def test_wb_reconnect_reuses_account_and_disconnect_preserves_record(self):
        first=self.connect_wb(client_id='seller-002',api_token=FIRST_WB_TEST_TOKEN)
        second=self.connect_wb(client_id='seller-002',api_token=SECOND_WB_TEST_TOKEN)
        self.assertEqual(first['account_id'],second['account_id'])
        admin_id=main.store.get_user_by_username('admin')['id']
        stored=main.store.get_wb_account(first['account_id'],admin_id)
        self.assertEqual(decrypt_wb_token(stored['api_token_ciphertext'],main.ENCRYPTION_KEY),
                         SECOND_WB_TEST_TOKEN)

        disconnected=self.client.post('/api/wb/disconnect',headers=HEAD,
                                      json={'account_id':first['account_id']})
        self.assertEqual(disconnected.status_code,200,disconnected.text)
        listed=[row for row in self.client.get('/api/accounts').json()['accounts']
                if row['id']==first['account_id']]
        self.assertEqual(len(listed),1)
        self.assertFalse(listed[0]['connected'])
        self.assertIsNone(main.store.get_wb_account(first['account_id'],admin_id)['api_token_ciphertext'])

        reconnected=self.connect_wb(client_id='seller-002',api_token='wb-third-secret-token-123456')
        self.assertEqual(reconnected['account_id'],first['account_id'])

    def test_wb_invalid_token_is_not_saved_and_other_users_cannot_disconnect(self):
        class RejectingWildberries:
            def __init__(self,api_token):
                self.api_token=api_token
            def ping_supplies(self):
                raise main.WildberriesApiError('Токен не имеет доступа к API Поставок.')
        bad_token=INVALID_WB_TEST_TOKEN
        with patch.object(main,'Wildberries',RejectingWildberries):
            rejected=self.client.post('/api/wb/connect',headers=HEAD,
                                      json={'client_id':'seller-bad','api_token':bad_token})
        self.assertEqual(rejected.status_code,400,rejected.text)
        self.assertNotIn(bad_token,rejected.text)
        admin_id=main.store.get_user_by_username('admin')['id']
        self.assertEqual(main.store.list_wb_accounts(admin_id),[])

        account=self.connect_wb(client_id='seller-private')
        other=TestClient(main.app)
        try:
            main.store.create_user('seller2',hash_password(SELLER_PASSWORD),'user')
            self.login(other,'seller2',SELLER_PASSWORD)
            denied=other.post('/api/wb/disconnect',headers=HEAD,
                              json={'account_id':account['account_id']})
            self.assertEqual(denied.status_code,404,denied.text)
        finally:
            other.close()

    def test_auto_deploy_marker_tracks_background_jobs_and_gate_blocks_new_jobs(self):
        import threading
        self.connect()
        marker=Path(self.tmp.name)/'.isk_active_job'
        gate=Path(self.tmp.name)/'.isk_deploying'
        started=threading.Event()
        done=threading.Event()

        def slow_postings(api,days,progress):
            started.set()
            if not done.wait(timeout=5):
                raise RuntimeError('Test background job never released')
            return {'postings':[], 'sources':{'fbo':{'ok':True},'fbs':{'ok':True}},
                    'errors':[]}
        with patch.object(main,'ACTIVE_JOB_MARKER',marker), \
             patch.object(main,'DEPLOY_GATE',gate), \
             patch.object(FakeOzon,'postings',new=slow_postings):
            gate.touch()
            response=self.client.post('/api/history/sync',headers=HEAD,json={'days':7})
            self.assertEqual(response.status_code,409)
            self.assertFalse(marker.exists())
            gate.unlink()
            try:
                response=self.client.post('/api/history/sync',headers=HEAD,json={'days':7})
                self.assertEqual(response.status_code,200,response.text)
                self.assertTrue(started.wait(timeout=5))
                self.assertTrue(marker.exists())
            finally:
                done.set()
            self.assertIsNone(self.wait()['job']['error'])
            self.assertFalse(marker.exists())

    def test_login_required_and_csrf(self):
        anonymous=TestClient(main.app)
        self.assertEqual(anonymous.get('/api/auth/me').status_code,401)
        self.assertEqual(anonymous.get('/api/inventory').status_code,401)
        self.assertEqual(anonymous.get('/api/wb/search?query=mug').status_code,401)
        self.assertEqual(anonymous.post('/api/auth/login',json={
            'username':'admin','password':ADMIN_PASSWORD
        }).status_code,403)
        self.assertTrue(anonymous.get('/api/auth/status').json()['initialized'])
        anonymous.close()

    def test_signed_ozon_fbo_webhook_requires_valid_token_and_is_idempotent(self):
        self.connect()
        with patch.dict(os.environ,{'ISK_PUBLIC_URL':'https://isk.example.test'}):
            info=self.client.get('/api/ozon/push/info')
        self.assertEqual(info.status_code,200,info.text)
        self.assertTrue(info.json()['available'])
        self.assertEqual(info.json()['event_type'],'TYPE_FBO_POSTING_STATE_CHANGED')
        url=info.json()['url']
        from urllib.parse import urlparse
        path=urlparse(url).path
        event={
            'message_type':'TYPE_FBO_POSTING_STATE_CHANGED',
            'uuid':'stable-event-1',
            'posting_number':'123-456-1',
            'new_state':'posting_delivered',
            'changed_state_date':'2026-11-20T10:15:00Z',
        }
        self.assertEqual(self.client.post(path,json=event).status_code,200)
        self.assertEqual(self.client.post(path,json=event).status_code,200)
        auth=self.client.get('/api/auth/me').json()
        scope='account:'+auth['active_account_id']
        rows=main.store.delivery_events(scope)
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['posting_number'],'123-456-1')
        self.assertEqual(rows[0]['products'][0]['quantity'],2)
        self.assertEqual(
            self.client.post(path.rsplit('/',1)[0]+'/invalid',json=event).status_code,403
        )
        missing=dict(event,changed_state_date='missing')
        self.assertEqual(self.client.post(path,json=missing).status_code,422)

    def test_sales_api_uses_saved_financial_days_not_premium_delivery(self):
        self.connect()
        auth=self.client.get('/api/auth/me').json()
        scope='account:'+auth['active_account_id']
        main.store.save(scope,'sales_analytics',{
            'date_from':'2026-11-18','date_to':'2026-11-19',
            'rows':[
                {'date':'2026-11-18','ordered_units':2,'ordered_revenue':200.0},
                {'date':'2026-11-19','ordered_units':3,'ordered_revenue':300.0},
            ],
            'by_sku':[
                {'date':'2026-11-19','sku':'100','ordered_units':3,'ordered_revenue':300.0},
            ],
        })
        main.store.save_digitization_day(scope,'2026-11-19',{'from':'test'})
        financial={
            'metrics':{'sales_quantity':2,'sales_amount':150},
            'products':[{'sku':'100','sales_quantity':2,'sales_amount':150}],
        }
        with patch('backend.sales_finance.summarize_digitization',return_value=financial):
            res=self.client.get('/api/sales')
        self.assertEqual(res.status_code,200,res.text)
        data=res.json()
        self.assertEqual(data['rows'][1]['sold_units'],2)
        self.assertEqual(data['by_sku'][0]['sold_units'],2)
        self.assertIsNone(data['rows'][0]['sold_units'])
        self.assertEqual(data['financial_sales_missing_days'],['2026-11-18'])
        self.assertNotIn('delivered_units',data['rows'][1])

    def test_session_is_persistent_and_30_days(self):
        cookie=self.client.cookies.get('isk_session')
        self.assertTrue(cookie)
        digest=token_digest(cookie)
        with main.store.db() as c:
            row=c.execute('SELECT created_at,expires_at FROM auth_sessions WHERE token_hash=?',(digest,)).fetchone()
        self.assertAlmostEqual(row[1]-row[0],30*24*60*60,delta=2)
        self.connect()
        main.runtime_accounts.clear()  # simulates losing all in-memory Ozon clients on process restart
        state=self.client.get('/api/state')
        self.assertEqual(state.status_code,200,state.text)
        self.assertEqual(state.json()['client_id'],'123')

    def test_api_key_and_analytics_payloads_are_encrypted(self):
        account=self.connect()
        saved=main.store.get_ozon_account(account['account_id'],main.store.get_user_by_username('admin')['id'])
        self.assertTrue(saved['api_key_ciphertext'].startswith('v1:'))
        self.assertNotIn(OZON_TEST_KEY,saved['api_key_ciphertext'])
        scope='account:'+account['account_id']
        main.store.save(scope,'inventory',{'private_metric':123})
        with main.store.db() as c:
            row=c.execute('SELECT payload FROM snapshots WHERE client=? AND kind=?',(scope,'inventory')).fetchone()
        self.assertTrue(row[0].startswith('enc:v1:'))
        self.assertEqual(main.store.latest(scope,'inventory')['private_metric'],123)

    def test_user_data_isolation(self):
        first=self.connect()
        scope1='account:'+first['account_id']
        main.store.save(scope1,'inventory',{'products':[{'name':'user one'}]})
        user=main.store.create_user('seller2',hash_password(SELLER_PASSWORD),'user')
        second_client=TestClient(main.app)
        try:
            self.login(second_client,'seller2',SELLER_PASSWORD)
            second=self.connect(second_client,client_id='123',api_key=OTHER_OZON_TEST_KEY)
            self.assertNotEqual(first['account_id'],second['account_id'])
            self.assertIsNone(main.store.latest('account:'+second['account_id'],'inventory'))
            self.assertEqual(main.store.latest(scope1,'inventory')['products'][0]['name'],'user one')
            self.assertEqual(second_client.get('/api/admin/users').status_code,403)
        finally:
            second_client.close()

    def test_admin_can_create_users_but_regular_user_cannot(self):
        r=self.client.post('/api/admin/users',headers=HEAD,json={
            'username':'seller3','password':SELLER_PASSWORD
        })
        self.assertEqual(r.status_code,200,r.text)
        created=TestClient(main.app)
        try:
            self.login(created,'seller3',SELLER_PASSWORD)
            self.assertEqual(created.get('/api/admin/users').status_code,403)
            self.assertEqual(created.post('/api/admin/users',headers=HEAD,json={
                'username':'seller4','password':SELLER_PASSWORD
            }).status_code,403)
        finally:
            created.close()

    def test_remove_or_renew_ozon_key_without_switching_selected_cabinet(self):
        target=self.connect(client_id='456')
        active=self.connect_wb()
        self.client.post('/api/accounts/select',headers=HEAD,json={'account_id':active['account_id']}).raise_for_status()
        removed=self.client.post('/api/disconnect',headers=HEAD,
                                 json={'account_id':target['account_id']})
        self.assertEqual(removed.status_code,200,removed.text)
        directory=self.client.get('/api/accounts').json()
        self.assertEqual(directory['active_account_id'],active['account_id'])
        self.assertFalse(next(a for a in directory['accounts'] if a['id']==target['account_id'])['connected'])

        restored=self.client.post('/api/connect',headers=HEAD,
                                  json={'client_id':'456','api_key':REPLACEMENT_OZON_TEST_KEY,'activate':False})
        self.assertEqual(restored.status_code,200,restored.text)
        self.assertEqual(restored.json()['account_id'],target['account_id'])
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],active['account_id'])

    def test_legacy_account_records_are_labeled_ozon_in_api(self):
        # A new marketplace selector must never silently reclassify or rewrite
        # existing Ozon IDs, keys, permissions, snapshots or active sessions.
        first=self.connect(client_id='123')
        # Simulate multiple accounts created before the single-cabinet rule.
        # Existing data stays intact; new connections cannot create duplicates.
        legacy_id=secrets.token_hex(16)
        with main.store.db() as c:
            c.execute('''INSERT INTO ozon_accounts
                (id,user_id,client_id,api_key_ciphertext,roles_json,connected,created_at,updated_at)
                SELECT ?,user_id,'456',api_key_ciphertext,roles_json,1,created_at,updated_at
                FROM ozon_accounts WHERE id=?''',(legacy_id,first['account_id']))
        second={'account_id':legacy_id}
        self.client.post('/api/accounts/select',headers=HEAD,json={'account_id':legacy_id}).raise_for_status()
        original_ids={first['account_id'],second['account_id']}
        me=self.client.get('/api/auth/me')
        self.assertEqual(me.status_code,200,me.text)
        self.assertEqual(me.json()['active_account_id'],second['account_id'])
        accounts=me.json()['accounts']
        self.assertEqual({row['id'] for row in accounts},original_ids)
        self.assertEqual({row['marketplace'] for row in accounts},{'ozon'})
        self.assertEqual({row['client_id'] for row in accounts},{'123','456'})
        self.assertTrue(all(row['connected'] for row in accounts))

        directory=self.client.get('/api/accounts')
        self.assertEqual(directory.status_code,200,directory.text)
        self.assertEqual({row['marketplace'] for row in directory.json()['accounts']},{'ozon'})

        selected=self.client.post('/api/accounts/select',headers=HEAD,
                                  json={'account_id':first['account_id']})
        self.assertEqual(selected.status_code,200,selected.text)
        self.assertEqual(self.client.get('/api/auth/me').json()['active_account_id'],first['account_id'])

        disconnected=self.client.post('/api/disconnect',headers=HEAD,json={})
        self.assertEqual(disconnected.status_code,200,disconnected.text)
        by_id={row['id']:row for row in self.client.get('/api/accounts').json()['accounts']}
        self.assertEqual(set(by_id),original_ids)
        self.assertEqual(by_id[first['account_id']]['marketplace'],'ozon')
        self.assertFalse(by_id[first['account_id']]['connected'])
        self.assertTrue(by_id[second['account_id']]['connected'])

    def test_only_one_connected_cabinet_per_marketplace_and_key_updates_remain_possible(self):
        ozon=self.connect()
        wb=self.connect_wb()
        r=self.client.post('/api/connect',headers=HEAD,json={'client_id':'456','api_key':OTHER_OZON_TEST_KEY})
        self.assertEqual(r.status_code,409,r.text)
        self.assertIn('один кабинет Ozon',r.json()['detail'])
        r=self.client.post('/api/wb/connect',headers=HEAD,json={'api_token':OTHER_SELLER_WB_TEST_TOKEN})
        self.assertEqual(r.status_code,409,r.text)
        self.assertIn('один кабинет ВБ',r.json()['detail'])
        self.assertEqual(self.connect(api_key=REPLACEMENT_OZON_TEST_KEY)['account_id'],ozon['account_id'])
        self.assertEqual(self.connect_wb(api_token=NEW_WB_TEST_TOKEN)['account_id'],wb['account_id'])
        connected=[a for a in self.client.get('/api/accounts').json()['accounts'] if a['connected']]
        self.assertEqual(len(connected),2)
        self.assertEqual({a['marketplace'] for a in connected},{'ozon','wb'})
        self.client.post('/api/disconnect',headers=HEAD,json={'account_id':ozon['account_id']}).raise_for_status()
        replacement=self.connect(client_id='456')
        self.assertNotEqual(replacement['account_id'],ozon['account_id'])
        self.client.post('/api/wb/disconnect',headers=HEAD,json={'account_id':wb['account_id']}).raise_for_status()
        replacement=self.connect_wb(client_id='another-seller',api_token=OTHER_SELLER_WB_TEST_TOKEN)
        self.assertNotEqual(replacement['account_id'],wb['account_id'])

    def test_disconnect_keeps_account_and_history_for_reconnect(self):
        account=self.connect()
        scope='account:'+account['account_id']
        main.store.save(scope,'inventory',{'products':[{'name':'persisted'}]})
        self.assertEqual(self.client.post('/api/disconnect',headers=HEAD,json={}).status_code,200)
        self.assertEqual(self.client.get('/api/auth/me').json()['accounts'][0]['connected'],False)
        self.assertEqual(self.client.post('/api/connect',headers=HEAD,json={
            'client_id':'123','api_key':REPLACEMENT_OZON_TEST_KEY
        }).status_code,200)
        self.assertEqual(main.store.latest(scope,'inventory')['products'][0]['name'],'persisted')

    def test_legacy_data_migrates_to_first_account_scope(self):
        with main.store.db() as c:
            c.execute('INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                      ('123','inventory','2026-01-01T00:00:00+00:00',json.dumps({'products':[{'name':'legacy'}]})))
        account=self.connect()
        scope='account:'+account['account_id']
        self.assertEqual(main.store.latest(scope,'inventory')['products'][0]['name'],'legacy')
        self.assertIsNone(main.store.latest('123','inventory'))
        with main.store.db() as c:
            row=c.execute('SELECT payload FROM snapshots WHERE client=?',(scope,)).fetchone()
        self.assertTrue(row[0].startswith('enc:v1:'))


    def test_legacy_database_import_is_atomic_encrypted_and_idempotent(self):
        account=self.connect(client_id='123')
        scope='account:'+account['account_id']
        now=datetime.now(timezone.utc).isoformat()
        main.store.save(scope,'inventory',{'products':[{'name':'new current snapshot'}]})

        source_path=Path(self.tmp.name)/'legacy.sqlite3'
        legacy=sqlite3.connect(source_path)
        legacy.executescript('''
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL,
                at TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE TABLE api_cache (
                client TEXT NOT NULL, namespace TEXT NOT NULL, cache_key TEXT NOT NULL,
                updated_at REAL NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(client,namespace,cache_key));
            CREATE TABLE digitization_periods (
                client TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL,
                updated_at TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(client,date_from,date_to));
            CREATE TABLE digitization_days (
                client TEXT NOT NULL, day TEXT NOT NULL, updated_at TEXT NOT NULL,
                payload TEXT NOT NULL, PRIMARY KEY(client,day));
        ''')
        old_at='2026-10-01T10:00:00+00:00'
        old_digitization={'since':'2026-10-01','to':'2026-10-01',
                          'effective_to':'2026-10-01','products':[],'postings':[]}
        legacy.execute('INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                       ('123','inventory',old_at,json.dumps({'products':[{'name':'old'}]})))
        legacy.execute('INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                       ('123','digitization',old_at,json.dumps(old_digitization)))
        legacy.execute('INSERT INTO api_cache VALUES (?,?,?,?,?)',
                       ('123','ozon_api','cache-a',100.0,json.dumps({'cached':'one'})))
        legacy.execute('INSERT INTO api_cache VALUES (?,?,?,?,?)',
                       ('123','ozon_api','cache-b',101.0,json.dumps({'cached':'two'})))
        legacy.execute('INSERT INTO digitization_periods VALUES (?,?,?,?,?)',
                       ('123','2026-10-01','2026-10-01',old_at,json.dumps(old_digitization)))
        legacy.execute('INSERT INTO digitization_days VALUES (?,?,?,?)',
                       ('123','2026-10-01',old_at,json.dumps(old_digitization)))
        legacy.commit()
        legacy.close()

        import hashlib
        original_hash=hashlib.sha256(source_path.read_bytes()).hexdigest()
        result=import_legacy_database(source_path,main.store,'admin')
        self.assertEqual(result['status'],'imported')
        self.assertEqual(result['source_client_id'],'123')
        self.assertEqual(result['imported_rows'],{
            'snapshots':2,'api_cache':2,'digitization_periods':1,'digitization_days':1
        })
        self.assertEqual(main.store.latest(scope,'inventory')['products'][0]['name'],
                         'new current snapshot')
        self.assertEqual(main.store.latest(scope,'digitization')['since'],'2026-10-01')
        self.assertEqual(main.store.cache_stats(scope,'ozon_api')['entries'],2)
        self.assertEqual(main.store.digitization_period_count(scope),1)
        self.assertEqual(main.store.digitization_coverage(scope)['days'],1)

        with main.store.db() as c:
            for table in ('snapshots','api_cache','digitization_periods','digitization_days'):
                payloads=[row[0] for row in c.execute(
                    f'SELECT payload FROM "{table}" WHERE client=?',(scope,)).fetchall()]
                self.assertTrue(payloads)
                self.assertTrue(all(value.startswith('enc:v1:') for value in payloads),table)

        second=import_legacy_database(source_path,main.store,'admin')
        self.assertEqual(second['status'],'already_imported')
        with main.store.db() as c:
            self.assertEqual(c.execute(
                'SELECT COUNT(*) FROM snapshots WHERE client=?',(scope,)).fetchone()[0],3)
        self.assertEqual(hashlib.sha256(source_path.read_bytes()).hexdigest(),original_hash)

        reopened=Store(Path(self.tmp.name)/'db.sqlite',encryption_key=main.ENCRYPTION_KEY)
        self.assertEqual(reopened.latest(scope,'inventory')['products'][0]['name'],
                         'new current snapshot')
        self.assertEqual(reopened.digitization_coverage(scope)['days'],1)

    def test_legacy_database_import_rejects_wrong_owner_without_writes(self):
        account=self.connect(client_id='123')
        source_path=Path(self.tmp.name)/'legacy-wrong-owner.sqlite3'
        legacy=sqlite3.connect(source_path)
        legacy.executescript('''
            CREATE TABLE snapshots (
                id INTEGER PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL,
                at TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE TABLE api_cache (
                client TEXT NOT NULL, namespace TEXT NOT NULL, cache_key TEXT NOT NULL,
                updated_at REAL NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(client,namespace,cache_key));
            CREATE TABLE digitization_periods (
                client TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL,
                updated_at TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(client,date_from,date_to));
            CREATE TABLE digitization_days (
                client TEXT NOT NULL, day TEXT NOT NULL, updated_at TEXT NOT NULL,
                payload TEXT NOT NULL, PRIMARY KEY(client,day));
        ''')
        legacy.execute('INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                       ('999','inventory','2026-10-01T00:00:00+00:00','{"products":[]}'))
        legacy.commit()
        legacy.close()
        with self.assertRaises(LegacyImportError):
            import_legacy_database(source_path,main.store,'admin')
        with main.store.db() as c:
            self.assertEqual(c.execute(
                'SELECT COUNT(*) FROM legacy_database_imports').fetchone()[0],0)
            self.assertEqual(c.execute(
                'SELECT COUNT(*) FROM snapshots WHERE client=?',
                ('account:'+account['account_id'],)).fetchone()[0],0)

    def test_expired_session_is_rejected(self):
        cookie=self.client.cookies.get('isk_session')
        digest=token_digest(cookie)
        with main.store.db() as c:
            c.execute('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',(time.time()-1,digest))
        self.assertEqual(self.client.get('/api/auth/me').status_code,401)

    def test_password_validation_does_not_echo_secret(self):
        secret='NeverEchoThisSecret-123'
        r=self.client.post('/api/connect',headers=HEAD,json={'client_id':'abc','api_key':secret})
        self.assertEqual(r.status_code,422)
        self.assertNotIn(secret,r.text)

    def test_product_costs_persist_per_account_and_import_only_missing_skus(self):
        first=self.connect(client_id='123')['account_id']
        self.client.post('/api/disconnect',headers=HEAD,json={'account_id':first}).raise_for_status()
        second=self.connect(client_id='456')['account_id']
        path=f'/api/accounts/{first}/product-costs'
        other_path=f'/api/accounts/{second}/product-costs'
        self.assertEqual(self.client.get(path).json(),{'costs':{}})
        self.assertEqual(self.client.put(path+'/100',headers=HEAD,json={'cost':0}).status_code,200)
        legacy={'costs':{'100':{'cost':50},'101':{'cost':15,'fulfillment':5,'vat':2,'own_stock':3}}}
        imported=self.client.post(path+'/import',headers=HEAD,json=legacy)
        self.assertEqual(imported.status_code,200,imported.text)
        self.assertEqual(imported.json()['costs']['100']['cost'],0)
        row=self.client.put(path+'/101',headers=HEAD,json={'cost':17.5})
        self.assertEqual(row.json(),{'cost':17.5,'fulfillment':5,'vat':2,'own_stock':3})
        self.assertEqual(self.client.put(path+'/101',headers=HEAD,json={'cost':-1}).status_code,422)
        self.assertEqual(self.client.put(path+'/101',headers=HEAD,json={'cost':None}).status_code,200)
        self.assertEqual(self.client.post(path+'/import',headers=HEAD,json=legacy).json()['costs']['101']['cost'],None)
        self.assertEqual(self.client.get(other_path).json(),{'costs':{}})

        main.store=Store(Path(self.tmp.name)/'db.sqlite',encryption_key=main.ENCRYPTION_KEY)
        self.assertEqual(self.client.get(path).json()['costs']['101'],{'cost':None,'fulfillment':5,'vat':2,'own_stock':3})
        main.store.create_user('other-costs',hash_password(ADMIN_PASSWORD),'user')
        with TestClient(main.app) as other:
            self.login(other,'other-costs',ADMIN_PASSWORD)
            self.assertEqual(other.get(path).status_code,404)
            self.assertEqual(other.put(path+'/100',headers=HEAD,json={'cost':100}).status_code,404)

    def test_sync_and_replenishment_use_account_scope(self):
        account=self.connect()
        scope='account:'+account['account_id']
        self.assertEqual(self.client.post('/api/sync',headers=HEAD,json={}).status_code,200)
        self.assertIsNone(self.wait()['job']['error'])
        data=self.client.get('/api/inventory').json()
        self.assertEqual(data['summary']['available'],10)
        main.store.save(scope,'history',{'since':'2020-01-01T00:00:00+03:00',
            'to':'2030-01-01T00:00:00+03:00','warehouse_attribution':True,'postings':[]})
        r=self.client.post('/api/replenishment',headers=HEAD,json={'window':14})
        self.assertEqual(r.status_code,200,r.text)
        item=r.json()['items'][0]
        self.assertEqual(item['total']['analysis_days'],0)
        self.assertIsNone(item['total']['rate'])
        self.assertEqual(item['analysis_basis'],'stock')

    def test_account_sync_updates_inventory_and_recent_history(self):
        account=self.connect()
        scope='account:'+account['account_id']
        now=datetime.now(timezone.utc).isoformat()
        sources={scheme:{'ok':True,'last_success_at':now} for scheme in ('fbo','fbs')}
        main.store.save(scope,'history',{'sources':sources,'postings':[]})

        with patch.object(FakeOzon,'postings',autospec=True,return_value={
            'postings':[],'sources':sources,
        }) as postings, patch.object(FakeOzon,'daily_sales',create=True) as orders:
            self.assertEqual(self.client.post('/api/account/sync',headers=HEAD,json={}).status_code,200)
            self.assertIsNone(self.wait()['job']['error'])
        self.assertEqual(postings.call_args.args[1],2)
        orders.assert_not_called()
        self.assertEqual(self.client.get('/api/inventory').json()['summary']['available'],10)

    def test_chart_uses_saved_days_and_throttles_current_day_refresh(self):
        from datetime import timedelta

        account=self.connect()
        scope='account:'+account['account_id']
        first,today=main.sales_chart_period(14)
        gap=first+timedelta(days=2)
        yesterday=today-timedelta(days=1)
        delivered={'FBS':{'ok':True,'postings':[]}}
        current_check=datetime.now(timezone.utc)
        main.store.save(scope,'sales_analytics',{
            'date_to':today.isoformat(),
            'orders_checked_at':current_check.isoformat(),
            'orders_live_day':today.isoformat(),
            'rows':[{'date':(first+timedelta(days=i)).isoformat(),'ordered_units':7}
                    for i in range(15) if first+timedelta(days=i)!=gap],
            'by_sku':[],
            'delivery_days':{yesterday.isoformat():delivered},
        })

        def daily_sales(start,end,progress):
            return {'rows':[{'date':(start+timedelta(days=i)).isoformat(),'ordered_units':3}
                            for i in range((end-start).days+1)],'by_sku':[]}

        def refresh(backfill):
            return self.client.post('/api/sales/sync',headers=HEAD,json={'days':14,'backfill':backfill}).json()

        with patch.object(FakeOzon,'daily_sales',create=True,side_effect=daily_sales) as orders, \
                patch.object(FakeOzon,'current_day_orders',create=True,return_value=(
                    {'date':today.isoformat(),'ordered_units':3},[],
                )) as live, \
                patch.object(main,'delivered_snapshot',return_value={}) as deliveries, \
                patch.object(main,'download_digitization_day') as finance:
            self.assertFalse(refresh(False)['started'])
            self.assertTrue(refresh(True)['started'])
            self.assertIsNone(self.wait()['job']['error'])
            self.assertEqual(orders.call_args.args[:2],(gap,gap))
            orders.assert_called_once()
            deliveries.assert_called_once()
            self.assertFalse(refresh(True)['started'])
            self.assertFalse(refresh(False)['started'])

            data=main.store.latest(scope,'sales_analytics')
            data['orders_checked_at']=(current_check-timedelta(minutes=10)).isoformat()
            main.store.save(scope,'sales_analytics',data)
            self.assertTrue(refresh(False)['started'])
            self.assertIsNone(self.wait()['job']['error'])
            orders.assert_called_once()
            live.assert_called_once()
            self.assertEqual(live.call_args.args[0],today)
            self.assertFalse(refresh(False)['started'])
            deliveries.assert_called_once()
            finance.assert_not_called()
        data=main.store.latest(scope,'sales_analytics')
        self.assertEqual(data['delivery_days'][yesterday.isoformat()],delivered)
        self.assertEqual(data['rows'][0]['ordered_units'],7)
        self.assertEqual(data['rows'][-1]['ordered_units'],3)

    def test_sales_refresh_shares_one_snapshot_with_shipment_history(self):
        # The live graph and shipment counts must use the same Ozon response,
        # and a sales job also updates the /api/history endpoint.
        from datetime import timedelta

        account=self.connect()
        scope='account:'+account['account_id']
        first,today=main.sales_chart_period(14)
        snapshot={
            'since':(today-timedelta(days=16)).isoformat()+'T00:00:00+03:00',
            'to':today.isoformat()+'T23:59:59+03:00',
            'sources':{'fbo':{'ok':True},'fbs':{'ok':True}},
            'errors':[],
            'postings':[
                {'number':'one','scheme':'FBO','status':'delivered',
                 'created_at':today.isoformat()+'T09:00:00+03:00',
                 'products':[{'sku':'100','offer_id':'A','quantity':2}]},
                {'number':'two','scheme':'FBS','status':'cancelled',
                 'created_at':today.isoformat()+'T10:00:00+03:00',
                 'products':[{'sku':'100','offer_id':'A','quantity':1}]}
            ]
        }
        def from_snapshot(api, day, progress, history=None):
            self.assertIs(history,snapshot,'graph and history must use the same fetched snapshot')
            self.assertEqual(day,today)
            return ({'date':today.isoformat(),'ordered_units':3,
                     'ordered_revenue':532},[
                {'date':today.isoformat(),'sku':'100','ordered_units':3,'ordered_revenue':532}
            ])

        with patch.object(FakeOzon,'postings',autospec=True,return_value=snapshot) as postings, \
             patch.object(FakeOzon,'current_day_orders',create=True,new=from_snapshot):
            started=self.client.post('/api/sales/sync',headers=HEAD,
                                     json={'days':14,'backfill':False})
            self.assertEqual(started.status_code,200,started.text)
            self.assertTrue(started.json()['started'])
            self.assertIsNone(self.wait()['job']['error'])
            postings.assert_called_once()
            self.assertEqual(postings.call_args.args[1],16)

        history=self.client.get('/api/history').json()
        self.assertEqual(len(history['postings']),2)
        self.assertEqual(sum(p['products'][0]['quantity'] for p in history['postings']),3)
        orders=self.client.get('/api/sales').json()
        self.assertEqual(orders['rows'][-1]['ordered_units'],3)
        self.assertEqual(main.store.latest(scope,'history')['postings'][0]['status'],'cancelled')

    def test_digitization_downloads_yesterday_at_eight_and_manual_history_once(self):
        from datetime import timedelta

        account=self.connect()
        scope='account:'+account['account_id']
        now=datetime.now(main.MOSCOW_TZ)
        yesterday=now.date()-timedelta(days=1)
        older=yesterday-timedelta(days=1)
        at_eight=now.replace(hour=8,minute=0,second=0,microsecond=0)
        body={'date_from':older.isoformat(),'date_to':yesterday.isoformat(),'refresh':True}
        with patch.object(FakeOzon,'_as_date',create=True,side_effect=lambda day: day), \
                patch.object(FakeOzon,'_closed_last_day',create=True,side_effect=lambda day: (day,False)), \
                patch.object(main,'download_digitization_day',return_value={}) as download:
            main.schedule_morning_digitization(at_eight-timedelta(seconds=1))
            download.assert_not_called()

            # Simulate an early manual request before the 08:00 Moscow cutoff.
            # After 08:00, manual sync is intentionally allowed to retry yesterday.
            with patch.object(main,'manual_digitization_latest_day',return_value=older):
                self.assertEqual(self.client.post('/api/digitization/sync',headers=HEAD,json=body).status_code,200)
                self.assertIsNone(self.wait()['job']['error'])
            self.assertEqual([call.args[1] for call in download.call_args_list],[older])

            main.runtime_accounts.clear()
            main.schedule_morning_digitization(at_eight)
            self.assertIsNone(self.wait()['job']['error'])
            self.assertEqual([call.args[1] for call in download.call_args_list],[older,yesterday])

            main.schedule_morning_digitization(at_eight+timedelta(minutes=1))
            self.assertEqual(self.client.post('/api/digitization/sync',headers=HEAD,json=body).status_code,200)
            self.assertIsNone(self.wait()['job']['error'])
            self.assertEqual(download.call_count,2)
        self.assertEqual(main.store.digitization_missing_days(scope,older.isoformat(),yesterday.isoformat()),[])

    def test_ozon_waiting_is_a_normal_running_job_with_retry_deadline(self):
        # An active 429 wait is a calm running state, not a failed job.
        from contextlib import contextmanager
        from datetime import timedelta
        import threading

        self.connect()
        day=datetime.now(main.MOSCOW_TZ).date()-timedelta(days=3)
        entered=threading.Event()
        release=threading.Event()

        @contextmanager
        def recovery(api,progress,on_wait=None,on_resume=None):
            api.on_wait=on_wait
            api.on_resume=on_resume
            yield

        def download(api, day_value, progress):
            api.on_wait(1562)
            progress('Ozon временно ограничил частоту запросов. Загрузка продолжится автоматически.')
            entered.set()
            if not release.wait(timeout=5):
                raise RuntimeError('Timed out waiting for test release')
            api.on_resume()
            progress('Ограничение Ozon снято, продолжаем загрузку…')
            return {}

        with patch.object(FakeOzon,'_as_date',create=True,side_effect=lambda value:value), \
             patch.object(FakeOzon,'_closed_last_day',create=True,side_effect=lambda value:(value,False)), \
             patch.object(FakeOzon,'auto_retry_429',create=True,new=recovery), \
             patch.object(main,'download_digitization_day',side_effect=download):
            try:
                response=self.client.post('/api/digitization/sync',headers=HEAD,json={
                    'date_from':day.isoformat(),'date_to':day.isoformat()
                })
                self.assertEqual(response.status_code,200,response.text)
                self.assertTrue(entered.wait(timeout=5))
                job=self.client.get('/api/state').json()['job']
                self.assertTrue(job['running'])
                self.assertEqual(job['kind'],'digitization')
                self.assertIsNone(job['error'])
                self.assertNotIn('429',job['message'])
                self.assertIsNotNone(job['retry_at'])
                delay=(datetime.fromisoformat(job['retry_at'])-datetime.now(timezone.utc)).total_seconds()
                self.assertGreater(delay,1500)
            finally:
                release.set()
            result=self.wait()['job']
            self.assertFalse(result['running'])
            self.assertIsNone(result['retry_at'])
            self.assertIsNone(result['error'])

    def test_failed_morning_digitization_is_not_retried_that_day(self):
        from datetime import timedelta

        self.connect()
        at_eight=datetime.now(main.MOSCOW_TZ).replace(hour=8,minute=0,second=0,microsecond=0)
        with patch.object(FakeOzon,'_as_date',create=True,side_effect=lambda day: day), \
                patch.object(FakeOzon,'_closed_last_day',create=True,side_effect=lambda day: (day,False)), \
                patch.object(main,'download_digitization_day',side_effect=ApiError('Ozon недоступен')) as download:
            main.schedule_morning_digitization(at_eight)
            self.assertEqual(self.wait()['job']['error'],'Ozon недоступен')
            main.runtime_accounts.clear()
            main.schedule_morning_digitization(at_eight+timedelta(minutes=1))
            download.assert_called_once()

    def test_login_attempts_are_rate_limited(self):
        bad=TestClient(main.app)
        try:
            for _ in range(8):
                r=bad.post('/api/auth/login',headers=HEAD,json={'username':'missing','password':WRONG_PASSWORD})
                self.assertEqual(r.status_code,401)
            r=bad.post('/api/auth/login',headers=HEAD,json={'username':'missing','password':WRONG_PASSWORD})
            self.assertEqual(r.status_code,429)
        finally:
            bad.close()


if __name__=='__main__':
    unittest.main()
