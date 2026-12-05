import csv
import difflib
import io
import os
import secrets
import json
import hashlib
import base64
import hmac
import sqlite3
import time
import smtplib
from email.message import EmailMessage
from urllib.parse import urlencode
from urllib.request import Request as UrlRequest, urlopen
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:
    psycopg = None
    dict_row = None

def load_local_env() -> None:
    env_path = Path(__file__).resolve().parents[1] / ".env.local"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))

load_local_env()

app = FastAPI(title="ChargeFlow India API", version="0.2.0")

configured_frontends = {
    value.strip().rstrip("/")
    for raw_value in (
        os.getenv("FRONTEND_URL", ""),
        os.getenv("CHARGEFLOW_FRONTEND_URL", ""),
    )
    for value in raw_value.split(",")
    if value.strip()
}
allowed_frontends = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://chargeyourev.com",
    *configured_frontends,
}

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(allowed_frontends),
    allow_origin_regex=r"^https://([a-zA-Z0-9-]+\.)*vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DATASET_PATH = Path(__file__).resolve().parents[1] / "data" / "ev-charging-stations-india.csv"
ACTIVE_DATASET_PATH = DATASET_PATH
STAGED_DATASETS: dict[str, dict[str, Any]] = {}
DEFAULT_DRIVER = {"lat": 28.6139, "lon": 77.2090, "city": "New Delhi", "country": "India"}

class PredictionRequest(BaseModel):
    station_id: str | None = None
    occupancy: int = Field(ge=0)
    num_plugs: int = Field(gt=0)
    hour: int = Field(default=9, ge=0, le=23)
    day_of_week: int = Field(default=1, ge=0, le=6)

class RecommendationRequest(BaseModel):
    battery_percent: int = Field(default=18, ge=0, le=100)
    preferred_plug: str = "CCS"
    max_range_km: float | None = None
    driver_lat: float = DEFAULT_DRIVER["lat"]
    driver_lon: float = DEFAULT_DRIVER["lon"]
    city: str | None = None

class ChatRequest(BaseModel):
    message: str
    battery_percent: int = Field(default=18, ge=0, le=100)
    preferred_plug: str = "CCS"
    city: str | None = None
    driver_lat: float = DEFAULT_DRIVER["lat"]
    driver_lon: float = DEFAULT_DRIVER["lon"]

class LoginRequest(BaseModel):
    email: str
    password: str

class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    turnstile_token: str | None = None

class PasswordResetRequest(BaseModel):
    email: str

class PasswordResetConfirm(BaseModel):
    token: str
    password: str

class EmailVerificationRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)

class VehicleLookupRequest(BaseModel):
    vehicle_name: str = Field(min_length=2, max_length=120)

class ProfileUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str = Field(default="", max_length=30)
    vehicle_name: str = Field(default="", max_length=120)
    battery_capacity_kwh: float = Field(default=78, ge=1, le=300)
    range_km: float = Field(default=0, ge=0, le=2000)
    preferred_plug: str = Field(default="CCS", max_length=30)
    battery_percent: int = Field(default=18, ge=0, le=100)
    city: str = Field(default="New Delhi", min_length=2, max_length=80)
    lat: float = Field(default=DEFAULT_DRIVER["lat"], ge=-90, le=90)
    lon: float = Field(default=DEFAULT_DRIVER["lon"], ge=-180, le=180)

class AccountStatusUpdate(BaseModel):
    active: bool

class AccountRoleUpdate(BaseModel):
    role: str

class AdminAccountDetailsUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=320)
    phone: str = Field(default="", max_length=30)
    password: str | None = Field(default=None, min_length=6, max_length=200)

class AutomationCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    event: str = Field(default="low_battery", max_length=40)
    connector: str = Field(default="in_app", max_length=40)
    threshold: int = Field(default=20, ge=0, le=100)
    enabled: bool = True

class AutomationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    connector: str | None = Field(default=None, max_length=40)
    threshold: int | None = Field(default=None, ge=0, le=100)
    enabled: bool | None = None

class DatasetAnalyzeRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    content: str = Field(min_length=20, max_length=50_000_000)

class DatasetActivateRequest(BaseModel):
    analysis_id: str = Field(min_length=10, max_length=80)

SESSIONS: dict[str, dict[str, str]] = {}
REVOKED_SESSIONS: set[str] = set()
SESSION_SECRET = os.getenv("CHARGEFLOW_SESSION_SECRET", "development-session-secret-change-me").encode()
SESSION_TTL_SECONDS = 60 * 60 * 24 * 7
GOOGLE_STATES: set[str] = set()
DATA_DIR = Path(os.getenv("CHARGEFLOW_DATA_DIR", str(Path(__file__).resolve().parents[1] / "data"))).expanduser()
AUTH_DB_PATH = DATA_DIR / "chargeflow_auth.sqlite3"
VEHICLE_CATALOG_URL = "https://gaia-charge.github.io/evdb/v1/vehicles.json"
VEHICLE_CATALOG: list[dict[str, Any]] | None = None
VEHICLE_CATALOG_FETCHED_AT = 0.0
VEHICLE_CATALOG_TTL = 60 * 60 * 24
INDIA_EV_CATALOG: list[dict[str, Any]] = [
    {"brand": "Tata", "model": "Nexon EV", "variant_name": "Nexon EV 45", "model_year": 2025, "battery_usable_kwh": 45.0, "range_wltp_km": 489, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/nexon/ev.html"},
    {"brand": "Tata", "model": "Nexon EV", "variant_name": "Nexon EV 30", "model_year": 2025, "battery_usable_kwh": 30.0, "range_wltp_km": 275, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/nexon/ev.html"},
    {"brand": "Tata", "model": "Punch EV", "variant_name": "Punch EV 35", "model_year": 2025, "battery_usable_kwh": 35.0, "range_wltp_km": 421, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/punch/ev.html"},
    {"brand": "Tata", "model": "Punch EV", "variant_name": "Punch EV 25", "model_year": 2025, "battery_usable_kwh": 25.0, "range_wltp_km": 315, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/punch/ev.html"},
    {"brand": "Tata", "model": "Curvv EV", "variant_name": "Curvv EV 55", "model_year": 2025, "battery_usable_kwh": 55.0, "range_wltp_km": 502, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/curvv/ev.html"},
    {"brand": "Tata", "model": "Tiago EV", "variant_name": "Tiago EV 24", "model_year": 2025, "battery_usable_kwh": 24.0, "range_wltp_km": 315, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/tiago/ev.html"},
    {"brand": "Mahindra", "model": "XUV400", "variant_name": "XUV400 EL Pro 39.4", "model_year": 2025, "battery_usable_kwh": 39.4, "range_wltp_km": 456, "source": "Mahindra India", "source_url": "https://auto.mahindra.com/suv/xuv400"},
    {"brand": "Mahindra", "model": "BE 6", "variant_name": "BE 6 79 kWh", "model_year": 2025, "battery_usable_kwh": 79.0, "range_wltp_km": 682, "source": "Mahindra India", "source_url": "https://auto.mahindra.com/suv/be-6"},
    {"brand": "Mahindra", "model": "XEV 9e", "variant_name": "XEV 9e 79 kWh", "model_year": 2025, "battery_usable_kwh": 79.0, "range_wltp_km": 656, "source": "Mahindra India", "source_url": "https://auto.mahindra.com/suv/xev-9e"},
    {"brand": "MG", "model": "Comet EV", "variant_name": "Comet EV", "model_year": 2025, "battery_usable_kwh": 17.3, "range_wltp_km": 230, "source": "MG Motor India", "source_url": "https://www.mgmotor.co.in/ourcars/mg-comet-ev"},
    {"brand": "MG", "model": "Windsor EV", "variant_name": "Windsor EV", "model_year": 2025, "battery_usable_kwh": 38.0, "range_wltp_km": 331, "source": "MG Motor India", "source_url": "https://www.mgmotor.co.in/ourcars/mgwindsor"},
    {"brand": "MG", "model": "ZS EV", "variant_name": "ZS EV", "model_year": 2025, "battery_usable_kwh": 50.3, "range_wltp_km": 461, "source": "MG Motor India", "source_url": "https://www.mgmotor.co.in/ourcars/mg-zs-ev"},
    {"brand": "Hyundai", "model": "Creta Electric", "variant_name": "Creta Electric 51.4", "model_year": 2025, "battery_usable_kwh": 51.4, "range_wltp_km": 473, "source": "Hyundai India", "source_url": "https://www.hyundai.com/in/en/find-a-car/creta-electric/highlights"},
    {"brand": "Kia", "model": "EV6", "variant_name": "EV6 GT Line", "model_year": 2025, "battery_usable_kwh": 77.4, "range_wltp_km": 528, "source": "Kia India", "source_url": "https://www.kia.com/in/our-vehicles/ev6/showroom.html"},
    {"brand": "BYD", "model": "Atto 3", "variant_name": "Atto 3", "model_year": 2025, "battery_usable_kwh": 60.5, "range_wltp_km": 521, "source": "BYD India", "source_url": "https://bydautoindia.com/atto3"},
    {"brand": "BYD", "model": "Seal", "variant_name": "Seal Premium", "model_year": 2025, "battery_usable_kwh": 82.5, "range_wltp_km": 650, "source": "BYD India", "source_url": "https://bydautoindia.com/seal"},
    {"brand": "Citroen", "model": "eC3", "variant_name": "eC3", "model_year": 2025, "battery_usable_kwh": 29.2, "range_wltp_km": 320, "source": "Citroën India", "source_url": "https://www.citroen.in/about-citroen/e-c3"},
    {"brand": "Tata", "model": "Harrier EV", "variant_name": "Harrier EV", "model_year": 2025, "battery_usable_kwh": 65.0, "range_wltp_km": 500, "source": "Tata Motors India", "source_url": "https://ev.tatamotors.com/"},
    {"brand": "Mahindra", "model": "XEV 9e", "variant_name": "XEV 9e 59 kWh", "model_year": 2025, "battery_usable_kwh": 59.0, "range_wltp_km": 542, "source": "Mahindra India", "source_url": "https://auto.mahindra.com/suv/xev-9e"},
    {"brand": "Mahindra", "model": "BE 6", "variant_name": "BE 6 59 kWh", "model_year": 2025, "battery_usable_kwh": 59.0, "range_wltp_km": 557, "source": "Mahindra India", "source_url": "https://auto.mahindra.com/suv/be-6"},
    {"brand": "Hyundai", "model": "Ioniq 5", "variant_name": "Ioniq 5", "model_year": 2025, "battery_usable_kwh": 72.6, "range_wltp_km": 481, "source": "Hyundai India", "source_url": "https://www.hyundai.com/in/en/find-a-car/ioniq5/highlights"},
    {"brand": "Kia", "model": "EV9", "variant_name": "EV9", "model_year": 2025, "battery_usable_kwh": 99.8, "range_wltp_km": 561, "source": "Kia India", "source_url": "https://www.kia.com/in/our-vehicles/ev9/showroom.html"},
    {"brand": "BYD", "model": "e6", "variant_name": "e6", "model_year": 2025, "battery_usable_kwh": 71.7, "range_wltp_km": 522, "source": "BYD India", "source_url": "https://bydautoindia.com/e6"},
    {"brand": "BYD", "model": "Sealion 7", "variant_name": "Sealion 7 Premium", "model_year": 2025, "battery_usable_kwh": 91.5, "range_wltp_km": 567, "source": "BYD India", "source_url": "https://bydautoindia.com/sealion7"},
    {"brand": "Volvo", "model": "XC40 Recharge", "variant_name": "XC40 Recharge", "model_year": 2025, "battery_usable_kwh": 78.0, "range_wltp_km": 418, "source": "Volvo Cars India", "source_url": "https://www.volvocars.com/in/cars/xc40-electric/"},
]

def vehicle_catalog() -> list[dict[str, Any]]:
    global VEHICLE_CATALOG, VEHICLE_CATALOG_FETCHED_AT
    if VEHICLE_CATALOG is not None and time.time() - VEHICLE_CATALOG_FETCHED_AT < VEHICLE_CATALOG_TTL:
        return VEHICLE_CATALOG
    try:
        with urlopen(UrlRequest(VEHICLE_CATALOG_URL, headers={"User-Agent": "ChargeFlow/1.0"}), timeout=15) as response:
            payload = json.loads(response.read().decode())
        rows = payload.get("results", []) if isinstance(payload, dict) else []
        VEHICLE_CATALOG = [row for row in rows if isinstance(row, dict) and row.get("brand") and row.get("model")]
        VEHICLE_CATALOG_FETCHED_AT = time.time()
        return VEHICLE_CATALOG
    except Exception as error:
        if VEHICLE_CATALOG is not None:
            return VEHICLE_CATALOG
        raise HTTPException(status_code=503, detail=f"Vehicle data service is temporarily unavailable: {error}")

def lookup_vehicle_details(vehicle_name: str) -> dict[str, Any]:
    def normalize(value: str) -> str:
        return " ".join("".join(character if character.isalnum() else " " for character in value.lower()).split())

    query = normalize(vehicle_name)
    aliases = {"nexon": "nexon ev", "tata nexon": "tata nexon ev", "punch": "punch ev", "curvv": "curvv ev", "tiago": "tiago ev", "comet": "comet ev", "windsor": "windsor ev", "zs": "zs ev", "atto": "atto 3", "ioniq": "ioniq 5"}
    query = normalize(aliases.get(query, query))
    def rows_matching(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [row for row in rows if query in normalize(" ".join(str(row.get(key, "")) for key in ("brand", "model", "variant_name")))]

    exact = rows_matching(INDIA_EV_CATALOG)
    if not exact:
        exact = rows_matching(vehicle_catalog())
    if not exact:
        catalog = INDIA_EV_CATALOG + vehicle_catalog()
        candidates = [(difflib.SequenceMatcher(None, query, normalize(" ".join(str(row.get(key, "")) for key in ("brand", "model", "variant_name")))).ratio(), row) for row in catalog]
        exact = [row for score, row in sorted(candidates, key=lambda item: item[0], reverse=True)[:3] if score >= 0.58]
    if not exact:
        raise HTTPException(status_code=404, detail="We could not verify that EV model. Try the make and model, for example Tesla Model 3.")
    row = exact[0]
    battery = row.get("battery_usable_kwh")
    range_km = row.get("range_wltp_km") or row.get("range_real_world_km")
    if not battery or not range_km:
        raise HTTPException(status_code=422, detail="We found the model but not complete battery and range specifications.")
    def format_match(item: dict[str, Any]) -> dict[str, Any]:
        connector = item.get("recommended_connector") or item.get("charge_port") or ("Type 2 AC" if item.get("model") == "Comet EV" else "CCS2")
        dc_power = item.get("dc_charge_power_kw") or (3.3 if item.get("model") == "Comet EV" else 50)
        return {"vehicle_name": f"{item['brand']} {item['model']}" + (f" · {item['variant_name']}" if item.get("variant_name") and item["variant_name"] != item["model"] else ""), "battery_capacity_kwh": round(float(item["battery_usable_kwh"]), 1), "range_km": round(float(item.get("range_wltp_km") or item.get("range_real_world_km"))), "model_year": item.get("model_year"), "recommended_connector": connector, "dc_charge_power_kw": round(float(dc_power)), "ac_charge_power_kw": round(float(item.get("ac_charge_power_kw") or (3.3 if connector == "Type 2 AC" else 7.2))), "source": item.get("source", "Open EVDB"), "source_url": item.get("source_url") or f"https://gaia-charge.github.io/evdb/v1/vehicles/{item.get('id', '')}.json"}
    selected = format_match(row)
    model_matches = []
    for item in exact:
        if item.get("brand") == row.get("brand") and item.get("model") == row.get("model") and item.get("battery_usable_kwh") and (item.get("range_wltp_km") or item.get("range_real_world_km")):
            match = format_match(item)
            if match["vehicle_name"] not in {entry["vehicle_name"] for entry in model_matches}:
                model_matches.append(match)
    selected["matches"] = model_matches[:8]
    base_name = " ".join(str(row.get(key, "")).lower() for key in ("brand", "model")).strip()
    selected["needs_variant_selection"] = len(model_matches) > 1 and query == base_name
    return selected


class PostgresCursor:
    def __init__(self, cursor: Any):
        self.cursor = cursor
        self.lastrowid: int | None = None

    def execute(self, query: str, params: tuple[Any, ...] = ()) -> "PostgresCursor":
        normalized = query.replace("?", "%s")
        if normalized.lstrip().upper().startswith("INSERT INTO AUTOMATION_RULES") and "RETURNING" not in normalized.upper():
            normalized += " RETURNING id"
        self.cursor.execute(normalized, params)
        if normalized.upper().endswith("RETURNING ID"):
            row = self.cursor.fetchone()
            self.lastrowid = row["id"] if row else None
        return self

    def fetchone(self) -> Any:
        return self.cursor.fetchone()

    def fetchall(self) -> list[Any]:
        return self.cursor.fetchall()


class PostgresConnection:
    def __init__(self, connection: Any):
        self.connection = connection

    def __enter__(self) -> "PostgresConnection":
        return self

    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> None:
        if exc_type:
            self.connection.rollback()
        self.connection.close()

    def execute(self, query: str, params: tuple[Any, ...] = ()) -> PostgresCursor:
        cursor = self.connection.cursor()
        return PostgresCursor(cursor).execute(query, params)

    def commit(self) -> None:
        self.connection.commit()


def _postgres_schema(connection: PostgresConnection) -> None:
    statements = [
        "CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT NOT NULL, password_hash TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'user', active INTEGER NOT NULL DEFAULT 1, email_verified INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL DEFAULT 0)",
        "CREATE TABLE IF NOT EXISTS password_resets (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at BIGINT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS email_verifications (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at BIGINT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS profiles (email TEXT PRIMARY KEY, vehicle_name TEXT NOT NULL DEFAULT '', battery_capacity_kwh DOUBLE PRECISION NOT NULL DEFAULT 78, range_km DOUBLE PRECISION NOT NULL DEFAULT 0, preferred_plug TEXT NOT NULL DEFAULT 'CCS', battery_percent INTEGER NOT NULL DEFAULT 18, city TEXT NOT NULL DEFAULT 'New Delhi', lat DOUBLE PRECISION NOT NULL DEFAULT 28.6139, lon DOUBLE PRECISION NOT NULL DEFAULT 77.209, updated_at BIGINT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS admin_audit (id BIGSERIAL PRIMARY KEY, admin_email TEXT NOT NULL, action TEXT NOT NULL, target_email TEXT, details TEXT, created_at BIGINT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS automation_rules (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, event TEXT NOT NULL, connector TEXT NOT NULL DEFAULT 'in_app', threshold INTEGER NOT NULL DEFAULT 20, enabled INTEGER NOT NULL DEFAULT 1, last_run_at BIGINT, last_status TEXT, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS automation_events (id BIGSERIAL PRIMARY KEY, rule_id BIGINT NOT NULL, email TEXT NOT NULL, event TEXT NOT NULL, connector TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, created_at BIGINT NOT NULL)",
    ]
    for statement in statements:
        connection.execute(statement)
    connection.commit()


def auth_db() -> Any:
    database_url = os.getenv("CHARGEFLOW_DATABASE_URL", "").strip()
    if not database_url:
        legacy_url = os.getenv("DATABASE_URL", "").strip()
        if legacy_url.startswith(("postgres://", "postgresql://")):
            database_url = legacy_url
    if database_url:
        if psycopg is None or dict_row is None:
            raise RuntimeError("CHARGEFLOW_DATABASE_URL is configured but psycopg is not installed")
        connection = PostgresConnection(psycopg.connect(database_url, row_factory=dict_row))
        _postgres_schema(connection)
    else:
        if os.getenv("NODE_ENV", "").lower() == "production":
            raise RuntimeError("CHARGEFLOW_DATABASE_URL must be configured in production; Render Free does not persist local files")
        AUTH_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(AUTH_DB_PATH)
        connection.row_factory = sqlite3.Row
        connection.execute("CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT NOT NULL, password_hash TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'user', active INTEGER NOT NULL DEFAULT 1, email_verified INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)")
        columns = {row[1] for row in connection.execute("PRAGMA table_info(users)").fetchall()}
        if "active" not in columns: connection.execute("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1")
        if "updated_at" not in columns: connection.execute("ALTER TABLE users ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0")
        if "phone" not in columns: connection.execute("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''")
        if "email_verified" not in columns: connection.execute("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1")
        connection.execute("CREATE TABLE IF NOT EXISTS password_resets (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS email_verifications (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL)")
        profile_columns = {row[1] for row in connection.execute("PRAGMA table_info(profiles)").fetchall()}
        if "range_km" not in profile_columns: connection.execute("ALTER TABLE profiles ADD COLUMN range_km REAL NOT NULL DEFAULT 0")
        connection.execute("CREATE TABLE IF NOT EXISTS profiles (email TEXT PRIMARY KEY, vehicle_name TEXT NOT NULL DEFAULT '', battery_capacity_kwh REAL NOT NULL DEFAULT 78, range_km REAL NOT NULL DEFAULT 0, preferred_plug TEXT NOT NULL DEFAULT 'CCS', battery_percent INTEGER NOT NULL DEFAULT 18, city TEXT NOT NULL DEFAULT 'New Delhi', lat REAL NOT NULL DEFAULT 28.6139, lon REAL NOT NULL DEFAULT 77.209, updated_at INTEGER NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS admin_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_email TEXT NOT NULL, action TEXT NOT NULL, target_email TEXT, details TEXT, created_at INTEGER NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS automation_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, name TEXT NOT NULL, event TEXT NOT NULL, connector TEXT NOT NULL DEFAULT 'in_app', threshold INTEGER NOT NULL DEFAULT 20, enabled INTEGER NOT NULL DEFAULT 1, last_run_at INTEGER, last_status TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS automation_events (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL, email TEXT NOT NULL, event TEXT NOT NULL, connector TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL)")
    # Remove only the two shipped local demo identities. Real configured accounts
    # and user-created accounts are never removed by this cleanup.
    connection.execute("DELETE FROM profiles WHERE email IN ('user@chargeflow.local', 'admin@chargeflow.local')")
    connection.execute("DELETE FROM users WHERE email IN ('user@chargeflow.local', 'admin@chargeflow.local')")
    connection.commit()
    return connection

def callback_frontend_url(request: Request) -> str:
    """Return the public same-origin URL for OAuth redirects behind Render's proxy."""
    forwarded_host = request.headers.get("x-forwarded-host") or request.headers.get("host")
    if forwarded_host:
        forwarded_proto = request.headers.get("x-forwarded-proto", "https").split(",", 1)[0].strip()
        return f"{forwarded_proto}://{forwarded_host.split(',', 1)[0].strip()}".rstrip("/")
    return os.getenv("CHARGEFLOW_FRONTEND_URL", "http://localhost:3000").rstrip("/")

def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 120_000)
    return f"{salt.hex()}:{digest.hex()}"

def verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, digest_hex = stored.split(":", 1)
        expected = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), 120_000).hex()
        return secrets.compare_digest(expected, digest_hex)
    except (ValueError, TypeError):
        return False

def verify_turnstile(token: str | None, remote_ip: str | None = None) -> None:
    secret = os.getenv("CLOUDFLARE_TURNSTILE_SECRET_KEY", "").strip()
    if not secret:
        return
    if not token:
        raise HTTPException(status_code=400, detail="Complete the Cloudflare bot verification first")
    payload = urlencode({"secret": secret, "response": token, **({"remoteip": remote_ip} if remote_ip else {})}).encode()
    try:
        with urlopen(UrlRequest("https://challenges.cloudflare.com/turnstile/v0/siteverify", data=payload, headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=10) as response:
            result = json.loads(response.read().decode())
    except Exception:
        raise HTTPException(status_code=503, detail="Cloudflare verification is temporarily unavailable")
    if not result.get("success"):
        raise HTTPException(status_code=400, detail="Cloudflare could not verify this request")

def send_verification_email(email: str, name: str, token: str) -> bool:
    host, sender = os.getenv("CHARGEFLOW_SMTP_HOST", "").strip(), os.getenv("CHARGEFLOW_SMTP_FROM", "").strip()
    if not host or not sender:
        return False
    port = int(os.getenv("CHARGEFLOW_SMTP_PORT", "587"))
    frontend = os.getenv("CHARGEFLOW_FRONTEND_URL", "https://chargeyourev.com").rstrip("/")
    message = EmailMessage()
    message["Subject"] = "Verify your ChargeFlow email"
    message["From"], message["To"] = sender, email
    message.set_content(f"Hi {name},\n\nVerify your ChargeFlow account: {frontend}/python-api/auth/verify-email?token={token}\n\nThis link expires in 24 hours.")
    try:
        with smtplib.SMTP(host, port, timeout=15) as server:
            if os.getenv("CHARGEFLOW_SMTP_TLS", "true").lower() == "true": server.starttls()
            username, password = os.getenv("CHARGEFLOW_SMTP_USERNAME", ""), os.getenv("CHARGEFLOW_SMTP_PASSWORD", "")
            if username and password: server.login(username, password)
            server.send_message(message)
        return True
    except Exception:
        return False

def configured_accounts() -> dict[str, dict[str, str]]:
    accounts: dict[str, dict[str, str]] = {}
    for role, email_key, password_key in [("user", "CHARGEFLOW_USER_EMAIL", "CHARGEFLOW_USER_PASSWORD"), ("admin", "CHARGEFLOW_ADMIN_EMAIL", "CHARGEFLOW_ADMIN_PASSWORD")]:
        email, password = os.getenv(email_key, "").strip(), os.getenv(password_key, "")
        if email and password: accounts[role] = {"email": email, "password": password, "role": role, "name": "ChargeFlow admin" if role == "admin" else "ChargeFlow user"}
    with auth_db() as connection:
        for row in connection.execute("SELECT email, name, password_hash, phone, role, active FROM users").fetchall():
            if row["active"]: accounts[row["email"]] = {"email": row["email"], "password": row["password_hash"], "role": row["role"], "name": row["name"], "hashed": "true"}
    return accounts

def create_session(email: str, role: str, name: str = "") -> str:
    payload = {"email": email, "role": role, "name": name, "exp": int(time.time()) + SESSION_TTL_SECONDS}
    encoded = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    signature = hmac.new(SESSION_SECRET, encoded.encode(), hashlib.sha256).hexdigest()
    token = f"{encoded}.{signature}"
    SESSIONS[token] = {"email": email, "role": role, "name": name}
    return token

def create_google_state() -> str:
    nonce = secrets.token_urlsafe(24)
    signature = hmac.new(SESSION_SECRET, nonce.encode(), hashlib.sha256).hexdigest()
    return f"{nonce}.{signature}"

def valid_google_state(state: str) -> bool:
    try:
        nonce, signature = state.split(".", 1)
        expected = hmac.new(SESSION_SECRET, nonce.encode(), hashlib.sha256).hexdigest()
        return bool(nonce) and hmac.compare_digest(signature, expected)
    except ValueError:
        return False

def current_session(authorization: str | None) -> dict[str, str]:
    token = (authorization or "").removeprefix("Bearer ").strip()
    if not token or token in REVOKED_SESSIONS:
        raise HTTPException(status_code=401, detail="You must log in first")
    cached = SESSIONS.get(token)
    if cached:
        return cached
    try:
        encoded, signature = token.split(".", 1)
        expected = hmac.new(SESSION_SECRET, encoded.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError("invalid signature")
        padded = encoded + "=" * (-len(encoded) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode())
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("expired")
        session = {"email": str(payload["email"]), "role": str(payload["role"]), "name": str(payload.get("name", ""))}
        SESSIONS[token] = session
        return session
    except (ValueError, KeyError, TypeError, json.JSONDecodeError, base64.binascii.Error):
        raise HTTPException(status_code=401, detail="You must log in first")


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371.0
    d_lat = radians(lat2 - lat1)
    d_lon = radians(lon2 - lon1)
    a = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lon / 2) ** 2
    return round(2 * radius * asin(sqrt(a)), 1)


def infer_plugs(raw_type: str) -> tuple[list[str], str]:
    # The source uses 12/6-style charger type codes rather than plug names.
    # Treat 12 as DC fast charging and 6 as AC/Type 2 for the prototype.
    if str(raw_type).strip() == "12":
        return ["CCS", "DC Fast"], "CCS · DC Fast"
    return ["Type 2", "AC"], "Type 2 · AC"


def load_india_stations(dataset_path: Path | None = None) -> list[dict[str, Any]]:
    source_path = dataset_path or ACTIVE_DATASET_PATH
    if not source_path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with source_path.open(newline="", encoding="utf-8-sig") as handle:
        for index, row in enumerate(csv.DictReader(handle)):
            try:
                lat = float(row["lattitude"])
                lon = float(row["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            plug_types, plug_label = infer_plugs(row.get("type", ""))
            distance = haversine_km(DEFAULT_DRIVER["lat"], DEFAULT_DRIVER["lon"], lat, lon)
            # Synthetic live state keeps the demo reproducible until occupancy telemetry is connected.
            num_plugs = 6 if "CCS" in plug_types else 4
            occupied = (index * 3 + len(row.get("city", ""))) % num_plugs
            wait = predict_wait(occupied, num_plugs, 9, 1)
            rows.append({
                "id": f"IN-{index + 1:04d}",
                "name": row.get("name", "Unnamed charging station").strip(),
                "state": row.get("state", "India").strip(),
                "city": row.get("city", "").strip().title(),
                "area": row.get("address", "").strip()[:48],
                "address": row.get("address", "").strip(),
                "lat": lat,
                "lon": lon,
                "distance": f"{distance:.1f} km",
                "distance_km": distance,
                "drive_minutes": max(5, round(distance / 0.65)) if distance > 8 else max(5, round(distance * 3.5)),
                "wait": wait,
                "price": "₹12/kWh" if "CCS" in plug_types else "₹8/kWh",
                "price_per_kwh": 12 if "CCS" in plug_types else 8,
                "plugs": f"{num_plugs - occupied} / {num_plugs} free",
                "num_plugs": num_plugs,
                "current_occupancy": occupied,
                "type": plug_label,
                "plug_types": plug_types,
                "source_type": row.get("type", ""),
            })
    return rows


def predict_wait(occupancy: int, num_plugs: int, hour: int = 9, day_of_week: int = 1) -> float:
    ratio = max(0.0, min(1.0, occupancy / max(1, num_plugs)))
    peak_bonus = 3.0 if hour in {7, 8, 9, 17, 18, 19} else 0.0
    weekend_bonus = 1.5 if day_of_week in {5, 6} else 0.0
    return round(max(2.0, ratio * 18 + peak_bonus + weekend_bonus), 1)

STATIONS = load_india_stations()

@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "chargeflow-india-python", "dataset": ACTIVE_DATASET_PATH.name, "station_count": len(STATIONS), "auth": "enabled"}

@app.post("/auth/login")
def login(request: LoginRequest) -> dict[str, str]:
    normalized_email = request.email.strip().lower()
    account = next((value | {"role": value.get("role", role)} for role, value in configured_accounts().items() if value["email"].lower() == normalized_email and (verify_password(request.password, value["password"]) if value.get("hashed") else secrets.compare_digest(value["password"], request.password))), None)
    if not account:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if os.getenv("CHARGEFLOW_EMAIL_VERIFICATION_REQUIRED", "false").lower() == "true":
        with auth_db() as connection:
            row = connection.execute("SELECT email_verified FROM users WHERE email = ?", (normalized_email,)).fetchone()
        if row is not None and not bool(row["email_verified"]):
            raise HTTPException(status_code=403, detail="Verify your email address before signing in")
    token = create_session(normalized_email, account["role"], account.get("name", ""))
    return {"token": token, "email": normalized_email, "role": account["role"]}

@app.post("/auth/register")
def register(request: RegisterRequest) -> dict[str, str]:
    normalized_email = request.email.strip().lower()
    if len(request.name.strip()) < 2 or "@" not in normalized_email:
        raise HTTPException(status_code=400, detail="Enter a valid name and email")
    if len(request.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
    verify_turnstile(request.turnstile_token)
    if normalized_email in {value["email"].lower() for value in configured_accounts().values()}:
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    with auth_db() as connection:
        now = int(time.time())
        verification_required = os.getenv("CHARGEFLOW_EMAIL_VERIFICATION_REQUIRED", "false").lower() == "true"
        connection.execute("INSERT INTO users (email, name, password_hash, role, active, email_verified, created_at, updated_at) VALUES (?, ?, ?, 'user', 1, ?, ?, ?)", (normalized_email, request.name.strip(), hash_password(request.password), 0 if verification_required else 1, now, now))
        if verification_required:
            verification_token = secrets.token_urlsafe(32)
            connection.execute("INSERT INTO email_verifications (token, email, expires_at) VALUES (?, ?, ?)", (verification_token, normalized_email, now + 86400))
        connection.commit()
    if verification_required:
        if not send_verification_email(normalized_email, request.name.strip(), verification_token):
            with auth_db() as connection:
                connection.execute("DELETE FROM email_verifications WHERE email = ?", (normalized_email,))
                connection.execute("DELETE FROM users WHERE email = ?", (normalized_email,))
                connection.commit()
            raise HTTPException(status_code=503, detail="Email verification is not configured. Add SMTP settings before enabling required verification.")
        return {"verification_required": "true", "email": normalized_email, "role": "user"}
    token = create_session(normalized_email, "user", request.name.strip())
    return {"token": token, "email": normalized_email, "role": "user"}

@app.get("/auth/verify-email")
def verify_email(token: str) -> RedirectResponse:
    frontend = os.getenv("CHARGEFLOW_FRONTEND_URL", "https://chargeyourev.com").rstrip("/")
    with auth_db() as connection:
        row = connection.execute("SELECT email, expires_at FROM email_verifications WHERE token = ?", (token,)).fetchone()
        if not row or int(row["expires_at"]) < int(time.time()):
            return RedirectResponse(f"{frontend}/login?verified=0")
        connection.execute("UPDATE users SET email_verified = 1 WHERE email = ?", (row["email"],))
        connection.execute("DELETE FROM email_verifications WHERE token = ?", (token,))
        connection.commit()
    return RedirectResponse(f"{frontend}/login?verified=1")

@app.post("/auth/password-reset/request")
def request_password_reset(request: PasswordResetRequest) -> dict[str, str]:
    email = request.email.strip().lower()
    with auth_db() as connection:
        account_exists = connection.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone() is not None
    message = "If an account exists, a reset link has been created."
    response = {"message": message}
    if account_exists:
        token = secrets.token_urlsafe(28)
        with auth_db() as connection:
            connection.execute("DELETE FROM password_resets WHERE email = ?", (email,))
            connection.execute("INSERT INTO password_resets (token, email, expires_at) VALUES (?, ?, ?)", (token, email, int(time.time()) + 1800))
            connection.commit()
        # Do not expose reset tokens in production responses. Configure an email
        # provider before enabling account recovery for public users.
        if os.getenv("CHARGEFLOW_RESET_EMAIL_ENABLED", "false").lower() != "true" and os.getenv("NODE_ENV", "production") != "development":
            return {"message": message}
        response["reset_delivery"] = "configured"
    return response

@app.post("/auth/password-reset/confirm")
def confirm_password_reset(request: PasswordResetConfirm) -> dict[str, str]:
    if len(request.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
    with auth_db() as connection:
        reset = connection.execute("SELECT email, expires_at FROM password_resets WHERE token = ?", (request.token,)).fetchone()
        if not reset or int(reset["expires_at"]) < int(time.time()):
            raise HTTPException(status_code=400, detail="This reset link is invalid or expired")
        connection.execute("UPDATE users SET password_hash = ? WHERE email = ?", (hash_password(request.password), reset["email"]))
        connection.execute("DELETE FROM password_resets WHERE token = ?", (request.token,))
        connection.commit()
    return {"message": "Password updated. You can now sign in."}

@app.get("/auth/google/start")
def google_start():
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.")
    state = create_google_state()
    params = {"client_id": client_id, "redirect_uri": redirect_uri, "response_type": "code", "scope": "openid email profile", "state": state, "access_type": "online", "prompt": "select_account"}
    return RedirectResponse(f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}")

@app.get("/auth/google/callback")
def google_callback(request: Request, code: str, state: str):
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured on the server")
    if not valid_google_state(state):
        raise HTTPException(status_code=400, detail="Google sign-in expired. Start the sign-in again.")
    token_payload = urlencode({"code": code, "client_id": client_id, "client_secret": client_secret, "redirect_uri": redirect_uri, "grant_type": "authorization_code"}).encode()
    token_request = UrlRequest("https://oauth2.googleapis.com/token", data=token_payload, headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urlopen(token_request, timeout=15) as token_response:
            token_data = json.loads(token_response.read().decode())
    except Exception as error:
        raise HTTPException(status_code=503, detail="Google sign-in is unavailable because the OAuth client credentials were rejected. Replace the Google client secret and try again.") from error
    access_token = token_data.get("access_token")
    if not access_token:
        raise HTTPException(status_code=503, detail="Google sign-in is unavailable because Google rejected the OAuth client credentials.")
    profile_request = UrlRequest("https://openidconnect.googleapis.com/v1/userinfo", headers={"Authorization": f"Bearer {access_token}"})
    try:
        with urlopen(profile_request, timeout=15) as profile_response:
            profile = json.loads(profile_response.read().decode())
    except Exception as error:
        raise HTTPException(status_code=503, detail="Google sign-in could not read your Google profile. Please try again.") from error
    email = str(profile["email"]).lower()
    name = str(profile.get("name", "Google user"))
    try:
        with auth_db() as connection:
            now = int(time.time())
            connection.execute(
                "INSERT INTO users (email, name, password_hash, role, active, email_verified, created_at, updated_at) VALUES (?, ?, ?, 'user', 1, 1, ?, ?) ON CONFLICT(email) DO UPDATE SET name=excluded.name, email_verified=1, updated_at=excluded.updated_at",
                (email, name, "google:" + secrets.token_urlsafe(24), now, now),
            )
            connection.commit()
    except Exception as error:
        print(f"[Auth] Google account persistence failed: {type(error).__name__}")
        raise HTTPException(status_code=503, detail="Account storage is unavailable. Configure a valid PostgreSQL CHARGEFLOW_DATABASE_URL in Render.") from error
    token = create_session(email, "user", name)
    frontend = callback_frontend_url(request)
    return RedirectResponse(f"{frontend}/login?token={token}&email={urlencode({'email': email})[6:]}&role=user")

@app.get("/auth/me")
def me(authorization: str | None = Header(default=None)) -> dict[str, str]:
    return current_session(authorization)

@app.post("/vehicle/lookup")
def vehicle_lookup(request: VehicleLookupRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    current_session(authorization)
    return lookup_vehicle_details(request.vehicle_name)

@app.get("/profile")
def profile(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    with auth_db() as connection:
        user = connection.execute("SELECT email, name, phone, role, active, created_at FROM users WHERE email = ?", (session["email"],)).fetchone()
        if not user:
            configured = configured_accounts().get(session["role"], {})
            user = {"email": session["email"], "name": session.get("name") or configured.get("name", "ChargeFlow user"), "phone": "", "role": session["role"], "active": 1, "created_at": int(time.time())}
        stored = connection.execute("SELECT vehicle_name, battery_capacity_kwh, range_km, preferred_plug, battery_percent, city, lat, lon, updated_at FROM profiles WHERE email = ?", (session["email"],)).fetchone()
    return {"email": user["email"], "name": user["name"], "phone": user["phone"] if "phone" in user.keys() else "", "role": user["role"], "active": bool(user["active"]), "created_at": user["created_at"], "vehicle_name": stored["vehicle_name"] if stored else "", "battery_capacity_kwh": stored["battery_capacity_kwh"] if stored else 78, "range_km": stored["range_km"] if stored else 0, "preferred_plug": stored["preferred_plug"] if stored else "CCS", "battery_percent": stored["battery_percent"] if stored else 18, "city": stored["city"] if stored else DEFAULT_DRIVER["city"], "lat": stored["lat"] if stored else DEFAULT_DRIVER["lat"], "lon": stored["lon"] if stored else DEFAULT_DRIVER["lon"]}

@app.put("/profile")
def update_profile(request: ProfileUpdate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    now = int(time.time())
    with auth_db() as connection:
        connection.execute("INSERT INTO profiles (email, vehicle_name, battery_capacity_kwh, range_km, preferred_plug, battery_percent, city, lat, lon, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET vehicle_name=excluded.vehicle_name, battery_capacity_kwh=excluded.battery_capacity_kwh, range_km=excluded.range_km, preferred_plug=excluded.preferred_plug, battery_percent=excluded.battery_percent, city=excluded.city, lat=excluded.lat, lon=excluded.lon, updated_at=excluded.updated_at", (session["email"], request.vehicle_name.strip(), request.battery_capacity_kwh, request.range_km, request.preferred_plug, request.battery_percent, request.city.strip(), request.lat, request.lon, now))
        connection.execute("UPDATE users SET name = ?, phone = ?, updated_at = ? WHERE email = ?", (request.name.strip(), request.phone.strip(), now, session["email"]))
        connection.commit()
    evaluate_low_battery_automations(session["email"], request.battery_percent)
    return profile(authorization)

@app.post("/auth/logout")
def logout(authorization: str | None = Header(default=None)) -> dict[str, bool]:
    token = (authorization or "").removeprefix("Bearer ").strip()
    SESSIONS.pop(token, None)
    if token:
        REVOKED_SESSIONS.add(token)
    return {"success": True}

def _automation_row(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["enabled"] = bool(item["enabled"])
    return item

def _dispatch_automation(rule: dict[str, Any], email: str, message: str) -> dict[str, Any]:
    connector = rule["connector"]
    status = "delivered" if connector == "in_app" else "awaiting_connector"
    webhook = os.getenv("CHARGEFLOW_AUTOMATION_WEBHOOK_URL", "").strip()
    if connector != "in_app" and webhook:
        try:
            payload = json.dumps({"event": rule["event"], "rule": rule["name"], "email": email, "message": message}).encode()
            request = UrlRequest(webhook, data=payload, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(request, timeout=8):
                pass
            status = "delivered"
        except Exception:
            status = "delivery_failed"
    now = int(time.time())
    with auth_db() as connection:
        connection.execute("UPDATE automation_rules SET last_run_at = ?, last_status = ?, updated_at = ? WHERE id = ?", (now, status, now, rule["id"]))
        connection.execute("INSERT INTO automation_events (rule_id, email, event, connector, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", (rule["id"], email, rule["event"], connector, status, message, now))
        connection.commit()
    return {"status": status, "connector": connector, "message": message}

def evaluate_low_battery_automations(email: str, battery_percent: int) -> list[dict[str, Any]]:
    with auth_db() as connection:
        rules = [_automation_row(row) for row in connection.execute("SELECT * FROM automation_rules WHERE email = ? AND event = 'low_battery' AND enabled = 1", (email,)).fetchall()]
    results = []
    for rule in rules:
        if battery_percent <= int(rule["threshold"]):
            results.append(_dispatch_automation(rule, email, f"Battery is at {battery_percent}%. ChargeFlow found reachable stations ready for your next stop."))
    return results

@app.get("/automations")
def automations(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    with auth_db() as connection:
        rules = [_automation_row(row) for row in connection.execute("SELECT * FROM automation_rules WHERE email = ? ORDER BY created_at DESC", (session["email"],)).fetchall()]
        events = [dict(row) for row in connection.execute("SELECT id, rule_id, event, connector, status, message, created_at FROM automation_events WHERE email = ? ORDER BY created_at DESC LIMIT 20", (session["email"],)).fetchall()]
    return {"rules": rules, "events": events, "delivery": {"webhook_configured": bool(os.getenv("CHARGEFLOW_AUTOMATION_WEBHOOK_URL")), "supported_connectors": ["in_app", "email", "slack", "zapier"]}}

@app.post("/automations")
def create_automation(request: AutomationCreate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if request.event not in {"low_battery", "network_refresh", "favorite_station"}: raise HTTPException(status_code=400, detail="Unsupported automation event")
    if request.connector not in {"in_app", "email", "slack", "zapier"}: raise HTTPException(status_code=400, detail="Unsupported connector")
    now = int(time.time())
    with auth_db() as connection:
        cursor = connection.execute("INSERT INTO automation_rules (email, name, event, connector, threshold, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (session["email"], request.name.strip(), request.event, request.connector, request.threshold, int(request.enabled), now, now))
        connection.commit()
        row = connection.execute("SELECT * FROM automation_rules WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return _automation_row(row)

@app.patch("/automations/{rule_id}")
def update_automation(rule_id: int, request: AutomationUpdate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    changes = {key: value for key, value in request.model_dump().items() if value is not None}
    if "connector" in changes and changes["connector"] not in {"in_app", "email", "slack", "zapier"}: raise HTTPException(status_code=400, detail="Unsupported connector")
    if "enabled" in changes: changes["enabled"] = int(changes["enabled"])
    if not changes: raise HTTPException(status_code=400, detail="No changes supplied")
    changes["updated_at"] = int(time.time())
    set_clause = ", ".join(f"{key} = ?" for key in changes)
    values = list(changes.values()) + [rule_id, session["email"]]
    with auth_db() as connection:
        connection.execute(f"UPDATE automation_rules SET {set_clause} WHERE id = ? AND email = ?", values)
        row = connection.execute("SELECT * FROM automation_rules WHERE id = ? AND email = ?", (rule_id, session["email"])).fetchone()
        connection.commit()
    if not row: raise HTTPException(status_code=404, detail="Automation not found")
    return _automation_row(row)

@app.delete("/automations/{rule_id}")
def delete_automation(rule_id: int, authorization: str | None = Header(default=None)) -> dict[str, bool]:
    session = current_session(authorization)
    with auth_db() as connection:
        result = connection.execute("DELETE FROM automation_rules WHERE id = ? AND email = ?", (rule_id, session["email"]))
        connection.commit()
    if result.rowcount == 0: raise HTTPException(status_code=404, detail="Automation not found")
    return {"success": True}

@app.post("/automations/{rule_id}/test")
def test_automation(rule_id: int, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    with auth_db() as connection:
        row = connection.execute("SELECT * FROM automation_rules WHERE id = ? AND email = ?", (rule_id, session["email"])).fetchone()
    if not row: raise HTTPException(status_code=404, detail="Automation not found")
    return _dispatch_automation(_automation_row(row), session["email"], "This is a ChargeFlow test notification. Your automation is configured correctly.")
@app.get("/admin/overview")
def admin_overview(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    with auth_db() as connection:
        users = connection.execute("SELECT COUNT(*) AS count FROM users WHERE active = 1").fetchone()["count"] + len(configured_accounts())
        total_users = connection.execute("SELECT COUNT(*) AS count FROM users").fetchone()["count"] + len(configured_accounts())
    return {"station_count": len(STATIONS), "cities": len({station["city"] for station in STATIONS}), "dataset": DATASET_PATH.name, "active_sessions": len(SESSIONS), "active_users": users, "total_users": total_users, "api_status": "healthy"}

@app.get("/admin/users")
def admin_users(authorization: str | None = Header(default=None)) -> list[dict[str, Any]]:
    session = current_session(authorization)
    if session["role"] != "admin": raise HTTPException(status_code=403, detail="Admin role required")
    with auth_db() as connection:
        rows = connection.execute("SELECT email, name, phone, role, active, created_at, updated_at FROM users ORDER BY created_at DESC LIMIT 500").fetchall()
    result = [dict(row) | {"active": bool(row["active"])} for row in rows]
    known = {row["email"] for row in result}
    now = int(time.time())
    for account in configured_accounts().values():
        if account["email"] not in known: result.append({"email": account["email"], "name": account.get("name", "Configured account"), "phone": "", "role": account["role"], "active": True, "created_at": now, "updated_at": now, "managed_by": "environment"})
    return result

@app.patch("/admin/users/{email}/status")
def admin_user_status(email: str, request: AccountStatusUpdate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin": raise HTTPException(status_code=403, detail="Admin role required")
    target = email.strip().lower()
    if target == session["email"] and not request.active: raise HTTPException(status_code=400, detail="You cannot deactivate your own admin account")
    with auth_db() as connection:
        result = connection.execute("UPDATE users SET active = ?, updated_at = ? WHERE email = ?", (1 if request.active else 0, int(time.time()), target))
        if result.rowcount == 0: raise HTTPException(status_code=404, detail="Account not found")
        connection.execute("INSERT INTO admin_audit (admin_email, action, target_email, details, created_at) VALUES (?, ?, ?, ?, ?)", (session["email"], "account_status", target, json.dumps({"active": request.active}), int(time.time())))
        connection.commit()
    return {"email": target, "active": request.active}

@app.patch("/admin/users/{email}/role")
def admin_user_role(email: str, request: AccountRoleUpdate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin": raise HTTPException(status_code=403, detail="Admin role required")
    if request.role not in {"user", "admin"}: raise HTTPException(status_code=400, detail="Role must be user or admin")
    target = email.strip().lower()
    if target == session["email"] and request.role != "admin": raise HTTPException(status_code=400, detail="You cannot demote your own admin account")
    with auth_db() as connection:
        result = connection.execute("UPDATE users SET role = ?, updated_at = ? WHERE email = ?", (request.role, int(time.time()), target))
        if result.rowcount == 0: raise HTTPException(status_code=404, detail="Account not found")
        connection.execute("INSERT INTO admin_audit (admin_email, action, target_email, details, created_at) VALUES (?, ?, ?, ?, ?)", (session["email"], "account_role", target, json.dumps({"role": request.role}), int(time.time())))
        connection.commit()
    return {"email": target, "role": request.role}

@app.patch("/admin/users/{email}/details")
def admin_user_details(email: str, request: AdminAccountDetailsUpdate, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    target = email.strip().lower()
    new_email = request.email.strip().lower()
    if "@" not in new_email:
        raise HTTPException(status_code=400, detail="Enter a valid email address")
    if target == session["email"] and new_email != target:
        raise HTTPException(status_code=400, detail="You cannot change the email of the active admin session")
    environment_emails = {os.getenv("CHARGEFLOW_USER_EMAIL", "").strip().lower(), os.getenv("CHARGEFLOW_ADMIN_EMAIL", "").strip().lower()}
    if target in environment_emails - {""}:
        raise HTTPException(status_code=400, detail="Environment-managed accounts must be changed through deployment secrets")
    now = int(time.time())
    with auth_db() as connection:
        account = connection.execute("SELECT email, role, active FROM users WHERE email = ?", (target,)).fetchone()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")
        if new_email != target and connection.execute("SELECT 1 FROM users WHERE email = ?", (new_email,)).fetchone():
            raise HTTPException(status_code=409, detail="Another account already uses that email")
        password_hash = hash_password(request.password) if request.password else None
        connection.execute("UPDATE users SET email = ?, name = ?, phone = ?, password_hash = COALESCE(?, password_hash), updated_at = ? WHERE email = ?", (new_email, request.name.strip(), request.phone.strip(), password_hash, now, target))
        connection.execute("UPDATE profiles SET email = ?, updated_at = ? WHERE email = ?", (new_email, now, target))
        connection.execute("UPDATE automation_rules SET email = ?, updated_at = ? WHERE email = ?", (new_email, now, target))
        connection.execute("UPDATE automation_events SET email = ? WHERE email = ?", (new_email, target))
        connection.execute("INSERT INTO admin_audit (admin_email, action, target_email, details, created_at) VALUES (?, ?, ?, ?, ?)", (session["email"], "account_details", new_email, json.dumps({"previous_email": target, "name": request.name.strip(), "phone_changed": bool(request.phone.strip()), "password_changed": bool(request.password)}), now))
        connection.commit()
    return {"email": new_email, "name": request.name.strip(), "phone": request.phone.strip(), "role": account["role"], "active": bool(account["active"])}

@app.get("/admin/audit")
def admin_audit(authorization: str | None = Header(default=None)) -> list[dict[str, Any]]:
    session = current_session(authorization)
    if session["role"] != "admin": raise HTTPException(status_code=403, detail="Admin role required")
    with auth_db() as connection:
        return [dict(row) for row in connection.execute("SELECT id, admin_email, action, target_email, details, created_at FROM admin_audit ORDER BY created_at DESC LIMIT 100").fetchall()]

@app.get("/admin/data-quality")
def admin_data_quality(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    missing_coordinates = sum(1 for station in STATIONS if not station.get("lat") or not station.get("lon"))
    cities = sorted({station["city"] for station in STATIONS if station.get("city")})
    return {
        "dataset": ACTIVE_DATASET_PATH.name,
        "rows": len(STATIONS),
        "cities": len(cities),
        "missing_coordinates": missing_coordinates,
        "valid_coordinates": len(STATIONS) - missing_coordinates,
        "status": "ready" if STATIONS and missing_coordinates == 0 else "review",
    }

def _clean_dataset_csv(filename: str, content: str) -> tuple[dict[str, Any], str]:
    """Profile and normalize a CSV without changing the active dataset."""
    safe_name = Path(filename).name or "uploaded-dataset.csv"
    if not safe_name.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV datasets are supported")
    try:
        reader = csv.DictReader(io.StringIO(content.lstrip("\ufeff")))
        headers = [str(header or "").strip().lower() for header in (reader.fieldnames or [])]
        aliases = {
            "latitude": "lattitude", "lat": "lattitude", "lng": "longitude", "lon": "longitude",
            "station_name": "name", "station": "name", "location": "address", "connector_type": "type",
        }
        normalized_headers = [aliases.get(header, header) for header in headers]
        required = {"name", "city", "lattitude", "longitude", "type"}
        missing = sorted(required - set(normalized_headers))
        if missing:
            raise HTTPException(status_code=400, detail=f"Missing required columns: {', '.join(missing)}")
        rows: list[dict[str, str]] = []
        rejected = 0
        duplicates = 0
        seen: set[str] = set()
        for raw in reader:
            row = {normalized_headers[index]: str(raw.get(reader.fieldnames[index], "") or "").strip() for index in range(len(normalized_headers))}
            try:
                name = row.get("name", "").strip()
                city = row.get("city", "").strip()
                lat = float(row.get("lattitude", ""))
                lon = float(row.get("longitude", ""))
                charger_type = row.get("type", "").strip()
                if not name or not city or not charger_type or not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise ValueError("invalid station row")
            except (TypeError, ValueError):
                rejected += 1
                continue
            row["name"], row["city"], row["address"], row["state"], row["type"] = name, city.title(), row.get("address", "").strip(), row.get("state", "").strip(), charger_type
            row["lattitude"], row["longitude"] = f"{lat:.6f}", f"{lon:.6f}"
            key = f"{name.lower()}|{lat:.6f}|{lon:.6f}"
            if key in seen:
                duplicates += 1
                continue
            seen.add(key)
            rows.append(row)
        if not rows:
            raise HTTPException(status_code=400, detail="No valid station rows remained after cleaning")
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=["name", "state", "city", "address", "lattitude", "longitude", "type"])
        writer.writeheader()
        writer.writerows({key: row.get(key, "") for key in writer.fieldnames} for row in rows)
        return ({"filename": safe_name, "input_rows": reader.line_num - 1, "clean_rows": len(rows), "rejected_rows": rejected, "duplicate_rows": duplicates, "columns": writer.fieldnames, "cities": len({row["city"] for row in rows}), "status": "ready" if rejected == 0 else "ready_with_cleaning", "cleaning": ["trimmed whitespace", "normalized city names", "validated coordinate ranges", "removed duplicate station-coordinate rows", "standardized required columns"]}, output.getvalue())
    except csv.Error as error:
        raise HTTPException(status_code=400, detail=f"CSV could not be parsed: {error}") from error

@app.post("/admin/datasets/analyze")
def analyze_dataset(request: DatasetAnalyzeRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    session = current_session(authorization)
    if session["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    report, cleaned_content = _clean_dataset_csv(request.filename, request.content)
    analysis_id = secrets.token_urlsafe(18)
    STAGED_DATASETS[analysis_id] = {"report": report, "content": cleaned_content, "created_at": int(time.time()), "admin_email": session["email"]}
    return {"analysis_id": analysis_id, **report}

@app.post("/admin/datasets/activate")
def activate_dataset(request: DatasetActivateRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    global ACTIVE_DATASET_PATH, STATIONS
    session = current_session(authorization)
    if session["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin role required")
    staged = STAGED_DATASETS.pop(request.analysis_id, None)
    if not staged or int(time.time()) - int(staged["created_at"]) > 1800:
        raise HTTPException(status_code=404, detail="Dataset analysis expired. Upload and analyze the file again.")
    report = staged["report"]
    target = DATASET_PATH.parent / f"chargeflow-active-{int(time.time())}-{secrets.token_hex(4)}.csv"
    target.write_text(staged["content"], encoding="utf-8", newline="")
    new_stations = load_india_stations(target)
    if not new_stations:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="The cleaned dataset could not be loaded by the recommendation service")
    ACTIVE_DATASET_PATH, STATIONS = target, new_stations
    with auth_db() as connection:
        connection.execute("INSERT INTO admin_audit (admin_email, action, target_email, details, created_at) VALUES (?, ?, ?, ?, ?)", (session["email"], "dataset_activated", None, json.dumps(report), int(time.time())))
        connection.commit()
    return {"success": True, "dataset": ACTIVE_DATASET_PATH.name, "station_count": len(STATIONS), "report": report}

@app.get("/stations")
def stations(limit: int = Query(default=50, ge=1, le=2000), city: str | None = None) -> list[dict[str, Any]]:
    filtered = STATIONS
    if city:
        filtered = [station for station in STATIONS if city.lower() in station["city"].lower()]
    return filtered[:limit]

@app.get("/network/summary")
def network_summary(city: str | None = None) -> dict[str, Any]:
    filtered = [station for station in STATIONS if not city or city.lower() in station["city"].lower()]
    if not filtered:
        return {"station_count": 0, "open_connectors": 0, "total_connectors": 0, "average_wait": 0, "low_wait_count": 0, "average_price": 0, "updated_at": int(time.time())}
    open_connectors = sum(max(0, int(station["num_plugs"]) - int(station["current_occupancy"])) for station in filtered)
    total_connectors = sum(int(station["num_plugs"]) for station in filtered)
    return {
        "station_count": len(filtered),
        "open_connectors": open_connectors,
        "total_connectors": total_connectors,
        "average_wait": round(sum(float(station["wait"]) for station in filtered) / len(filtered), 1),
        "low_wait_count": sum(1 for station in filtered if float(station["wait"]) <= 5),
        "average_price": round(sum(float(station["price_per_kwh"]) for station in filtered) / len(filtered), 2),
        "updated_at": int(time.time()),
    }

@app.post("/predict")
def predict(request: PredictionRequest) -> dict[str, Any]:
    wait = predict_wait(request.occupancy, request.num_plugs, request.hour, request.day_of_week)
    return {"station_id": request.station_id, "wait_minutes": wait, "occupancy_ratio": round(request.occupancy / request.num_plugs, 3), "model": "reproducible-heuristic-v1"}

@app.post("/recommend")
def recommend(request: RecommendationRequest) -> dict[str, Any]:
    compatible = [station for station in STATIONS if request.preferred_plug.upper() in station["plug_types"]]
    if request.city:
        city_matches = [station for station in compatible if request.city.lower() in station["city"].lower()]
        if city_matches:
            compatible = city_matches
    normalized: list[dict[str, Any]] = []
    for station in compatible:
        item = dict(station)
        item["distance_km"] = haversine_km(request.driver_lat, request.driver_lon, station["lat"], station["lon"])
        item["distance"] = f"{item['distance_km']:.1f} km"
        item["drive_minutes"] = max(3, round(item["distance_km"] * 1.45))
        normalized.append(item)
    compatible = normalized
    reachable_range = request.max_range_km if request.max_range_km is not None else request.battery_percent * 4.1
    compatible = [station for station in compatible if station["distance_km"] <= reachable_range]
    ranked = sorted(compatible, key=lambda station: station["drive_minutes"] + station["wait"])
    primary = ranked[0] if ranked else None
    alternative = ranked[1] if len(ranked) > 1 else None
    return {
        "recommendation": primary,
        "alternative": alternative,
        "reason": "Selected from the India dataset by plug compatibility, reachability, drive time, and predicted wait.",
        "driver": {**DEFAULT_DRIVER, "battery_percent": request.battery_percent},
        "trace": [
            {"tool_name": "get_driver_battery_status", "args": {"battery_percent": request.battery_percent}, "result": f"{request.battery_percent}% battery · {request.battery_percent * 4.1:.0f} km estimated range"},
            {"tool_name": "calculate_route_distance", "args": {"driver": DEFAULT_DRIVER, "candidate_count": len(compatible)}, "result": f"Reachability checked against {reachable_range:.1f} km available range"},
            {"tool_name": "predict_station_wait_time", "args": {"candidate_count": len(compatible)}, "result": f"Wait estimates calculated across {len(compatible)} reachable, compatible India stations"},
            {"tool_name": "recommendation_guardrail", "args": {"preferred_plug": request.preferred_plug, "reachable_range_km": round(reachable_range, 1)}, "result": f"{len(compatible)} reachable · {primary['name'] if primary else 'no station'} selected"},
        ],
    }

@app.post("/chat")
def chat(request: ChatRequest) -> dict[str, Any]:
    result = recommend(RecommendationRequest(battery_percent=request.battery_percent, preferred_plug=request.preferred_plug, city=request.city, driver_lat=request.driver_lat, driver_lon=request.driver_lon))
    primary = result["recommendation"]
    if not primary:
        return {"answer": "I could not find a compatible station in the India dataset for that plug type.", "recommendation": None, "trace": result["trace"]}
    if "cheap" in request.message.lower() or "price" in request.message.lower():
        answer = f"{primary['name']} is the fastest total-stop option near the default New Delhi context. I can prioritize a lower ₹/kWh option if you prefer."
    else:
        answer = f"I recommend {primary['name']} in {primary['city']}: about {primary['drive_minutes']} minutes of driving and {primary['wait']} minutes predicted wait."
    return {"answer": answer, "recommendation": primary, "alternative": result["alternative"], "trace": result["trace"]}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)
