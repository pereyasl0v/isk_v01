"""Product-card notes, encrypted documents, and account isolation."""
import base64
import os
import tempfile
import unittest
from pathlib import Path
from urllib.parse import quote
from unittest.mock import patch

os.environ.setdefault(
    "ISK_ENCRYPTION_KEY",
    base64.urlsafe_b64encode(b"isk-test-key-32-bytes-0123456789").decode("ascii"),
)
from fastapi.testclient import TestClient
from backend import main
from backend.security import hash_password
from backend.storage import Store

ORIGIN = {"Origin": "http://127.0.0.1:8000"}
ADMIN_PASS = "TestAdminPassword2026!"
SELLER_PASS = "TestSellerPassword2026!"


class FakeOzon:
    def __init__(self, client_id, api_key, **kwargs):
        self.client_id = client_id

    def roles(self):
        return {"roles": [{"name": "Read only"}], "expires_at": "2027-02-01T00:00:00Z"}


class ProductDocumentsApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        main.store = Store(Path(self.temp.name) / "db.sqlite", encryption_key=main.ENCRYPTION_KEY)
        main.runtime_accounts.clear()
        main.store.create_user("admin", hash_password(ADMIN_PASS), role="admin")
        self.mock = patch.object(main, "Ozon", FakeOzon)
        self.mock.start()
        self.client = TestClient(main.app)
        self.login(self.client, "admin", ADMIN_PASS)
        self.account = self.connect(self.client, "123")
        self.scope = "account:" + self.account["account_id"]
        main.store.save(self.scope, "inventory", {
            "products": [{"id": 1, "sku": 100, "offer_id": "A", "name": "Пробный товар"}],
            "stocks": [], "analytics": [],
        })

    def tearDown(self):
        self.client.close()
        self.mock.stop()
        self.temp.cleanup()

    def login(self, client, username, password):
        response = client.post(
            "/api/auth/login", json={"username": username, "password": password}, headers=ORIGIN
        )
        self.assertEqual(response.status_code, 200, response.text)

    def connect(self, client, client_id):
        response = client.post(
            "/api/connect",
            json={"client_id": client_id, "api_key": "test-secret-key-abcdefghijkl"},
            headers=ORIGIN,
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def upload(self, client, name, data, path="/api/products/1/documents"):
        return client.post(
            path, content=data,
            headers={
                **ORIGIN,
                "Content-Type": "application/octet-stream",
                "X-File-Name": quote(name, safe=""),
            },
        )

    def test_catalog_accepts_only_two_free_listings(self):
        def snapshot(ids):
            main.store.save(self.scope, 'inventory', {
                'products':[{'id':i,'sku':i+10,'name':str(i)} for i in ids]})
        url = '/api/catalog?date_from=2025-01-01&date_to=2025-01-01'
        def read():
            return {int(r['id']):r for r in self.client.get(url).json()['cards']}
        snapshot([1,2,3])
        cards = read()
        def merge(revision, first, *others):
            return self.client.post('/api/catalog', headers=ORIGIN, json={
                'revision':revision, 'action':'merge', 'key':cards[first]['key'],
                'targets':[cards[i]['key'] for i in others], 'name':'Пара'})
        self.assertEqual(merge(0,1,2,3).status_code,422)
        self.assertEqual(merge(0,1,1).status_code,422)
        merge(0,1,2).raise_for_status()
        self.assertEqual(merge(1,1,3).status_code,409)
        self.assertEqual(merge(1,3,2).status_code,409)
        snapshot([1,3])
        self.assertTrue(read()[1]['linked'])
        self.assertEqual(merge(1,3,1).status_code,409)
        snapshot([1,2,3])
        self.client.post('/api/catalog', headers=ORIGIN, json={
            'revision':1,'action':'detach','key':cards[1]['key']}).raise_for_status()
        self.assertFalse(any(c['linked'] for c in read().values()))
        merge(2,2,3).raise_for_status()
        self.assertEqual(read()[2]['group'],read()[3]['group'])

    def test_shared_catalog_keeps_sources_separate_and_links_persistent(self):
        from backend.security import encrypt_wb_token
        user = self.client.get('/api/auth/me').json()['user']['id']
        wb = main.store.upsert_wb_account(user, 'WB', encrypt_wb_token('token', main.ENCRYPTION_KEY),
                                          seller_sid='wb-test-seller')['id']
        scope = 'wb:' + wb
        main.store.save(scope, 'wb_stocks', {
            'catalog': [{'id': '1', 'name': 'Пробный товар'}],
            'rows': [{'nmId': '1', 'quantity': 7, 'model': 'FBW'},
                     {'nmId': '1', 'quantity': 20, 'model': 'FBS'}]})
        days = ['2025-01-01', '2025-01-02', '2025-01-03']
        url = '/api/catalog?date_from='+days[0]+'&date_to='+days[2]
        main.store.save(scope, 'wb_activity', {'days': [{'date': day} for day in days[:2]],
            'by_item': [{'date': day, 'nmId': '1', 'orders': 4, 'sales': 3, 'returns': 1}
                        for day in days[:2]]})
        main.store.save_digitization_day(scope, days[0], {'reports': [{'detail': True}],
            'items': [{'nmId': '1', 'quantity': 2}, {'nmId': '1', 'quantity': -1}]})
        main.store.save_digitization_day(self.scope, days[0], {
            'accrual_rows': [{'type_name':'SaleCommission','sku':100,'seller_price':50,
                              'amount':-20,'quantity':3}]})
        main.store.save(self.scope, 'sales_analytics', {'rows':[{'date':days[0],'ordered_units':7}],
            'by_sku':[{'date':days[0],'sku':'100','ordered_units':7}]})
        path = '/api/catalog/'+wb+'/products/1'
        self.client.put(path+'/details', headers=ORIGIN, json={'description':'WB only'}).raise_for_status()
        doc = self.upload(self.client, 'test.pdf', b'WB file', path+'/documents').json()['id']
        self.assertEqual(self.client.get('/api/products/1/details').json()['description'], '')
        rows = {r['market']:r for r in self.client.get(url).json()['cards']}
        a,b = rows['ozon'], rows['wb']
        self.assertNotEqual(a['group'], b['group'])
        self.assertEqual(a['sales'], [3,None,None])
        self.assertEqual(a['orders'], [7,None,None])
        self.assertEqual(b['sales'], [1,2,None])
        self.assertEqual((b['stock'], b['seller']), (7,20))
        oz = '/api/catalog/'+self.account['account_id']+'/products/1'
        self.client.put(oz+'/details', headers=ORIGIN, json={'description':'Ozon only'}).raise_for_status()
        oz_doc = self.upload(self.client, 'test.pdf', b'Ozon file', oz+'/documents').json()['id']
        change = {'revision':0,'action':'merge','key':a['key'],'targets':[b['key']],'name':'Набор'}
        self.client.post('/api/catalog', headers=ORIGIN, json=change).raise_for_status()
        self.assertEqual(self.client.post('/api/catalog', headers=ORIGIN, json=change).status_code,409)
        main.store = Store(main.store.path, encryption_key=main.ENCRYPTION_KEY)
        merged = self.client.get(url).json()['cards']
        self.assertEqual(len({r['group'] for r in merged}),1)
        self.assertEqual({r['title'] for r in merged},{'Набор'})
        details = self.client.get(path+'/details').json()
        self.assertEqual(details, self.client.get(oz+'/details').json())
        self.assertEqual(details['description'], 'Ozon only\n\nWB only')
        self.assertEqual(len(details['documents']), 2)
        self.assertEqual(self.client.get(path+'/documents/'+oz_doc).content, b'Ozon file')
        self.assertEqual(self.client.get(oz+'/documents/'+doc).content, b'WB file')
        self.client.put(path+'/details', headers=ORIGIN, json={'description':'Общее'}).raise_for_status()
        self.assertEqual(self.client.get(oz+'/details').json()['description'], 'Общее')
        shared = self.upload(self.client, 'new.pdf', b'Shared', path+'/documents').json()['id']
        self.assertEqual(self.client.get(oz+'/documents/'+shared).content, b'Shared')
        self.client.delete(oz+'/documents/'+shared, headers=ORIGIN).raise_for_status()
        self.assertEqual(self.client.get(path+'/documents/'+shared).status_code, 404)
        self.client.post('/api/catalog', headers=ORIGIN, json={
            'revision':1,'action':'detach','key':b['key']}).raise_for_status()
        self.assertEqual(len({r['group'] for r in self.client.get(url).json()['cards']}), 2)
        self.assertEqual(self.client.get(path+'/details').json()['description'],'WB only')
        self.assertEqual(self.client.get(path+'/documents/'+doc).content,b'WB file')
        main.store.create_user('other',hash_password(SELLER_PASS))
        with TestClient(main.app) as other:
            self.login(other,'other',SELLER_PASS)
            self.assertEqual(other.get(url).json()['cards'],[])
            self.assertEqual(other.get(path+'/details').status_code,404)
            self.assertEqual(other.post('/api/catalog',headers=ORIGIN,json=change).status_code,404)

    def test_wb_catalogue_notes_and_files_are_separate_from_same_ozon_id(self):
        from backend.security import encrypt_wb_token
        self.client.put('/api/products/1/details', headers=ORIGIN, json={'description':'Ozon only'}).raise_for_status()
        auth = self.client.get('/api/auth/me').json()
        account = main.store.upsert_wb_account(auth['user']['id'], 'WB',
            encrypt_wb_token('test-token', main.ENCRYPTION_KEY), seller_sid='wb-test-seller')
        scope = 'wb:' + account['id']
        main.store.save(scope, 'wb_stocks', {'catalog':[{'id':'1','name':'WB товар'},{'id':'2','name':'Без остатков'}], 'rows':[]})
        self.client.post('/api/accounts/select', headers=ORIGIN, json={'account_id':account['id']}).raise_for_status()
        self.assertEqual(self.client.get('/api/products/1/details').json()['description'], '')
        self.client.put('/api/products/1/details', headers=ORIGIN, json={'description':'WB only'}).raise_for_status()
        doc = self.upload(self.client, 'certificate.pdf', b'WB certificate').json()
        download = '/api/products/1/documents/' + doc['id']
        self.assertEqual(self.client.get(download).content, b'WB certificate')
        self.assertEqual(self.client.get('/api/products/2/details').status_code, 200)
        self.assertEqual(self.client.get('/api/products/3/details').status_code, 404)
        self.client.post('/api/accounts/select', headers=ORIGIN, json={'account_id':self.account['account_id']}).raise_for_status()
        self.assertEqual(self.client.get('/api/products/1/details').json()['description'], 'Ozon only')
        self.assertEqual(self.client.get(download).status_code, 404)

    def test_analytics_dump_contains_only_selected_inclusive_dates_and_account(self):
        import io
        import json
        import sqlite3
        import zipfile
        main.store.save(self.scope, 'history', {'postings':[{'id':'OUTSIDE_HISTORY'}]})
        main.store.cache_put(self.scope, 'ozon_api', 'finance', {'marker':'OUTSIDE_CACHE'})
        main.store.save_digitization_days(self.scope, [
            ('2026-11-30', {'marker':'BEFORE_PERIOD','sku':'99'}),
            ('2026-12-01', {'operations':[{'sku':'100','amount':20}]}),
            ('2026-12-02', {'operations':[{'sku':'101','amount':21}]}),
            ('2026-12-03', {'marker':'AFTER_PERIOD','sku':'102'})])
        main.store.save_digitization_days('account:someone-else', [('2026-12-01', {'marker':'OTHER_ACCOUNT'})])
        for sku in ('99','100','101','102'):
            main.store.save_digitization_product_cost(self.account['account_id'], sku, 15)
        with main.store.db() as db:
            for first,last,marker in [('2026-12-01','2026-12-02','IN_PERIOD'),('2026-11-30','2026-12-02','WIDE_PERIOD')]:
                db.execute('INSERT INTO digitization_periods VALUES(?,?,?,?,?)', (self.scope,first,last,'now',main.store._encode_payload({'marker':marker})))
        response = self.client.post('/api/accounts/'+self.account['account_id']+'/analytics-export', headers=ORIGIN,
            json={'date_from':'2026-12-01','date_to':'2026-12-02','finance_settings':{'taxRate':6,'operationalExpenses':100}})
        self.assertEqual(response.status_code, 200)
        self.assertIn('2026-12-01_2026-12-02.zip', response.headers['content-disposition'])
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            manifest = json.loads(archive.read('manifest.json'))
            self.assertEqual(manifest['history'], 'selected_period')
            self.assertEqual(json.loads(archive.read('ui-context.json'))['finance_settings'], {'taxRate': 6})
            self.assertEqual(manifest['date_from'], '2026-12-01')
            self.assertEqual(manifest['tables']['digitization_days'], 2)
            self.assertEqual(manifest['tables']['digitization_periods'], 1)
            self.assertEqual(manifest['tables']['digitization_product_costs'], 2)
            self.assertEqual(manifest['daily_coverage']['missing_days'], [])
            raw = b'\n'.join(archive.read(name) for name in archive.namelist())
            for marker in (b'BEFORE_PERIOD', b'AFTER_PERIOD', b'OTHER_ACCOUNT', b'WIDE_PERIOD', b'OUTSIDE_HISTORY', b'OUTSIDE_CACHE', b'api_key_ciphertext', b'password_hash'):
                self.assertNotIn(marker, raw)
            dump_path = Path(self.temp.name) / 'export.sqlite3'
            dump_path.write_bytes(archive.read('database.sqlite3'))
            with sqlite3.connect(dump_path) as db:
                self.assertEqual([r[0] for r in db.execute('SELECT day FROM digitization_days ORDER BY day')], ['2026-12-01','2026-12-02'])
                self.assertEqual([r[0] for r in db.execute('SELECT sku FROM digitization_product_costs ORDER BY sku')], ['100','101'])
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
                tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                self.assertEqual(tables, {'digitization_days','digitization_periods','digitization_product_costs','export_context'})

    def test_wb_dump_limits_daily_facts_costs_excludes_expenses_and_checks_ownership(self):
        import io
        import json
        import zipfile
        from backend.security import encrypt_wb_token
        auth = self.client.get('/api/auth/me').json()
        account = main.store.upsert_wb_account(auth['user']['id'], 'WB',
            encrypt_wb_token('test-token', main.ENCRYPTION_KEY), seller_sid='wb-test-seller')
        main.store.save_digitization_days('wb:'+account['id'], [
            ('2026-12-01', {'items':[{'nmId':'99','size':'0','barcode':'123'}]}),
            ('2026-12-02', {'marker':'AFTER_WB','items':[{'nmId':'77','size':'0','barcode':'456'}]})])
        for key in ('cost:99|0|123', 'cost:77|0|456', 'expense:2026-12-01', 'expense:2026-12-02', 'tax_rate'):
            main.store.save_wb_finance_input(account['id'], key, 15)
        body = {'date_from':'2026-12-01','date_to':'2026-12-01'}
        response = self.client.post('/api/accounts/'+account['id']+'/analytics-export', headers=ORIGIN, json=body)
        self.assertEqual(response.status_code, 200)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            self.assertEqual(json.loads(archive.read('manifest.json'))['tables']['wb_finance_inputs'], 2)
            self.assertNotIn(b'AFTER_WB', archive.read('digitization_days.jsonl'))
            inputs = [json.loads(row)['input_key'] for row in archive.read('wb_finance_inputs.jsonl').splitlines()]
            self.assertEqual(set(inputs), {'cost:99|0|123','tax_rate'})
        seller = main.store.create_user('export-other', hash_password(SELLER_PASS), role='user')
        foreign = main.store.upsert_wb_account(seller['id'], 'FOREIGN',
            encrypt_wb_token('foreign-token', main.ENCRYPTION_KEY), seller_sid='foreign-seller')
        self.assertEqual(self.client.post('/api/accounts/'+foreign['id']+'/analytics-export', headers=ORIGIN,json=body).status_code,404)
        anonymous = TestClient(main.app)
        try:
            self.assertEqual(anonymous.post('/api/accounts/'+account['id']+'/analytics-export',headers=ORIGIN,json=body).status_code,401)
        finally:
            anonymous.close()

    def test_dump_large_unrelated_table_is_not_copied_for_either_marketplace(self):
        import io
        import zipfile
        from backend import analytics_export
        from backend.security import encrypt_wb_token

        auth = self.client.get('/api/auth/me').json()
        wb = main.store.upsert_wb_account(auth['user']['id'], 'WB',
            encrypt_wb_token('test-token', main.ENCRYPTION_KEY), seller_sid='wb-large')
        with main.store.db() as db:
            db.execute('CREATE TABLE unrelated (data BLOB)')
            db.execute('INSERT INTO unrelated VALUES (zeroblob(65 * 1024 * 1024))')
        root = Path(self.temp.name).resolve()
        self.assertGreater(Path(main.store.path).stat().st_size, 64 * 1024 * 1024)
        snapshot = analytics_export.snapshot_selection

        def check_snapshot(database, destination, selections):
            snapshot(database, destination, selections)
            self.assertEqual(Path(destination).parent.parent, root)
            self.assertLess(Path(destination).stat().st_size, 1024 * 1024)

        body = {'date_from':'2026-12-01', 'date_to':'2026-12-01'}
        for account, scope in [(self.account['account_id'], self.scope), (wb['id'], 'wb:'+wb['id'])]:
            main.store.save_digitization_days(scope, [('2026-12-01', {'marker':'SELECTED'})])
            with patch.object(analytics_export, 'snapshot_selection', side_effect=check_snapshot) as copy:
                response = self.client.post('/api/accounts/'+account+'/analytics-export', headers=ORIGIN, json=body)
            self.assertEqual(response.status_code, 200)
            copy.assert_called_once()
            with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                self.assertIn(b'SELECTED', archive.read('digitization_days.jsonl'))
                self.assertIsNone(archive.testzip())
            self.assertFalse(list(root.glob('isk-analytics-*')))

    def test_dump_disk_full_returns_safe_detail_and_cleans_up(self):
        import errno
        path = '/api/accounts/'+self.account['account_id']+'/analytics-export'
        body = {'date_from':'2026-12-01', 'date_to':'2026-12-01'}
        with patch('backend.analytics_export.snapshot_selection', side_effect=OSError(errno.ENOSPC, 'private-path')):
            with self.assertLogs('backend.analytics_export', level='ERROR') as logs:
                response = self.client.post(path, headers=ORIGIN, json=body)
        self.assertEqual(response.status_code, 507)
        self.assertIn('недостаточно места', response.json()['detail'])
        self.assertNotIn('private-path', response.text + str(logs.output))
        self.assertFalse(list(Path(self.temp.name).glob('isk-analytics-*')))

    def test_analytics_dump_requires_dates_and_rejects_reversed_period(self):
        path = '/api/accounts/'+self.account['account_id']+'/analytics-export'
        self.assertEqual(self.client.post(path, headers=ORIGIN, json={}).status_code, 422)
        self.assertEqual(self.client.post(path, headers=ORIGIN, json={'date_from':'2026-12-02','date_to':'2026-12-01'}).status_code, 422)

    def test_note_and_file_survive_restart_and_are_encrypted(self):
        self.assertEqual(
            self.client.get("/api/products/1/details").json(),
            {"description": "", "documents": []},
        )
        note = "Сертификат ГОСТ, партия № 135."
        saved = self.client.put(
            "/api/products/1/details", headers=ORIGIN, json={"description": note}
        )
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertTrue(saved.json()["saved"])
        binary = b"%PDF-1.7\nTEST PRIVATE CERTIFICATE CONTENT\n%%EOF"
        response = self.upload(self.client, "Сертификат.pdf", binary)
        self.assertEqual(response.status_code, 201, response.text)
        doc = response.json()
        self.assertEqual(doc["name"], "Сертификат.pdf")
        self.assertEqual(doc["size"], len(binary))
        with main.store.db() as db:
            saved_doc = db.execute(
                "SELECT ciphertext FROM product_documents WHERE id=?", (doc["id"],)
            ).fetchone()[0]
            saved_notes = db.execute(
                "SELECT payload FROM product_notes WHERE product_id='1'"
            ).fetchone()[0]
        self.assertNotIn(binary, saved_doc)
        self.assertNotIn(b"TEST PRIVATE", saved_doc)
        self.assertTrue(saved_notes.startswith("enc:v1:"))
        self.assertNotIn(note, saved_notes)

        # Database storage remains readable across Store and process recreation.
        main.store = Store(Path(self.temp.name) / "db.sqlite", encryption_key=main.ENCRYPTION_KEY)
        main.runtime_accounts.clear()
        details = self.client.get("/api/products/1/details")
        self.assertEqual(details.status_code, 200, details.text)
        self.assertEqual(details.json()["description"], note)
        self.assertEqual(len(details.json()["documents"]), 1)
        downloaded = self.client.get("/api/products/1/documents/" + doc["id"])
        self.assertEqual(downloaded.status_code, 200, downloaded.text)
        self.assertEqual(downloaded.content, binary)
        self.assertIn("attachment;", downloaded.headers["content-disposition"])
        self.assertEqual(downloaded.headers["content-type"], "application/octet-stream")
        deleted = self.client.delete(
            "/api/products/1/documents/" + doc["id"], headers=ORIGIN
        )
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertEqual(self.client.get("/api/products/1/details").json()["documents"], [])
        self.assertEqual(
            self.client.get("/api/products/1/documents/" + doc["id"]).status_code, 404
        )

    def test_account_isolation_and_missing_products(self):
        doc = self.upload(self.client, "private.pdf", b"%PDF-private").json()
        main.store.create_user("seller", hash_password(SELLER_PASS), role="user")
        other = TestClient(main.app)
        try:
            self.login(other, "seller", SELLER_PASS)
            second = self.connect(other, "123")
            scope2 = "account:" + second["account_id"]
            main.store.save(scope2, "inventory", {
                "products": [{"id": 1, "sku": 100, "offer_id": "A", "name": "Same id"}],
                "stocks": [], "analytics": [],
            })
            details = other.get("/api/products/1/details")
            self.assertEqual(details.status_code, 200, details.text)
            self.assertEqual(details.json()["documents"], [])
            self.assertEqual(
                other.get("/api/products/1/documents/" + doc["id"]).status_code, 404
            )
            self.assertEqual(
                other.delete("/api/products/1/documents/" + doc["id"], headers=ORIGIN).status_code,
                404,
            )
            self.assertEqual(other.get("/api/products/9/details").status_code, 404)
        finally:
            other.close()

    def test_validation_auth_and_csrf(self):
        unauthenticated = TestClient(main.app)
        try:
            self.assertEqual(
                unauthenticated.get("/api/products/1/details").status_code, 401
            )
            self.assertEqual(
                self.upload(unauthenticated, "secret.pdf", b"secret").status_code, 401
            )
        finally:
            unauthenticated.close()

        self.assertEqual(
            self.client.post(
                "/api/products/1/documents", content=b"test",
                headers={"Content-Type": "application/octet-stream", "X-File-Name": "a.pdf"},
            ).status_code, 403,
        )
        self.assertEqual(self.upload(self.client, "evil.exe", b"NO").status_code, 422)
        self.assertEqual(self.upload(self.client, "blank.pdf", b"").status_code, 422)
        self.assertEqual(
            self.upload(self.client, "huge.pdf", b"1" * (15 * 1024 * 1024 + 1)).status_code,
            413,
        )
        self.assertEqual(
            self.client.put(
                "/api/products/1/details", headers=ORIGIN,
                json={"description": "x" * 4001},
            ).status_code,
            422,
        )
        self.assertEqual(self.client.put("/api/products/2/details", headers=ORIGIN,
                                         json={"description": "unknown"}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
