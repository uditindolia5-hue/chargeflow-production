import unittest
import uuid

from backend.main import (
    AutomationCreate,
    AutomationUpdate,
    ProfileUpdate,
    RegisterRequest,
    admin_users,
    auth_db,
    create_session,
    profile,
    register,
    update_profile,
    automations,
    create_automation,
    delete_automation,
    test_automation,
    update_automation,
    DatasetAnalyzeRequest,
    analyze_dataset,
    activate_dataset,
    DatasetActivateRequest,
    AdminAccountDetailsUpdate,
    admin_user_details,
    login,
    LoginRequest,
)


class AccountAndAdminTests(unittest.TestCase):
    def test_profile_persists_for_registered_user(self):
        email = f"test-{uuid.uuid4().hex}@example.com"
        try:
            created = register(RegisterRequest(name="Test Driver", email=email, password="secure123"))
            token = created["token"]
            updated = update_profile(
                ProfileUpdate(
                    name="Updated Driver",
                    vehicle_name="Test EV",
                    battery_capacity_kwh=72,
                    preferred_plug="Type 2",
                    battery_percent=44,
                    city="Bengaluru",
                    lat=12.9716,
                    lon=77.5946,
                ),
                f"Bearer {token}",
            )
            self.assertEqual(updated["vehicle_name"], "Test EV")
            self.assertEqual(updated["preferred_plug"], "Type 2")
            self.assertEqual(updated["city"], "Bengaluru")
        finally:
            with auth_db() as connection:
                connection.execute("DELETE FROM profiles WHERE email = ?", (email,))
                connection.execute("DELETE FROM users WHERE email = ?", (email,))
                connection.commit()

    def test_shipped_demo_accounts_are_not_present(self):
        with auth_db() as connection:
            rows = connection.execute("SELECT email FROM users WHERE email IN ('user@chargeflow.local', 'admin@chargeflow.local')").fetchall()
        self.assertEqual(rows, [])

    def test_admin_can_list_accounts(self):
        token = create_session("admin-test@example.com", "admin", "Admin Test")
        accounts = admin_users(f"Bearer {token}")
        self.assertIsInstance(accounts, list)
        self.assertNotIn("user@chargeflow.local", {account["email"] for account in accounts})

    def test_automation_lifecycle_and_in_app_delivery(self):
        email = f"automation-{uuid.uuid4().hex}@example.com"
        try:
            created = register(RegisterRequest(name="Automation Driver", email=email, password="secure123"))
            token = created["token"]
            rule = create_automation(AutomationCreate(name="Battery watch", threshold=25), f"Bearer {token}")
            self.assertTrue(rule["enabled"])
            self.assertEqual(automations(f"Bearer {token}")["rules"][0]["name"], "Battery watch")
            updated = update_automation(rule["id"], AutomationUpdate(enabled=False), f"Bearer {token}")
            self.assertFalse(updated["enabled"])
            delivered = test_automation(rule["id"], f"Bearer {token}")
            self.assertEqual(delivered["status"], "delivered")
            self.assertTrue(automations(f"Bearer {token}")["events"])
            self.assertEqual(delete_automation(rule["id"], f"Bearer {token}"), {"success": True})
        finally:
            with auth_db() as connection:
                connection.execute("DELETE FROM automation_events WHERE email = ?", (email,))
                connection.execute("DELETE FROM automation_rules WHERE email = ?", (email,))
                connection.execute("DELETE FROM profiles WHERE email = ?", (email,))
                connection.execute("DELETE FROM users WHERE email = ?", (email,))
                connection.commit()

    def test_dataset_analysis_cleans_invalid_and_duplicate_rows(self):
        token = create_session("admin-test@example.com", "admin", "Admin Test")
        content = "name,state,city,address,lattitude,longitude,type\n" \
            "Clean Station,Delhi,New Delhi,Main Road,28.61,77.20,12\n" \
            "Clean Station,Delhi,New Delhi,Main Road,28.61,77.20,12\n" \
            "Broken Station,Delhi,New Delhi,Main Road,not-a-coordinate,77.20,12\n"
        report = analyze_dataset(DatasetAnalyzeRequest(filename="future.csv", content=content), f"Bearer {token}")
        self.assertEqual(report["clean_rows"], 1)
        self.assertEqual(report["duplicate_rows"], 1)
        self.assertEqual(report["rejected_rows"], 1)
        self.assertEqual(report["status"], "ready_with_cleaning")

    def test_clean_dataset_can_be_activated(self):
        import backend.main as main
        token = create_session("admin-test@example.com", "admin", "Admin Test")
        original_path, original_stations = main.ACTIVE_DATASET_PATH, main.STATIONS
        content = "name,state,city,address,lattitude,longitude,type\nNew Hub,Delhi,New Delhi,Main Road,28.61,77.20,12\n"
        activated_path = None
        try:
            report = analyze_dataset(DatasetAnalyzeRequest(filename="future.csv", content=content), f"Bearer {token}")
            result = activate_dataset(DatasetActivateRequest(analysis_id=report["analysis_id"]), f"Bearer {token}")
            activated_path = main.ACTIVE_DATASET_PATH
            self.assertTrue(result["success"])
            self.assertEqual(result["station_count"], 1)
            self.assertEqual(main.STATIONS[0]["name"], "New Hub")
        finally:
            main.ACTIVE_DATASET_PATH, main.STATIONS = original_path, original_stations
            if activated_path and activated_path != original_path:
                activated_path.unlink(missing_ok=True)

    def test_admin_can_update_user_identity_phone_and_password(self):
        old_email = f"edit-{uuid.uuid4().hex}@example.com"
        new_email = f"edited-{uuid.uuid4().hex}@example.com"
        try:
            register(RegisterRequest(name="Original Driver", email=old_email, password="oldpass123"))
            admin_token = create_session("admin-test@example.com", "admin", "Admin Test")
            updated = admin_user_details(old_email, AdminAccountDetailsUpdate(name="Updated Driver", email=new_email, phone="+91 98765 43210", password="newpass123"), f"Bearer {admin_token}")
            self.assertEqual(updated["email"], new_email)
            self.assertEqual(updated["phone"], "+91 98765 43210")
            self.assertEqual(login(LoginRequest(email=new_email, password="newpass123"))["email"], new_email)
        finally:
            with auth_db() as connection:
                connection.execute("DELETE FROM profiles WHERE email IN (?, ?)", (old_email, new_email))
                connection.execute("DELETE FROM users WHERE email IN (?, ?)", (old_email, new_email))
                connection.commit()


if __name__ == "__main__":
    unittest.main()
