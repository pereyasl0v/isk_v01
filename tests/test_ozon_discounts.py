import unittest
from datetime import date

from backend.digitization import summarize
from backend.digitization_cache import combine_digitization_days


def snapshot(day, gross, revenue, bonus):
    return {
        'since': day, 'to': day,
        'accrual_rows': [{
            'type_name': 'SaleCommission', 'sku': 12, 'quantity': 1,
            'seller_price': gross, 'amount': -gross * .4,
        }],
        'sales_facts': {
            'revenue': revenue, 'discount_points': bonus,
            'products': [{'sku': '12', 'revenue': revenue, 'discount_points': bonus}],
        },
    }


class OzonDiscountTests(unittest.TestCase):
    def assert_sales(self, data, sales, discount):
        result = summarize(data)
        for row in (result['metrics'], result['products'][0]):
            self.assertEqual(row['sales_amount'], sales)
            self.assertEqual(row['discount_points'], discount)

    def test_points_before_change(self):
        self.assert_sales(snapshot('2026-11-30', 100, 100, 15), 85, 15)

    def test_service_adjustment_is_not_discount(self):
        day = snapshot('2026-12-01', 100, 63, 2)
        day['sales_facts']['partner_programs'] = 1.5
        self.assert_sales(day, 63, 37)

    def test_zero_sale_amount_is_valid(self):
        self.assert_sales(snapshot('2026-12-01', 100, 0, 3), 0, 100)

    def test_missing_revenue_is_not_zero_or_bonus(self):
        day = snapshot('2026-12-01', 100, None, 2)
        end = date(2026, 12, 1)
        with self.assertRaisesRegex(ValueError, 'выручка'):
            summarize(combine_digitization_days([day], end, end, end))

    def test_return_reverses_discount(self):
        self.assert_sales(snapshot('2026-12-02', -100, -63, -2), -63, -37)

    def test_buyout_has_no_additional_discount(self):
        day = snapshot('2026-12-01', 100, 63, 2)
        day['buyout_products'] = [{'sku': 12, 'seller_price_per_instance': 30,
                                   'quantity': 2, 'amount': 40}]
        self.assert_sales(day, 123, 37)

    def test_cached_days_across_change(self):
        old = snapshot('2026-11-30', 100, 100, 15)
        new = snapshot('2026-12-01', 100, 63, 2)
        end = date(2026, 12, 1)
        data = combine_digitization_days([new, old], date(2026, 11, 30), end, end)
        self.assert_sales(data, 148, 52)
        self.assertEqual(new['sales_facts']['discount_points'], 2)
        self.assertNotIn('accrual_date', old['accrual_rows'][0])

    def test_legacy_mixed_total_needs_daily_data(self):
        data = snapshot('2026-11-30', 200, 163, 17)
        data['to'] = '2026-12-01'
        with self.assertRaisesRegex(ValueError, 'дневные начисления'):
            summarize(data)
