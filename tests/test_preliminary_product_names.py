import secrets
import tempfile
import unittest
from pathlib import Path

from backend.storage import Store


class PreliminaryProductNameTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.folder.name) / "names.sqlite3")
        self.user = self.store.create_user("test", secrets.token_hex(32), "user")["id"]
        self.other = self.store.create_user("other", secrets.token_hex(32), "user")["id"]

    def tearDown(self):
        self.folder.cleanup()

    def save(self, names, user=None, shipment=None):
        data = {"products": [{"name": name} for name in names]}
        return self.store.save_preliminary_cost(user or self.user, None, "Расчёт", data, shipment=shipment)

    def test_names_are_deduplicated_and_belong_to_current_user(self):
        self.save(["Щипцы СВП", "Шпилькосъёмник"])
        self.save([" щипцы   свп ", "Заколка"])
        self.save(["Чужой товар"], user=self.other)
        names = self.store.preliminary_product_names(self.user)
        self.assertEqual(len(names), 3)
        self.assertIn("Заколка", names)
        self.assertIn("Шпилькосъёмник", names)
        self.assertNotIn("Чужой товар", names)

    def test_edited_shipment_names_and_archived_names_are_available(self):
        self.save(["Щипцы"], shipment={"id": "test-shipment", "calculated": {}})
        self.store.update_purchase_shipment(self.user, "test-shipment", "Поставка",
                                           {"products": [{"name": "Уменьшители"}]}, {})
        self.assertEqual(set(self.store.preliminary_product_names(self.user)), {"Щипцы", "Уменьшители"})

    def test_empty_history_is_available(self):
        self.assertEqual(self.store.preliminary_product_names(self.user), [])
