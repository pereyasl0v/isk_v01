import secrets
import tempfile
import unittest
from pathlib import Path

from backend.preliminary_costing import clean_preliminary_cost, calculate_preliminary_cost
from backend.storage import Store


def workbook_draft():
    rows = [
        ("Щипцы СВП", 400, 2000, .667, 3, 69414.89076923077),
        ("Шпилькосъёмник", 300, 960, .018, 3, 22958.77846153846),
        ("Уменьшители", 750, 1200, .033, 6.5, 29861.111907692302),
        ("Хомуты", 500, 2500, .055, 6.5, 61730.58484615384),
        ("Заколка", 540, 1404, .01512, 13, 35834.03562461538),
    ]
    return {
        "selectedRoute": "route1", "packagingWeightPercent": 10,
        "products": [
            {"id": str(i), "name": name, "quantity": qty, "priceMode": "batch",
             "batchPriceYuan": price, "unitPriceYuan": 99, "chinaDeliveryIncluded": True,
             "deliveryToGuangzhouEnabled": True, "deliveryToGuangzhouYuan": 340,
             "volumeMode": "manual", "volumeM3": volume, "lengthCm": 10, "widthCm": 10,
             "heightCm": 10, "dutyPercent": duty}
            for i, (name, qty, price, volume, duty, _) in enumerate(rows)
        ],
        "route1": {"yuanToRubRate": 14.5, "purchaseMarkupPercent": 7,
                   "containerCostUsd": 17000, "usdToRubRate": 95, "containerVolumeM3": 65,
                   "dutyableFreightPercent": 60, "vatPercent": 22, "ownTaxPercent": 20},
    }, [row[-1] for row in rows]


class ManualCostInputTests(unittest.TestCase):
    def test_five_excel_products_match_without_rounding(self):
        raw, expected = workbook_draft()
        clean = clean_preliminary_cost(raw)
        result = calculate_preliminary_cost(clean)
        for product, total in zip(result["products"], expected):
            self.assertAlmostEqual(product["route1"]["totalRub"], total, places=7)
        self.assertAlmostEqual(result["summary"]["route1"]["totalRub"], 219799.40160923076, places=7)

    def test_modes_and_amounts_survive_storage(self):
        raw, _ = workbook_draft()
        data = clean_preliminary_cost(raw)
        with tempfile.TemporaryDirectory() as folder:
            store = Store(Path(folder) / "costs.sqlite3")
            user = store.create_user("test", secrets.token_hex(32), "user")
            record = store.save_preliminary_cost(user["id"], None, "Расчёт", data)
            loaded = store.get_preliminary_cost(user["id"], record["id"])["data"]
            self.assertEqual(loaded, data)
            self.assertAlmostEqual(calculate_preliminary_cost(loaded)["summary"]["route1"]["totalRub"],
                                   219799.40160923076, places=7)

    def test_china_delivery_flags_apply_to_both_routes(self):
        raw, _ = workbook_draft()
        raw["products"] = raw["products"][:1]
        product = raw["products"][0]
        product["chinaDeliveryIncluded"] = False
        for route in ("route1", "route2"):
            raw["selectedRoute"] = route
            product["deliveryToGuangzhouEnabled"] = True
            result = calculate_preliminary_cost(clean_preliminary_cost(raw))
            key = "supplierTotalYuan" if route == "route1" else "purchaseTotalYuan"
            self.assertEqual(result["products"][0][route][key], 2340)
            product["deliveryToGuangzhouEnabled"] = False
            result = calculate_preliminary_cost(clean_preliminary_cost(raw))
            self.assertEqual(result["products"][0][route][key], 2000)

    def test_only_selected_price_and_volume_modes_are_used(self):
        raw, _ = workbook_draft()
        product = raw["products"][0]
        product.update(priceMode="unit", unitPriceYuan=5, volumeMode="dimensions")
        result = calculate_preliminary_cost(clean_preliminary_cost(raw))["products"][0]
        self.assertEqual(result["route1"]["supplierTotalYuan"], 2000)
        self.assertEqual(result["volumeM3"], .4)
        product["dutyPercent"] = 101
        with self.assertRaises(ValueError):
            clean_preliminary_cost(raw)
