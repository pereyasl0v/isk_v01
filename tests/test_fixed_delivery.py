import json
import secrets
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.preliminary_costing import clean_preliminary_cost, calculate_preliminary_cost
from backend.storage import Store


class FixedDeliveryTests(unittest.TestCase):
    def draft(self, route):
        return {'selectedRoute': route, 'grossWeightMode': 'percent', 'packagingWeightPercent': 10,
                'products': [{'id': 'light', 'name': 'Лёгкий', 'quantity': 10, 'unitNetWeightG': 100},
                             {'id': 'heavy', 'name': 'Тяжёлый', 'quantity': 20, 'unitNetWeightG': 200}],
                route: {'transportMode': 'fixed', 'fixedTransportRub': 5000, 'spbDeliveryRub': 1500,
                        'containerVolumeM3': 0, 'containerCostUsd': 999999, 'usdToRubRate': 999,
                        'dutyableFreightPercent': 0, 'vatPercent': 0, 'ownTaxPercent': 0,
                        'autoFreightUsdPerKg': 999, 'packagingPerBoxUsd': 999, 'boxCount': 99}}

    def test_fixed_quotes_and_spb_are_allocated_once_and_survive_storage(self):
        for route in ('route1', 'route2'):
            with self.subTest(route=route), tempfile.TemporaryDirectory() as folder:
                clean = clean_preliminary_cost(self.draft(route))
                result = calculate_preliminary_cost(clean)
                self.assertEqual(result['summary'][route]['transportRub'], 5000)
                self.assertEqual(result['summary'][route]['totalRub'], 6500)
                rows = [p[route] for p in result['products']]
                self.assertEqual([p['spbDeliveryRub'] for p in rows], [500, 1000])
                for row in rows:
                    self.assertAlmostEqual(row['costPerUnit'], 6500 / 30)
                store = Store(Path(folder) / 'costs.sqlite3')
                user = store.create_user('test', secrets.token_hex(32), 'user')
                record = store.save_preliminary_cost(user['id'], None, 'Расчёт', clean)
                loaded = store.get_preliminary_cost(user['id'], record['id'])['data']
                self.assertEqual(loaded, clean)
                self.assertEqual(calculate_preliminary_cost(loaded), result)
                shipment_id = 'shipment-' + route
                store.save_preliminary_cost(user['id'], None, 'Поставка', clean,
                    shipment={'id': shipment_id, 'calculated': result})
                shipment = store.get_purchase_shipment(user['id'], shipment_id)
                self.assertEqual(shipment['data'], clean)
                self.assertEqual(shipment['calculated']['summary'][route]['totalRub'], 6500)

    def test_frontend_and_backend_match_on_fixed_and_tariff_modes(self):
        root = Path(__file__).resolve().parents[1]
        for route in ('route1', 'route2'):
            for mode in ('rates', 'fixed'):
                with self.subTest(route=route, mode=mode):
                    raw = self.draft(route)
                    raw[route].update(transportMode=mode, containerVolumeM3=65)
                    data = clean_preliminary_cost(raw)
                    output = subprocess.check_output(['node', '--input-type=module', '-e',
                        "import {calculatePreliminaryCost as calc} from './frontend/src/market/preliminary-costing.mjs';"
                        "let data='';for await(const chunk of process.stdin)data+=chunk;"
                        "console.log(JSON.stringify(calc(JSON.parse(data))));"],
                        input=json.dumps(data).encode(), cwd=root)
                    js = json.loads(output)
                    py = calculate_preliminary_cost(data)
                    for key in ('totalRub', 'transportRub', 'spbDeliveryRub'):
                        self.assertAlmostEqual(js['summary'][route][key], py['summary'][route][key])
                    for a, b in zip(js['products'], py['products']):
                        self.assertAlmostEqual(a[route]['costPerUnit'], b[route]['costPerUnit'])
                    self.assertEqual([p[route]['spbDeliveryRub'] for p in py['products']], [500, 1000])

    def test_validation_rejects_bad_modes_and_negative_amounts(self):
        for field, value in (('transportMode', 'bad'), ('fixedTransportRub', -1), ('spbDeliveryRub', -1)):
            raw = self.draft('route2')
            raw['route2'][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                clean_preliminary_cost(raw)

    def test_spb_is_not_added_to_rostov_tax_bases(self):
        raw = self.draft('route1')
        raw['route1'].update(vatPercent=22, ownTaxPercent=20, dutyableFreightPercent=60, spbDeliveryRub=0)
        before = calculate_preliminary_cost(clean_preliminary_cost(raw))
        raw['route1']['spbDeliveryRub'] = 1500
        after = calculate_preliminary_cost(clean_preliminary_cost(raw))
        self.assertAlmostEqual(after['summary']['route1']['totalRub'] - before['summary']['route1']['totalRub'], 1500)
