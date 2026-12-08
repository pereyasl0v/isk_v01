"""Durable journal, ownership and safe legacy import through the real API."""
import unittest
from tests import test_api as fixtures
from tests.test_api import HEAD, main, Store, TestClient, hash_password


class OperatingExpenseTests(unittest.TestCase):
    setUp=fixtures.AuthApiTests.setUp
    tearDown=fixtures.AuthApiTests.tearDown
    login=fixtures.AuthApiTests.login
    def row(self,**changes):
        return dict(id='expense-1',date='2026-01-02',title='Коробки',cents=12345,
                    category='packaging',marketplace='common',scope='business',target='',comment='',**changes)

    def test_persistence_retry_update_delete_and_import(self):
        row=self.row()
        for _ in range(2):
            self.assertEqual(self.client.post('/api/expenses',headers=HEAD,json=row).status_code,200)
        # Reopening the primary database preserves the expense.
        main.store=Store(main.store.path,encryption_key=main.ENCRYPTION_KEY)
        self.assertEqual(self.client.get('/api/expenses').json()['items'],[row])
        edited={**row,'cents':23456}
        self.assertEqual(self.client.put('/api/expenses/expense-1',headers=HEAD,json=edited).status_code,200)
        for _ in range(2):
            self.assertEqual(self.client.post('/api/expenses/import',headers=HEAD,json={'rows':[row]}).json()['items'],[edited])
        self.assertEqual(self.client.delete('/api/expenses/expense-1',headers=HEAD).status_code,200)
        self.assertEqual(self.client.post('/api/expenses/import',headers=HEAD,json={'rows':[row]}).json()['items'],[])
        self.assertEqual(self.client.post('/api/expenses',headers=HEAD,json=row).status_code,409)

    def test_ownership_and_authentication(self):
        row=self.row()
        self.client.post('/api/expenses',headers=HEAD,json=row)
        with TestClient(main.app) as other:
            for method,path,body in [('get','/api/expenses',None),('post','/api/expenses',row),('post','/api/expenses/import',{'rows':[row]}),('put','/api/expenses/expense-1',row),('delete','/api/expenses/expense-1',None)]:
                args={'headers':HEAD}
                if body is not None:args['json']=body
                self.assertEqual(getattr(other,method)(path,**args).status_code,401)
            main.store.create_user('second',hash_password('Long-enough-password-123'),'user')
            self.login(other,'second','Long-enough-password-123')
            self.assertEqual(other.get('/api/expenses').json()['items'],[])
            self.assertEqual(other.put('/api/expenses/expense-1',headers=HEAD,json=row).status_code,404)
            self.assertEqual(other.delete('/api/expenses/expense-1',headers=HEAD).status_code,404)
            second={**row,'title':'Дизайн'}
            self.assertEqual(other.post('/api/expenses/import',headers=HEAD,json={'rows':[second]}).json()['items'],[second])
            self.assertEqual(self.client.get('/api/expenses').json()['items'],[row])

    def test_validation_atomic_import_and_origin(self):
        row=self.row()
        for patch in [{'cents':True},{'cents':1.2},{'cents':0},{'cents':100000000000},{'date':'2026-02-30'},{'date':'2999-01-01'},{'title':'  '},{'scope':'product','target':''},{'category':'invalid'},{'id':'../foo'}]:
            self.assertEqual(self.client.post('/api/expenses',headers=HEAD,json={**row,**patch}).status_code,422,patch)
        result=self.client.post('/api/expenses/import',headers=HEAD,json={'rows':[row,{**row,'id':'expense-2','title':' '}]})
        self.assertEqual(result.status_code,422)
        self.assertEqual(self.client.get('/api/expenses').json()['items'],[])
        self.assertEqual(self.client.post('/api/expenses',headers={'Origin':'https://evil.example'},json=row).status_code,403)

