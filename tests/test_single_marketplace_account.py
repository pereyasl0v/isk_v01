import secrets
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

from backend.storage import Store


class SingleMarketplaceAccountTests(unittest.TestCase):
    def test_simultaneous_connections_cannot_create_two_connected_accounts(self):
        with tempfile.TemporaryDirectory() as tmp:
            store=Store(tmp+'/db.sqlite')
            user=store.create_user('test',secrets.token_urlsafe())['id']
            def connect(value,marketplace):
                try:
                    if marketplace=='ozon':
                        store.upsert_ozon_account(user,value,secrets.token_urlsafe(),{})
                    else:
                        store.upsert_wb_account(user,value,secrets.token_urlsafe(),seller_sid=value)
                    return True
                except ValueError:
                    return False
            for marketplace in ('ozon','wb'):
                with ThreadPoolExecutor(max_workers=2) as pool:
                    results=list(pool.map(lambda value:connect(value,marketplace),('one','two')))
                self.assertEqual(sorted(results),[False,True])
            self.assertEqual(sum(a['connected'] for a in store.list_ozon_accounts(user)),1)
            self.assertEqual(sum(a['connected'] for a in store.list_wb_accounts(user)),1)
