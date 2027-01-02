import os
import tempfile
import unittest
from unittest.mock import patch
from collections import Counter

from fastapi.testclient import TestClient

from backend import main, digitization
from backend.product_finance import enrich, ozon_breakdown, spread, wb_breakdown
from backend.storage import Store
from backend.wb_analytics import summarize_finance


def statement():
    report = dict(reportId=1, currency='RUB', dateFrom='2024-01-01', dateTo='2024-01-01',
                  retailAmountSum=400, forPaySum=350, deliveryServiceSum=14, paidStorageSum=2.01,
                  paidAcceptanceSum=1, bankPaymentSum=330.99)
    sale = dict(reportId=1, rrdId=1, nmId=11, docTypeName='Продажа', quantity=2, retailAmount='200',
                forPay='180', acquiringFee='4', ppvzSalesCommission='16')
    returned = dict(sale, rrdId=2, quantity=1, docTypeName='Возврат', retailAmount='100',
                    forPay='90', acquiringFee='2', ppvzSalesCommission='8')
    other = dict(sale, rrdId=3, nmId=22, retailAmount='300', forPay='260')
    return summarize_finance([report], [sale, sale, returned, other,
        dict(reportId=1, rrdId=4, nmId=11, deliveryService='14'),
        dict(reportId=1, rrdId=5, bonusTypeName='Продвижение', deduction='2')])


class FinanceTest(unittest.TestCase):
    def test_wb_signed_sales_fees_and_unassigned(self):
        day = statement()
        result = wb_breakdown([day], day['totals'])
        self.assertEqual(result['unassigned'], {})
        a, b = result['rows']['11'], result['rows']['22']
        self.assertEqual((a['gross'],a['commission'],a['acquiring'],a['delivery']), (10000,800,200,1400))
        self.assertEqual(a['shared']['ads'], 50)
        self.assertEqual(a['shared']['storage'] + b['shared']['storage'], 201)
        self.assertEqual(sum(r['gross']+r['adjustments']-r['commission']-r['acquiring']-r['delivery']
                             -r['storage']-r['processing']-r['ads']-r['other'] for r in (a,b)),33099)
        self.assertEqual(spread({'1': Counter(gross=0)}, {'storage': 20})['unassigned'], {'storage':20})

    def test_ozon_direct_charges_and_buyout(self):
        data = dict(since='2024-01-01',accrual_rows=[
            dict(sku=10,type_name='SaleCommission',amount=-12,seller_price=100,quantity=1),
            dict(sku=10,type_name='Logistic',amount=-10),
            dict(sku=10,type_name='ReturnFlowLogistic',amount=-1),
            dict(sku=10,type_name='Acquiring',amount=-40)],
            by_day_fee_rows=[dict(sku=10,type_name='Acquiring',amount=-2),
                             dict(sku=20,type_name='Promotion',amount=-5)],
            buyout_products=[dict(sku=20,seller_price_per_instance=100,quantity=1,amount=80)],
            placement_cost=6)
        rows = ozon_breakdown(data,digitization.summarize(data))['rows']
        self.assertEqual(rows['10']['delivery'],1100)
        self.assertEqual(rows['10']['acquiring'],200)
        self.assertEqual(rows['20']['commission'],2000)
        self.assertEqual(rows['20']['foreign'],2000)
        self.assertEqual(rows['20']['ads'],500)
        self.assertEqual(rows['20']['shared'],{'storage':300})

    def test_owned_account_only_enrich_matching_days_and_keep_original(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(os.path.join(tmp,'db'),os.urandom(32))
            user = store.create_user('owner','unused')['id']
            wb = store.upsert_wb_account(user,'wb','unused',seller_sid='seller')['id']
            oz = store.upsert_ozon_account(user,'123','unused',{})['id']
            prefix = '/api/catalog/finance/'
            query = '?date_from=2024-01-01&date_to=2024-01-01'
            path = prefix+'wb/'+wb+query
            date = '2024-01-01'
            scope = 'wb:'+wb
            fresh = statement()
            old = {k:v for k,v in fresh.items() if k not in ('by_article','shared_ads')}
            store.save_digitization_day(scope,date,old)
            with patch.object(main,'store',store), patch.object(main,'authenticated',return_value={'user_id':user}) as auth:
                http = TestClient(main.app,headers={'origin':'http://localhost:8000'})
                self.assertEqual(http.get(path).json()['details'],1)
                with patch('backend.product_finance.jobs.get', return_value={'running':True}):
                    self.assertFalse(http.get(path).json()['loading_details'])
                with patch('backend.product_finance.jobs.get', return_value={'running':True,'detail_days':[date]}):
                    self.assertTrue(http.get(path).json()['loading_details'])
                self.assertEqual(enrich(store,scope,{date:dict(fresh,items=[])}),0)
                self.assertEqual(enrich(store,scope,{date:fresh}),1)
                self.assertEqual(enrich(store,scope,{date:fresh}),0)
                data = http.get(path).json()
                self.assertEqual(data['rows']['11']['gross'],10000)
                self.assertEqual(data['report']['totals'],old['totals'])
                self.assertEqual(http.get(prefix+'ozon/'+oz+query).json()['missing'],1)
                store.save_digitization_day('account:'+oz,date,dict(accrual_rows=[]))
                self.assertEqual(http.get(prefix+'ozon/'+oz+query).json()['rows'],{})
                auth.return_value={'user_id':'other'}
                self.assertEqual(http.get(path).status_code,404)
                self.assertEqual(http.get(prefix+'ozon/'+oz+query).status_code,404)
                self.assertEqual(http.post(prefix+'wb/'+wb+'/details'+query,json={}).status_code,404)
                http.close()
