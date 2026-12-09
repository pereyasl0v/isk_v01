import unittest
from urllib.parse import quote
from unittest.mock import patch
from tests import test_api as fixtures
from tests.test_api import HEAD, main, Store, TestClient, hash_password


class ExpenseDocumentTests(unittest.TestCase):
    setUp=fixtures.AuthApiTests.setUp
    tearDown=fixtures.AuthApiTests.tearDown
    login=fixtures.AuthApiTests.login

    def expense(self,client=None):
        client=client or self.client
        row=dict(id='expense-1',date='2026-01-02',title='Упаковка',cents=10000,
                 category='packaging',marketplace='common',scope='business',target='',comment='')
        self.assertEqual(client.post('/api/expenses',headers=HEAD,json=row).status_code,200)
        return row

    def upload(self,client=None,identity='receipt-1',content=b'%PDF-1.4\nprivate receipt content',name='Чек.pdf',**headers):
        return (client or self.client).post('/api/expenses/expense-1/documents',content=content,
            headers={**HEAD,'Content-Type':'application/octet-stream','X-File-Name':quote(name),'X-Upload-Id':identity,**headers})

    def test_persistent_encrypted_receipts_preview_and_expense_deletion(self):
        self.expense()
        response=self.upload()
        self.assertEqual(response.status_code,201,response.text)
        document=response.json()
        main.store=Store(main.store.path,encryption_key=main.ENCRYPTION_KEY)
        row=self.client.get('/api/expenses').json()['items'][0]
        self.assertEqual(row['documents'],[document])
        with main.store.db() as db:
            encrypted=db.execute('SELECT ciphertext FROM expense_documents').fetchone()[0]
            self.assertNotIn(b'private receipt content',encrypted)
        url='/api/expenses/expense-1/documents/receipt-1'
        downloaded=self.client.get(url)
        self.assertEqual(downloaded.content,b'%PDF-1.4\nprivate receipt content')
        self.assertEqual(downloaded.headers['content-type'],'application/pdf')
        self.assertIn('inline;',downloaded.headers['content-disposition'])
        self.assertIn('no-store',downloaded.headers['cache-control'])
        self.assertIn('sandbox',downloaded.headers['content-security-policy'])
        self.assertEqual(self.client.delete('/api/expenses/expense-1',headers=HEAD).status_code,200)
        self.assertEqual(self.client.get(url).status_code,404)
        with main.store.db() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM expense_documents').fetchone()[0],0)

    def test_retry_deduplication_conflicts_and_limit(self):
        self.expense()
        first=self.upload().json()
        self.assertEqual(self.upload().json(),first)
        self.assertEqual(self.upload(content=b'different').status_code,409)
        for i in range(2,11):self.assertEqual(self.upload(identity=f'receipt-{i}').status_code,201)
        self.assertEqual(self.upload(identity='receipt-11').status_code,409)
        self.assertEqual(self.upload().status_code,201)
        url='/api/expenses/expense-1/documents/receipt-1'
        for _ in range(2):self.assertEqual(self.client.delete(url,headers=HEAD).status_code,200)
        self.assertEqual(self.upload(identity='receipt-11').status_code,201)
        self.assertEqual(len(self.client.get('/api/expenses').json()['items'][0]['documents']),10)

    def test_authentication_ownership_and_csrf(self):
        self.expense();self.upload()
        url='/api/expenses/expense-1/documents/receipt-1'
        with TestClient(main.app) as other:
            self.assertEqual(self.upload(client=other).status_code,401)
            self.assertEqual(other.get(url).status_code,401)
            self.assertEqual(other.delete(url,headers=HEAD).status_code,401)
            main.store.create_user('second',hash_password('Long-enough-password-123'),'user')
            self.login(other,'second','Long-enough-password-123')
            self.assertEqual(self.upload(client=other).status_code,404)
            self.assertEqual(other.get(url).status_code,404)
            self.assertEqual(other.delete(url,headers=HEAD).status_code,404)
            self.expense(other)
            self.assertEqual(other.get(url).status_code,404)
            self.assertEqual(self.upload(client=other,content=b'second-user').status_code,201)
            self.assertNotEqual(other.get(url).content,self.client.get(url).content)
        self.assertEqual(self.upload(Origin='https://evil.example').status_code,403)

    def test_invalid_uploads_and_passive_downloads(self):
        self.assertEqual(self.upload().status_code,404)
        self.expense()
        self.assertEqual(self.upload(content=b'').status_code,422)
        self.assertEqual(self.upload(name='receipt.html').status_code,422)
        self.assertEqual(self.upload(name='bad\x00.pdf').status_code,422)
        self.assertEqual(self.upload(**{'Content-Type':'text/html'}).status_code,415)
        self.assertEqual(self.upload(identity='../bad').status_code,422)
        with patch('backend.expense_documents.MAX_FILE_SIZE',4):
            self.assertEqual(self.upload(content=b'12345').status_code,413)
            self.assertEqual(self.upload(content=b'12345',**{'Content-Length':'0'}).status_code,413)
        # An image extension never causes HTML bytes to run on the app origin.
        self.assertEqual(self.upload(content=b'<script>alert(1)</script>',name='photo.png').status_code,201)
        response=self.client.get('/api/expenses/expense-1/documents/receipt-1')
        self.assertEqual(response.headers['content-type'],'application/octet-stream')
        self.assertTrue(response.headers['content-disposition'].startswith('attachment;'))
        self.assertEqual(self.upload(identity='heic',content=b'phone-photo',name='Фото.heic').status_code,201)
