import unittest
from unittest.mock import patch

from backend.main import RecommendationRequest, STATIONS, lookup_vehicle_details, network_summary, predict_wait, recommend


class ChargeFlowBackendTests(unittest.TestCase):
    def test_wait_prediction_increases_with_occupancy(self):
        low = predict_wait(0, 6, hour=13, day_of_week=2)
        high = predict_wait(6, 6, hour=13, day_of_week=2)
        self.assertGreater(high, low)

    def test_low_battery_excludes_unreachable_stations(self):
        result = recommend(RecommendationRequest(battery_percent=1, preferred_plug="CCS"))
        self.assertIsNone(result["recommendation"])
        self.assertEqual(result["trace"][1]["args"]["candidate_count"], 0)

    def test_normal_battery_returns_trace_and_candidates(self):
        result = recommend(RecommendationRequest(battery_percent=18, preferred_plug="CCS"))
        self.assertIsNotNone(result["recommendation"])
        self.assertGreaterEqual(len(result["trace"]), 4)
        self.assertGreater(len(STATIONS), 1000)

    def test_network_summary_is_dataset_derived(self):
        summary = network_summary(city="New Delhi")
        self.assertGreater(summary["station_count"], 0)
        self.assertGreaterEqual(summary["open_connectors"], 0)
        self.assertGreater(summary["total_connectors"], summary["open_connectors"])
        self.assertGreater(summary["average_price"], 0)

    def test_city_filter_changes_recommendation_context(self):
        result = recommend(RecommendationRequest(battery_percent=80, preferred_plug="CCS", city="Gurugram", driver_lat=28.4595, driver_lon=77.0266))
        self.assertIsNotNone(result["recommendation"])
        self.assertIn("Gurugram", result["recommendation"]["city"])

    @patch("backend.main.vehicle_catalog", return_value=[])
    def test_indian_model_returns_variant_choices_and_charging_guidance(self, _catalog):
        result = lookup_vehicle_details("Tata Nexon EV")
        self.assertTrue(result["needs_variant_selection"])
        self.assertGreaterEqual(len(result["matches"]), 2)
        self.assertEqual(result["recommended_connector"], "CCS2")
        self.assertGreater(result["dc_charge_power_kw"], 0)
        self.assertGreater(result["ac_charge_power_kw"], 0)

    @patch("backend.main.vehicle_catalog", return_value=[])
    def test_explicit_variant_returns_one_verified_match(self, _catalog):
        result = lookup_vehicle_details("Tata Nexon EV 45")
        self.assertFalse(result["needs_variant_selection"])
        self.assertIn("45", result["vehicle_name"])
        self.assertEqual(result["battery_capacity_kwh"], 45.0)

    @patch("backend.main.vehicle_catalog", return_value=[])
    def test_new_indian_catalog_model_is_supported(self, _catalog):
        result = lookup_vehicle_details("Hyundai Ioniq 5")
        self.assertEqual(result["battery_capacity_kwh"], 72.6)
        self.assertEqual(result["range_km"], 481)
        self.assertEqual(result["recommended_connector"], "CCS2")


if __name__ == "__main__":
    unittest.main()
