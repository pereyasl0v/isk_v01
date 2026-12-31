import unittest
from datetime import date
from backend.ozon import Ozon
from backend.order_returns import annotate_postings


class OrderReturnTests(unittest.TestCase):
    def test_return_and_refusal(self):
        class Fake:
            _date_chunks = staticmethod(Ozon._date_chunks)

            def call(self, path, body):
                row = dict(id=1, schema='Fbs', posting_number='1', type='FullReturn',
                           product=dict(sku='5', quantity=1))
                return {'returns': [row, row, dict(row, id=2, posting_number='2',
                    return_reason_name='Покупатель отказался при вручении')]}
        day = date(2026, 12, 1)
        result = Ozon._returns_for_period(Fake(), day, day, lambda msg: None, include_items=True)
        self.assertEqual(len(result['decisions']), 2)
        postings = [dict(scheme='FBS', number=n, status='delivered',
                         products=[dict(sku='5', quantity=2), dict(sku='6', quantity=1)])
                    for n in ('1','2','3')]
        financial = dict(type_name='SaleCommission', sku=5, quantity=1, seller_price=-150)
        annotate_postings(postings, result['decisions'], [
            {'accrual_rows': [dict(financial, posting_number=n) for n in ('1','3')]}])
        self.assertEqual(postings[0]['products'][0]['returned_quantity'], 1)
        self.assertNotIn('returned_quantity', postings[0]['products'][1])
        self.assertEqual(postings[1]['products'][0]['refused_quantity'], 1)
        self.assertNotIn('returned_quantity', postings[1]['products'][0])
        self.assertEqual(postings[2]['products'][0]['returned_quantity'], 1)

    def test_return_is_not_repeated_across_lines_of_the_same_sku(self):
        products = [dict(sku='5', quantity=n) for n in (1, 4)]
        posting = dict(scheme='FBS', number='A', status='delivered', products=products)
        decision = dict(scheme='FBS', number='A', sku='5', quantity=2, refused=False)
        annotate_postings([posting], [decision], [])
        self.assertEqual([p['returned_quantity'] for p in products], [1, 1])
