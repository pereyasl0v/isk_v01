import unittest

from backend.preliminary_costing import clean_preliminary_cost
from test_preliminary_costing import sample_draft


class ShipmentRouteDateTests(unittest.TestCase):
    def test_arrival_dates_survive_route_changes(self):
        draft = sample_draft()
        draft.update(departureDate="2026-11-20", southGatesArrivalDate="2026-12-05",
                     spbArrivalDate="2026-12-07")
        for route in ("route2", "route1", "route2"):
            draft["selectedRoute"] = route
            draft = clean_preliminary_cost(draft)
            self.assertEqual(draft["southGatesArrivalDate"], "2026-12-05")
            self.assertEqual(draft["spbArrivalDate"], "2026-12-07")

    def test_spb_arrival_validation(self):
        draft = sample_draft()
        draft.update(departureDate="2026-11-20", southGatesArrivalDate="2026-12-05")
        for value in ("2026-02-30", "2026-12-04"):
            draft["spbArrivalDate"] = value
            with self.assertRaises(ValueError):
                clean_preliminary_cost(draft)
