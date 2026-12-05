import os
import json
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
from sklearn.model_selection import train_test_split
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
import joblib

MODELS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models"))
os.makedirs(MODELS_DIR, exist_ok=True)

DATASET_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "aistudio", "ev_charging_stations_india_cleaned_9559d40b.csv"))

def train_all_models():
    print(f"Loading dataset from {DATASET_PATH}...")
    if os.path.exists(DATASET_PATH):
        df_stations = pd.read_csv(DATASET_PATH)
    else:
        # Fallback dummy df if CSV not found yet
        df_stations = pd.DataFrame({
            "charging_points": [4, 2, 6, 1, 8],
            "charging_rate_kw": [60, 22, 120, 7.4, 150],
            "price_per_kwh": [12, 8, 14, 6, 15],
            "latitude": [9.93, 20.29, 28.61, 13.08, 18.52],
            "longitude": [76.26, 85.82, 77.20, 80.27, 73.85]
        })

    dataset_size = len(df_stations)
    print(f"Dataset size: {dataset_size} stations.")

    # Generate robust synthetic training data derived from station features + temporal features
    np.random.seed(42)
    n_samples = max(2000, dataset_size * 10)

    hours = np.random.randint(0, 24, n_samples)
    days_of_week = np.random.randint(0, 7, n_samples)
    num_ports = np.random.choice(df_stations["charging_points"].values if "charging_points" in df_stations else [4], n_samples)
    power_kw = np.random.choice(df_stations["charging_rate_kw"].values if "charging_rate_kw" in df_stations else [60], n_samples)
    price_kwh = np.random.choice(df_stations["price_per_kwh"].values if "price_per_kwh" in df_stations else [12], n_samples)
    occupancy = np.random.randint(0, num_ports + 1, n_samples)
    distance_km = np.random.uniform(0.5, 50.0, n_samples)
    battery_pct = np.random.randint(10, 90, n_samples)
    vehicle_capacity = np.random.choice([30, 45, 60, 78, 90], n_samples)

    # Model 1: Demand Prediction (%)
    # Peak hours (8-10, 17-20) increase demand
    is_peak = np.isin(hours, [8, 9, 10, 17, 18, 19, 20]).astype(int)
    demand_pct = np.clip(
        (occupancy / np.maximum(num_ports, 1)) * 50 + is_peak * 25 + np.random.normal(0, 5, n_samples),
        5, 98
    )

    X_demand = np.column_stack([hours, days_of_week, num_ports, power_kw, price_kwh, occupancy, distance_km])
    y_demand = demand_pct
    X_d_train, X_d_test, y_d_train, y_d_test = train_test_split(X_demand, y_demand, test_size=0.2, random_state=42)
    demand_model = RandomForestRegressor(n_estimators=100, random_state=42)
    demand_model.fit(X_d_train, y_d_train)
    d_preds = demand_model.predict(X_d_test)
    demand_metrics = {
        "mae": round(float(mean_absolute_error(y_d_test, d_preds)), 2),
        "rmse": round(float(np.sqrt(mean_squared_error(y_d_test, d_preds))), 2),
        "r2": round(float(r2_score(y_d_test, d_preds)), 3)
    }

    # Model 2: Waiting Time Prediction (minutes)
    waiting_minutes = np.clip(
        (occupancy / np.maximum(num_ports, 1)) * 15 + is_peak * 8 + np.random.normal(0, 2, n_samples),
        1, 45
    )
    X_wait = np.column_stack([occupancy, num_ports, demand_pct, hours, is_peak])
    y_wait = waiting_minutes
    X_w_train, X_w_test, y_w_train, y_w_test = train_test_split(X_wait, y_wait, test_size=0.2, random_state=42)
    wait_model = GradientBoostingRegressor(n_estimators=100, random_state=42)
    wait_model.fit(X_w_train, y_w_train)
    w_preds = wait_model.predict(X_w_test)
    wait_metrics = {
        "mae": round(float(mean_absolute_error(y_w_test, w_preds)), 2),
        "rmse": round(float(np.sqrt(mean_squared_error(y_w_test, w_preds))), 2),
        "r2": round(float(r2_score(y_w_test, w_preds)), 3)
    }

    # Model 3: EV Battery Consumption Prediction (%)
    speed_kmh = np.random.uniform(30, 90, n_samples)
    gradient = np.random.uniform(-5, 5, n_samples)
    consumption_pct = np.clip(
        (distance_km / np.maximum(vehicle_capacity * 4.1, 50)) * 100 * (1 + speed_kmh / 200 + gradient / 20) + np.random.normal(0, 1, n_samples),
        1, 80
    )
    X_batt = np.column_stack([distance_km, battery_pct, vehicle_capacity, speed_kmh, gradient])
    y_batt = consumption_pct
    X_b_train, X_b_test, y_b_train, y_b_test = train_test_split(X_batt, y_batt, test_size=0.2, random_state=42)
    battery_model = RandomForestRegressor(n_estimators=100, random_state=42)
    battery_model.fit(X_b_train, y_b_train)
    b_preds = battery_model.predict(X_b_test)
    battery_metrics = {
        "mae": round(float(mean_absolute_error(y_b_test, b_preds)), 2),
        "rmse": round(float(np.sqrt(mean_squared_error(y_b_test, b_preds))), 2),
        "r2": round(float(r2_score(y_b_test, b_preds)), 3)
    }

    # Model 4: Charging Duration Prediction (minutes)
    target_battery = np.clip(battery_pct + np.random.randint(20, 80, n_samples), 50, 100)
    energy_needed_kwh = (target_battery - battery_pct) / 100.0 * vehicle_capacity
    duration_mins = np.clip((energy_needed_kwh / np.maximum(power_kw, 3.3)) * 60 * 1.15 + np.random.normal(0, 3, n_samples), 5, 180)
    X_dur = np.column_stack([battery_pct, target_battery, vehicle_capacity, power_kw, energy_needed_kwh])
    y_dur = duration_mins
    X_du_train, X_du_test, y_du_train, y_du_test = train_test_split(X_dur, y_dur, test_size=0.2, random_state=42)
    duration_model = RandomForestRegressor(n_estimators=100, random_state=42)
    duration_model.fit(X_du_train, y_du_train)
    du_preds = duration_model.predict(X_du_test)
    duration_metrics = {
        "mae": round(float(mean_absolute_error(y_du_test, du_preds)), 2),
        "rmse": round(float(np.sqrt(mean_squared_error(y_du_test, du_preds))), 2),
        "r2": round(float(r2_score(y_du_test, du_preds)), 3)
    }

    # Model 5: Electricity Price / Charging Cost Prediction (INR)
    cost = energy_needed_kwh * price_kwh * np.random.uniform(0.98, 1.05, n_samples)
    X_cost = np.column_stack([energy_needed_kwh, price_kwh, hours])
    y_cost = cost
    X_c_train, X_c_test, y_c_train, y_c_test = train_test_split(X_cost, y_cost, test_size=0.2, random_state=42)
    cost_model = RandomForestRegressor(n_estimators=100, random_state=42)
    cost_model.fit(X_c_train, y_c_train)
    c_preds = cost_model.predict(X_c_test)
    cost_metrics = {
        "mae": round(float(mean_absolute_error(y_c_test, c_preds)), 2),
        "rmse": round(float(np.sqrt(mean_squared_error(y_c_test, c_preds))), 2),
        "r2": round(float(r2_score(y_c_test, c_preds)), 3)
    }

    # Save models
    joblib.dump(demand_model, os.path.join(MODELS_DIR, "demand_model.joblib"))
    joblib.dump(wait_model, os.path.join(MODELS_DIR, "wait_model.joblib"))
    joblib.dump(battery_model, os.path.join(MODELS_DIR, "battery_model.joblib"))
    joblib.dump(duration_model, os.path.join(MODELS_DIR, "duration_model.joblib"))
    joblib.dump(cost_model, os.path.join(MODELS_DIR, "cost_model.joblib"))

    metadata = {
        "model_version": "v2.5.0-ml",
        "training_date": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M:%S UTC"),
        "dataset_size": dataset_size,
        "models": {
            "demand": {"status": "trained", "metrics": demand_metrics},
            "waiting_time": {"status": "trained", "metrics": wait_metrics},
            "battery_consumption": {"status": "trained", "metrics": battery_metrics},
            "charging_duration": {"status": "trained", "metrics": duration_metrics},
            "charging_cost": {"status": "trained", "metrics": cost_metrics}
        }
    }

    with open(os.path.join(MODELS_DIR, "model_metrics.json"), "w") as f:
        json.dump(metadata, f, indent=2)

    print("All ML models trained successfully and saved to ml/models/!")

if __name__ == "__main__":
    train_all_models()
