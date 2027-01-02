"""Integration tests with isolated SQLite storage and local marketplace snapshots."""
import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import main
from backend.security import token_digest, hash_password
from backend.storage import Store


class PurchaseCatalogTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Store(os.path.join(tmp.name, 'db'), os.urandom(32))
        override = patch.object(main, 'store', self.store)
        override.start()
        self.addCleanup(override.stop)
        self.client = TestClient(main.app, headers={'origin': 'http://localhost:8000'})
        self.addCleanup(self.client.close)
        self.user = self.login('seller')

    def login(self, name):
        uid = self.store.create_user(name, hash_password('Example-password-2027!'))['id']
        self.store.create_auth_session(token_digest(name), uid, None, 3600)
        self.client.cookies.set('isk_session', name)
        return uid

    def catalog(self):
        result = self.client.get('/api/catalog?date_from=2024-01-01&date_to=2024-01-02')
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def edit(self, action, key, targets=(), name='Щипцы', status=200):
        result = self.client.post('/api/catalog', json=dict(
            action=action, key=key, targets=targets, name=name, revision=self.catalog()['revision']))
        self.assertEqual(result.status_code, status, result.text)

    def test_confirm_first_sale_per_account(self):
        wb, oz = (key.rsplit(':',1)[0] for key in self.listings())
        url = '/api/accounts/wb/'+wb.split(':')[1]+'/first-sale'
        other = '/api/accounts/ozon/'+oz.split(':')[1]+'/first-sale'
        self.store.save_digitization_day(wb,'2024-01-03',dict(items=[dict(quantity=1)]))
        self.store.save_digitization_day(oz,'2024-01-01',dict(orders={'quantity':1}))
        self.store.save_digitization_day(oz,'2024-01-05',dict(accrual_rows=[
            dict(type_name='SaleCommission',amount=-1,seller_price=12,quantity=1,sku=123),
            dict(type_name='SaleCommission',amount=1,seller_price=-12,quantity=1,sku=123)]))
        self.assertEqual(self.client.get(other).json()['suggested'],'2024-01-05')
        self.assertEqual(self.client.get(url).json()['suggested'],'2024-01-03')
        def card(key):
            return next(c for c in self.catalog()['cards'] if c['key']==key)
        self.assertEqual(card(wb+':11')['sales'],[None,None])
        for invalid in ['2024-01-04','2999-01-01','oops']:
            self.assertEqual(self.client.put(url,json={'day':invalid}).status_code,422)
        self.assertEqual(self.client.put(url,json={'day':'2024-01-02'}).status_code,200)
        self.assertEqual(self.client.get(url).json()['confirmed'],'2024-01-02')
        self.assertEqual(card(wb+':11')['sales'],[0,None])
        self.assertEqual(card(wb+':11')['orders'],[None,None])
        self.assertIsNone(self.client.get(other).json()['confirmed'])
        self.assertEqual(self.client.put(other,json={'day':'2024-01-05'}).status_code,200)
        self.assertEqual(card(oz+':22')['sales'],[0,0])
        self.assertEqual(self.client.put(url,json={'day':None}).status_code,200)
        self.assertEqual(card(wb+':11')['sales'],[None,None])
        self.login('other')
        self.assertEqual(self.client.get(url).status_code,404)
        self.assertEqual(self.client.put(other,json={'day':None}).status_code,404)

    def test_fifo_override_scope_and_dates(self):
        wb, oz = (key.split(':')[1] for key in self.listings())
        url = '/api/accounts/wb/'+wb+'/fifo-overrides'
        body = dict(code='11',start='2024-01-01',end='2024-01-03',cents=3500)
        first = self.client.post(url,json=body)
        self.assertEqual(first.status_code,200,first.text)
        self.assertEqual(self.client.get(url).json()[0]['cents'],3500)
        self.assertEqual(self.client.post(url,json={**body,'start':body['end']}).status_code,409)
        self.assertEqual(self.client.post(url,json={**body,'cents':-1}).status_code,422)
        self.assertEqual(self.client.get('/api/accounts/ozon/'+oz+'/fifo-overrides').json(),[])
        target = url+'/'+first.json()[0]['id']
        self.assertEqual(self.client.delete(target).json(),[])
        self.login('foreign')
        self.assertEqual(self.client.post(url,json=body).status_code,404)
        self.assertEqual(self.client.delete(target).status_code,404)

    def listings(self):
        wb = self.store.upsert_wb_account(self.user,'wb-test','unused',seller_sid='seller')['id']
        oz = self.store.upsert_ozon_account(self.user,'123','unused',{})['id']
        self.store.save('wb:'+wb,'wb_stocks',dict(catalog=[
            dict(id=11,name='Щипцы WB'),dict(id=12,name='Лента')],rows=[]))
        self.store.save('account:'+oz,'inventory',dict(products=[
            dict(id=22,name='Щипцы Ozon',sku=123)],analytics=[]))
        return 'wb:'+wb+':11','account:'+oz+':22'

    def body(self, *lines):
        return dict(name='Тест', data=dict(selectedRoute='route1', products=[
            dict(id=str(i), quantity=8, **(dict(name=line) if isinstance(line,str) else line))
            for i,line in enumerate(lines)]))

    def ship(self, sid, *lines):
        result = self.client.post('/api/purchase-shipments', json=dict(request_id=sid, **self.body(*lines)))
        self.assertEqual(result.status_code, 201, result.text)
        return self.client.get('/api/purchase-shipments/'+sid).json()['data']['products'][0]['catalogId']

    def test_card_exists_until_last_shipment_is_deleted(self):
        calc = self.client.post('/api/preliminary-costs', json=self.body('Шпилькосъёмник')).json()
        self.assertEqual(self.catalog()['products'], [])
        self.assertEqual(self.catalog()['revision'], 0)
        hints = '/api/preliminary-costs/product-names'
        self.assertEqual(self.client.get(hints).json()['names'], ['Шпилькосъёмник'])
        key = self.ship('a','Шпилькосъёмник')
        self.assertEqual(key, self.ship('a','Retry'))
        self.assertEqual(key, self.ship('b','  шпилькосъемник '))
        self.assertEqual(len(self.catalog()['products']), 1)
        self.assertEqual(self.client.get(hints).json()['catalog'][0]['id'], key)
        self.edit('rename',key,name='Инструмент')
        body = self.client.get('/api/purchase-shipments/b').json()
        body['data']['products'][0]['quantity'] = 7
        self.assertEqual(self.client.put('/api/purchase-shipments/b', json=body).status_code,200)
        rows = self.client.get('/api/catalog/purchases/'+key).json()['items']
        self.assertEqual(sorted(row['quantity'] for row in rows), [7,8])
        self.client.delete('/api/preliminary-costs/'+calc['id'])
        for sid in ('a','b'):
            result = self.client.request('DELETE','/api/purchase-shipments/'+sid,
                                         json={'password':'Example-password-2027!'})
            self.assertEqual(result.status_code,200)
            if sid == 'a':
                self.assertEqual(self.catalog()['products'][0]['name'], 'Инструмент')
        self.assertEqual(self.client.get('/api/catalog/purchases/'+key).status_code,404)
        self.assertEqual(self.catalog()['products'], [])
        self.assertNotEqual(key,self.ship('c',dict(name='Шпилькосъёмник',catalogId=key)))

    def test_edit_and_legacy_cleanup(self):
        from backend.purchase_catalog import cleanup_legacy_products
        self.ship('a','Товар','Пробный')
        self.assertEqual(self.client.put('/api/purchase-shipments/a',json=self.body('Товар')).status_code,200)
        self.assertEqual([x['name'] for x in self.catalog()['products']], ['Товар'])
        with self.store.db() as db:
            db.execute('DELETE FROM purchase_shipments WHERE user_id=?',(self.user,))
        cleanup_legacy_products(self.store)
        cleanup_legacy_products(self.store)
        self.assertEqual(self.catalog()['products'],[])

    def test_link_both_after_purchase_and_detach_last_with_documents(self):
        key = self.ship('a','Щипцы')
        path = '/api/catalog/isk/products/'+key
        self.assertEqual(self.client.put(path+'/details',json={'description':'Сертификат'}).status_code,200)
        doc = self.client.post(path+'/documents', content=b'abc', headers={
            'content-type':'application/octet-stream','x-file-name':'test.pdf'})
        self.assertEqual(doc.status_code,201,doc.text)
        wb, oz = self.listings()
        self.edit('merge',key,[wb])
        self.edit('merge',key,[wb[:-2]+'12'],status=409)
        self.edit('merge',key,[oz])
        self.assertEqual([x['group'] for x in self.catalog()['cards'] if x['linked']], [key,key])
        self.edit('detach',oz)
        self.edit('detach',wb)
        self.assertEqual(self.catalog()['products'][0]['markets'],[])
        self.assertEqual(self.client.get(path+'/details').json()['description'],'Сертификат')
        self.assertEqual(self.client.get(path+'/documents/'+doc.json()['id']).content,b'abc')
        self.login('different')
        self.assertEqual(self.client.get(path+'/details').status_code,404)
        self.assertEqual(self.client.get('/api/catalog/purchases/'+key).status_code,404)
        self.edit('rename',key,status=404)
        foreign = self.body(dict(name='Чужой',catalogId=key))
        self.assertEqual(self.client.post('/api/purchase-shipments',json=dict(foreign,request_id='x')).status_code,409)
        self.assertEqual(self.catalog()['products'],[])

    def test_existing_pair_and_single_listing(self):
        wb, oz = self.listings()
        self.edit('merge',wb,[oz])
        group = next(row['group'] for row in self.catalog()['cards'] if row['key']==wb)
        self.assertEqual(self.ship('a','Щипцы'),group)
        self.assertEqual(self.ship('b','Щипцы WB'),group)
        key = self.ship('c','Лента','Лента')
        self.assertEqual(len(self.catalog()['products']),2)
        self.assertEqual(len(self.client.get('/api/catalog/purchases/'+key).json()['items']),2)
        self.assertEqual({row['group'] for row in self.catalog()['cards']}, {group,key})

    def test_changing_line_label_does_not_replace_a_product_silently(self):
        key = self.ship('a', 'Держатель')
        data = self.body('Крепление')
        url = '/api/purchase-shipments/a'
        response = self.client.put(url, json=data)
        self.assertEqual(response.status_code,409)
        self.assertEqual(response.json()['detail']['matches'][0]['previous'],key)
        data['data']['products'][0]['catalogId'] = key
        self.assertEqual(self.client.put(url, json=data).status_code,200)
        self.assertEqual(self.ship('b', 'Крепление'),key)
        self.assertEqual(len(self.catalog()['products']),1)

    def test_similar_names_require_confirmation_and_rollback(self):
        key = self.ship('a','Щипцы СВП')
        payload = dict(request_id='b', **self.body('Новый','Щипцы СВП усиленные'))
        res = self.client.post('/api/purchase-shipments',json=payload)
        self.assertEqual(res.status_code,409)
        match = res.json()['detail']['matches'][0]
        self.assertTrue(match['allowNew'])
        self.assertEqual(match['candidates'][0]['id'],key)
        self.assertEqual(len(self.catalog()['products']),1)
        self.assertEqual(len(self.store.list_preliminary_costs(self.user)),1)
        payload['data']['products'][1]['catalogId'] = key
        self.assertEqual(self.client.post('/api/purchase-shipments',json=payload).status_code,201)
        self.assertEqual(len(self.catalog()['products']),2)
        self.assertNotEqual(key,self.ship('c',dict(name='Щипцы СВП малые',catalogId='new')))
        self.assertEqual(self.client.put('/api/purchase-shipments/missing',json=self.body('Другой')).status_code,404)
        self.assertEqual(len(self.catalog()['products']),3)

    def test_backfill_reuses_pair_and_keeps_cost_snapshots(self):
        from backend.purchase_catalog import backfill_purchases
        from backend.preliminary_costing import clean_preliminary_cost, calculate_preliminary_cost
        wb, oz = self.listings()
        self.edit('merge', wb, [oz], name='СВП щипцы для системы выравнивания плитки')
        pair = next(c['group'] for c in self.catalog()['cards'] if c['linked'])
        draft = clean_preliminary_cost(self.body('Щипцы СВП', 'Магнитный держатель')['data'])
        original = dict(data=draft, calculated=calculate_preliminary_cost(draft))
        with self.store.db() as db:
            for sid in ('old1','old2'):
                db.execute('INSERT INTO purchase_shipments VALUES (?,?,?,?,?,?)',
                           (sid,self.user,'legacy','Поставка',sid,self.store._encode_payload(original)))
        backfill_purchases(self.store)
        catalog = self.catalog()
        self.assertEqual(len(catalog['products']),2)
        self.assertEqual(len(self.client.get('/api/catalog/purchases/'+pair).json()['items']),2)
        self.assertEqual(len([c for c in catalog['cards'] if c['group']==pair]),2)
        for sid in ('old1','old2'):
            record = self.store.get_purchase_shipment(self.user,sid)
            self.assertEqual(record['data'],draft)
            self.assertEqual(record['calculated'],original['calculated'])
            self.assertEqual(record['catalogLinks']['0'],pair)
        backfill_purchases(self.store)
        self.assertEqual(self.catalog(),catalog)

    def test_legacy_label_matching(self):
        from backend.purchase_catalog import historical_match
        def match(label,*names):
            items = {str(i):dict(id=str(i),name=n,aliases=[],markets=['WB'],article='')
                     for i,n in enumerate(names)}
            return historical_match(dict(name=label),items)
        self.assertEqual(match('Шпилькосъемник','Инструмент для ремонта часов шпилькосъёмник'),'0')
        self.assertEqual(match('Хомуты для коклюшек','Резинки хомуты для коклюшек 50 шт'),'0')
        self.assertEqual(match('Заколка лисий взгляд','Заколка Лисий взгляд лифтинг эффект'),'0')
        self.assertEqual(match('Кольцемер','Кольцемер, пальцемер, инструмент для измерения колец'),'0')
        self.assertEqual(match('Щипцы СВП','Щипцы СВП белые','Щипцы СВП синие'),None)

    def test_receipt_shortage_and_excess_stay_in_their_own_shipments(self):
        path = '/api/purchase-shipments/'
        for sid, ordered, received, day in [('first',1500,900,'2024-07-26'),('next',400,1000,'2024-11-15')]:
            body = self.body(dict(name='Уменьшитель кольца', unitPriceYuan=2))
            body['data']['products'][0]['quantity'] = ordered
            self.assertEqual(self.client.post(path[:-1],json=dict(request_id=sid,**body)).status_code,201)
            before = self.client.get(path+sid).json()
            key = before['data']['products'][0]['catalogId']
            receipt = dict(receivedOn=day,lines={'0':dict(received=received,defective=0)})
            result = self.client.put(path+sid+'/receipt',json=dict(revision=0,receipt=receipt))
            self.assertEqual(result.status_code,200,result.text)
            after = self.client.get(path+sid).json()
            self.assertEqual(after['calculated'],before['calculated'])
            self.assertEqual(after['receipt']['status'],'discrepancy')
            line = after['receipt']['lines']['0']
            self.assertEqual(line['difference'], received-ordered)
            self.assertEqual(line['good'],received)
            total = before['calculated']['products'][0]['route1']['totalRub']
            self.assertGreater(total,0)
            self.assertAlmostEqual(line['costPerUnit']*received,total)
        history = self.client.get('/api/catalog/purchases/'+key).json()['items']
        self.assertEqual(sorted((r['receivedOn'],r['actual']['difference']) for r in history),
                         [('2024-07-26',-600),('2024-11-15',600)])
        self.assertEqual(sum(r['actual']['good'] for r in history),1900)

    def test_receipt_edit_defects_recost_and_reset(self):
        path = '/api/purchase-shipments/a'
        key = self.ship('a',dict(name='Щипцы',unitPriceYuan=3),'Шнур')
        def receive(revision, *pairs):
            lines = {str(i):dict(received=r,defective=d) for i,(r,d) in enumerate(pairs)}
            receipt = dict(receivedOn='2024-01-02',lines=lines) if pairs else None
            return self.client.put(path+'/receipt',json=dict(revision=revision,receipt=receipt))
        self.assertIsNone(self.client.get('/api/purchase-shipments').json()['items'][0]['receipt'])
        self.assertEqual(receive(0,(8,0),(8,0)).json()['receipt']['status'],'accepted')
        self.assertEqual(receive(0).status_code,409)
        receipt = receive(1,(6,3),(10,0)).json()['receipt']
        self.assertEqual(receipt['status'],'discrepancy')
        self.assertEqual(receipt['good'],13)
        self.assertEqual(receipt['lines']['0']['difference'],-2)
        receipt = receive(2,(8,1),(8,8)).json()['receipt']
        self.assertEqual(receipt['status'],'discrepancy')
        self.assertEqual(receipt['lines']['0']['difference'],0)
        self.assertIsNone(receipt['lines']['1']['costPerUnit'])
        summary = self.client.get('/api/purchase-shipments').json()['items'][0]['receipt']
        self.assertEqual((summary['good'],summary['defective']),(7,9))
        self.assertNotIn('lines',summary)
        record = self.client.get(path).json()
        record['data']['products'][0]['unitPriceYuan'] = 5
        self.assertEqual(self.client.put(path,json=record).status_code,200)
        after = self.client.get(path).json()
        total = after['calculated']['products'][0]['route1']['totalRub']
        self.assertAlmostEqual(after['receipt']['lines']['0']['costPerUnit'],total/7)
        self.assertEqual(receive(3).status_code,409)
        record['data']['products'].pop()
        self.assertEqual(self.client.put(path,json=record).status_code,422)
        self.assertEqual(receive(4).status_code,200)
        self.assertNotIn('receipt',self.client.get(path).json())
        self.assertIsNone(self.client.get('/api/catalog/purchases/'+key).json()['items'][0]['actual'])
        self.assertEqual(self.client.put(path,json=record).status_code,200)

    def test_receipt_rejects_bad_counts_dates_and_other_users(self):
        self.ship('a','Товар')
        path = '/api/purchase-shipments/a/receipt'
        def submit(r=1,d=0,key='0',day='2024-01-02'):
            receipt = dict(receivedOn=day,lines={key:dict(received=r,defective=d)})
            return self.client.put(path,json=dict(revision=0,receipt=receipt))
        for args in [dict(r=-1),dict(d=2),dict(d=-1),dict(r=1.5),dict(d=True),dict(key='other'),
                     dict(day='2099-12-01'),dict(day='2024-02-31')]:
            self.assertEqual(submit(**args).status_code,422,args)
        result = submit(0).json()['receipt']
        self.assertEqual(result['good'],0)
        self.assertIsNone(result['lines']['0']['costPerUnit'])
        self.login('other')
        self.assertEqual(submit().status_code,404)

    def test_rename_follows_id_in_receipt_shipment_and_calculation(self):
        old = 'СВП щипцы для системы выравнивания плитки'
        key = self.ship('a',old)
        path = '/api/purchase-shipments/a'
        archive = '/api/preliminary-costs'
        body = self.body(dict(name=old,catalogId=key))
        body['name'] = old
        calc = self.client.post(archive,json=body).json()
        separate = self.client.post(archive,json=self.body(old)).json()
        self.edit('rename',key,name='Щипцы СВП')
        found = self.client.get(archive,params={'q':'Щипцы СВП'}).json()['items']
        self.assertIn((calc['id'],'Щипцы СВП'),[(r['id'],r['name']) for r in found])
        self.assertNotIn(separate['id'],[r['id'] for r in found])
        receipt = dict(receivedOn='2024-01-02',lines={'0':dict(received=7,defective=1)})
        for record in [self.client.get(path).json(),self.client.get(archive+'/'+calc['id']).json(),
                       self.client.put(path+'/receipt',json=dict(revision=0,receipt=receipt)).json()]:
            line = record['data']['products'][0]
            self.assertEqual((line['catalogId'],line['name']),(key,'Щипцы СВП'))
            self.assertEqual(record['calculated']['products'][0]['name'],'Щипцы СВП')
        self.assertEqual(self.store.get_purchase_shipment(self.user,'a')['data']['products'][0]['name'],old)
        self.assertEqual(self.client.get(path).json()['receipt']['good'],6)

    def test_legacy_calculation_matches_only_its_original_line(self):
        key = self.ship('a','Щипцы')
        record = self.store.list_preliminary_costs(self.user)[0]['id']
        with self.store.db() as db:
            draft = self.body('Щипцы','Щипцы')['data']
            db.execute('UPDATE preliminary_cost_calculations SET payload=? WHERE id=?',
                       (self.store._encode_payload(draft),record))
        self.edit('rename',key,name='Щипцы СВП')
        rows = self.store.get_preliminary_cost(self.user,record)['data']['products']
        self.assertEqual(rows[0]['catalogId'],key)
        self.assertEqual(rows[0]['name'],'Щипцы СВП')
        self.assertNotIn('catalogId',rows[1])
        self.assertEqual(rows[1]['name'],'Щипцы')
