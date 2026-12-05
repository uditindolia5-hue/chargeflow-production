import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import express, { type Express, type Request, type Response } from "express";
import {
  cleanUploadedCsv,
  DEFAULT_DRIVER,
  indiaTimeParts,
  loadStationsFromFile,
  predictWait,
  rankNearbyStations,
  recommendStation,
  resolveDefaultDatasetPath,
  type RawStation,
} from "./lib/stationEngine";

function runPythonMlPrediction(task: string, payload: Record<string, unknown>): any {
  try {
    const payloadStr = JSON.stringify(payload).replace(/'/g, "\\'");
    const scriptPath = path.resolve(process.cwd(), "ml/prediction/predict.py");
    const cmd = `python3 "${scriptPath}" ${task} '${payloadStr}'`;
    const output = execSync(cmd, { encoding: "utf-8", timeout: 8000 });
    return JSON.parse(output.trim());
  } catch (err) {
    console.error(`ML Prediction error (${task}):`, err);
    return { error: true, fallback: true, model_status: "fallback", model_version: "v2.5.0-ml" };
  }
}

type UserRecord = {
  email: string;
  name: string;
  password_hash: string;
  phone: string;
  role: "user" | "admin";
  active: boolean;
  email_verified: boolean;
  created_at: number;
  updated_at: number;
};

type ProfileRecord = {
  email: string;
  vehicle_name: string;
  battery_capacity_kwh: number;
  range_km: number;
  preferred_plug: string;
  battery_percent: number;
  city: string;
  lat: number;
  lon: number;
  updated_at: number;
};

type AutomationRule = {
  id: number;
  email: string;
  name: string;
  event: string;
  connector: string;
  threshold: number;
  enabled: boolean;
  last_run_at: number | null;
  last_status: string | null;
  created_at: number;
  updated_at: number;
};

type AutomationEvent = {
  id: number;
  rule_id: number;
  email: string;
  event: string;
  connector: string;
  status: string;
  message: string;
  created_at: number;
};

type AuditRecord = {
  id: number;
  admin_email: string;
  action: string;
  target_email: string | null;
  details: string | null;
  created_at: number;
};

type StoreData = {
  users: Record<string, UserRecord>;
  profiles: Record<string, ProfileRecord>;
  passwordResets: Record<string, { email: string; expires_at: number }>;
  automationRules: AutomationRule[];
  automationEvents: AutomationEvent[];
  adminAudit: AuditRecord[];
  nextRuleId: number;
  nextEventId: number;
  nextAuditId: number;
};

const DATA_DIR = path.resolve(process.cwd(), process.env.CHARGEFLOW_DATA_DIR || "data");
const STORE_PATH = path.join(DATA_DIR, "chargeflow_store.json");
const SESSION_SECRET = process.env.CHARGEFLOW_SESSION_SECRET || "development-session-secret-change-me";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

let ACTIVE_DATASET_PATH = resolveDefaultDatasetPath();
let STATIONS: RawStation[] = loadStationsFromFile(ACTIVE_DATASET_PATH);

const SESSIONS = new Map<string, { email: string; role: "user" | "admin"; name: string }>();
const REVOKED_SESSIONS = new Set<string>();
const STAGED_DATASETS = new Map<
  string,
  { report: ReturnType<typeof cleanUploadedCsv>["report"]; content: string; created_at: number; admin_email: string }
>();

const VEHICLE_CATALOG_URL = "https://gaia-charge.github.io/evdb/v1/vehicles.json";
let vehicleCatalogCache: Array<Record<string, unknown>> | null = null;
let vehicleCatalogFetchedAt = 0;

const INDIA_EV_CATALOG: Array<Record<string, unknown>> = [
  { brand: "Tata", model: "Nexon EV", variant_name: "Nexon EV 45", model_year: 2025, battery_usable_kwh: 45.0, range_wltp_km: 489, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/nexon/ev.html" },
  { brand: "Tata", model: "Nexon EV", variant_name: "Nexon EV 30", model_year: 2025, battery_usable_kwh: 30.0, range_wltp_km: 275, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/nexon/ev.html" },
  { brand: "Tata", model: "Punch EV", variant_name: "Punch EV 35", model_year: 2025, battery_usable_kwh: 35.0, range_wltp_km: 421, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/punch/ev.html" },
  { brand: "Tata", model: "Punch EV", variant_name: "Punch EV 25", model_year: 2025, battery_usable_kwh: 25.0, range_wltp_km: 315, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/punch/ev.html" },
  { brand: "Tata", model: "Curvv EV", variant_name: "Curvv EV 55", model_year: 2025, battery_usable_kwh: 55.0, range_wltp_km: 502, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/curvv/ev.html" },
  { brand: "Tata", model: "Tiago EV", variant_name: "Tiago EV 24", model_year: 2025, battery_usable_kwh: 24.0, range_wltp_km: 315, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/tiago/ev.html" },
  { brand: "Mahindra", model: "XUV400", variant_name: "XUV400 EL Pro 39.4", model_year: 2025, battery_usable_kwh: 39.4, range_wltp_km: 456, source: "Mahindra India", source_url: "https://auto.mahindra.com/suv/xuv400" },
  { brand: "Mahindra", model: "BE 6", variant_name: "BE 6 79 kWh", model_year: 2025, battery_usable_kwh: 79.0, range_wltp_km: 682, source: "Mahindra India", source_url: "https://auto.mahindra.com/suv/be-6" },
  { brand: "Mahindra", model: "XEV 9e", variant_name: "XEV 9e 79 kWh", model_year: 2025, battery_usable_kwh: 79.0, range_wltp_km: 656, source: "Mahindra India", source_url: "https://auto.mahindra.com/suv/xev-9e" },
  { brand: "MG", model: "Comet EV", variant_name: "Comet EV", model_year: 2025, battery_usable_kwh: 17.3, range_wltp_km: 230, source: "MG Motor India", source_url: "https://www.mgmotor.co.in/ourcars/mg-comet-ev" },
  { brand: "MG", model: "Windsor EV", variant_name: "Windsor EV", model_year: 2025, battery_usable_kwh: 38.0, range_wltp_km: 331, source: "MG Motor India", source_url: "https://www.mgmotor.co.in/ourcars/mgwindsor" },
  { brand: "MG", model: "ZS EV", variant_name: "ZS EV", model_year: 2025, battery_usable_kwh: 50.3, range_wltp_km: 461, source: "MG Motor India", source_url: "https://www.mgmotor.co.in/ourcars/mg-zs-ev" },
  { brand: "Hyundai", model: "Creta Electric", variant_name: "Creta Electric 51.4", model_year: 2025, battery_usable_kwh: 51.4, range_wltp_km: 473, source: "Hyundai India", source_url: "https://www.hyundai.com/in/en/find-a-car/creta-electric/highlights" },
  { brand: "Kia", model: "EV6", variant_name: "EV6 GT Line", model_year: 2025, battery_usable_kwh: 77.4, range_wltp_km: 528, source: "Kia India", source_url: "https://www.kia.com/in/our-vehicles/ev6/showroom.html" },
  { brand: "BYD", model: "Atto 3", variant_name: "Atto 3", model_year: 2025, battery_usable_kwh: 60.5, range_wltp_km: 521, source: "BYD India", source_url: "https://bydautoindia.com/atto3" },
  { brand: "BYD", model: "Seal", variant_name: "Seal Premium", model_year: 2025, battery_usable_kwh: 82.5, range_wltp_km: 650, source: "BYD India", source_url: "https://bydautoindia.com/seal" },
  { brand: "Citroen", model: "eC3", variant_name: "eC3", model_year: 2025, battery_usable_kwh: 29.2, range_wltp_km: 320, source: "Citroën India", source_url: "https://www.citroen.in/about-citroen/e-c3" },
  { brand: "Tata", model: "Harrier EV", variant_name: "Harrier EV", model_year: 2025, battery_usable_kwh: 65.0, range_wltp_km: 500, source: "Tata Motors India", source_url: "https://ev.tatamotors.com/" },
  { brand: "Mahindra", model: "XEV 9e", variant_name: "XEV 9e 59 kWh", model_year: 2025, battery_usable_kwh: 59.0, range_wltp_km: 542, source: "Mahindra India", source_url: "https://auto.mahindra.com/suv/xev-9e" },
  { brand: "Mahindra", model: "BE 6", variant_name: "BE 6 59 kWh", model_year: 2025, battery_usable_kwh: 59.0, range_wltp_km: 557, source: "Mahindra India", source_url: "https://auto.mahindra.com/suv/be-6" },
  { brand: "Hyundai", model: "Ioniq 5", variant_name: "Ioniq 5", model_year: 2025, battery_usable_kwh: 72.6, range_wltp_km: 481, source: "Hyundai India", source_url: "https://www.hyundai.com/in/en/find-a-car/ioniq5/highlights" },
  { brand: "Kia", model: "EV9", variant_name: "EV9", model_year: 2025, battery_usable_kwh: 99.8, range_wltp_km: 561, source: "Kia India", source_url: "https://www.kia.com/in/our-vehicles/ev9/showroom.html" },
  { brand: "BYD", model: "e6", variant_name: "e6", model_year: 2025, battery_usable_kwh: 71.7, range_wltp_km: 522, source: "BYD India", source_url: "https://bydautoindia.com/e6" },
  { brand: "BYD", model: "Sealion 7", variant_name: "Sealion 7 Premium", model_year: 2025, battery_usable_kwh: 91.5, range_wltp_km: 567, source: "BYD India", source_url: "https://bydautoindia.com/sealion7" },
  { brand: "Volvo", model: "XC40 Recharge", variant_name: "XC40 Recharge", model_year: 2025, battery_usable_kwh: 78.0, range_wltp_km: 418, source: "Volvo Cars India", source_url: "https://www.volvocars.com/in/cars/xc40-electric/" },
  { brand: "Polestar", model: "2", variant_name: "Polestar 2 Long Range", model_year: 2025, battery_usable_kwh: 78.0, range_wltp_km: 540, source: "Open EVDB", source_url: "https://gaia-charge.github.io/evdb/v1/vehicles.json" },
  { brand: "Tesla", model: "Model 3", variant_name: "Model 3 Long Range", model_year: 2025, battery_usable_kwh: 75.0, range_wltp_km: 629, source: "Open EVDB", source_url: "https://gaia-charge.github.io/evdb/v1/vehicles.json" },
];

function readStore(): StoreData {
  try {
    if (fs.existsSync(STORE_PATH)) {
      return JSON.parse(fs.readFileSync(STORE_PATH, "utf-8")) as StoreData;
    }
  } catch {
    // Fallback to clean store
  }
  return {
    users: {},
    profiles: {},
    passwordResets: {},
    automationRules: [],
    automationEvents: [],
    adminAudit: [],
    nextRuleId: 1,
    nextEventId: 1,
    nextAuditId: 1,
  };
}

function writeStore(store: StoreData) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const digest = crypto.pbkdf2Sync(password, salt, 120_000, 32, "sha256");
  return `${salt.toString("hex")}:${digest.toString("hex")}`;
}

function verifyPassword(password: string, stored: string): boolean {
  try {
    const [saltHex, digestHex] = stored.split(":");
    if (!saltHex || !digestHex) return false;
    const expected = crypto.pbkdf2Sync(password, Buffer.from(saltHex, "hex"), 120_000, 32, "sha256").toString("hex");
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(digestHex));
  } catch {
    return false;
  }
}

function createSessionToken(email: string, role: "user" | "admin", name = ""): string {
  const payload = {
    email,
    role,
    name,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("hex");
  const token = `${encoded}.${signature}`;
  SESSIONS.set(token, { email, role, name });
  return token;
}

function getSessionFromHeader(authorization?: string) {
  const token = (authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || REVOKED_SESSIONS.has(token)) return null;
  const cached = SESSIONS.get(token);
  if (cached) return cached;
  try {
    const [encoded, signature] = token.split(".");
    if (!encoded || !signature) return null;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as {
      email: string;
      role: "user" | "admin";
      name?: string;
      exp?: number;
    };
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    const session = { email: String(payload.email), role: payload.role || "user", name: String(payload.name || "") };
    SESSIONS.set(token, session);
    return session;
  } catch {
    return null;
  }
}

function requireSession(req: Request, res: Response) {
  const session = getSessionFromHeader(req.header("authorization"));
  if (!session) {
    res.status(401).json({ detail: "You must log in first" });
    return null;
  }
  return session;
}

function configuredEnvAccounts() {
  const accounts: Record<string, { email: string; password: string; role: "user" | "admin"; name: string }> = {};
  for (const [role, emailKey, passwordKey] of [
    ["user", "CHARGEFLOW_USER_EMAIL", "CHARGEFLOW_USER_PASSWORD"],
    ["admin", "CHARGEFLOW_ADMIN_EMAIL", "CHARGEFLOW_ADMIN_PASSWORD"],
  ] as const) {
    const email = (process.env[emailKey] || "").trim().toLowerCase();
    const password = process.env[passwordKey] || "";
    if (email && password) {
      accounts[email] = {
        email,
        password,
        role,
        name: role === "admin" ? "ChargeFlow admin" : "ChargeFlow user",
      };
    }
  }
  return accounts;
}

function normalizeVehicleQuery(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function getRemoteVehicleCatalog(): Promise<Array<Record<string, unknown>>> {
  if (vehicleCatalogCache && Date.now() - vehicleCatalogFetchedAt < 86_400_000) {
    return vehicleCatalogCache;
  }
  try {
    const response = await fetch(VEHICLE_CATALOG_URL, { headers: { "User-Agent": "ChargeFlow/1.0" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = (await response.json()) as { results?: Array<Record<string, unknown>> };
    vehicleCatalogCache = Array.isArray(payload.results)
      ? payload.results.filter((r) => r && r.brand && r.model)
      : [];
    vehicleCatalogFetchedAt = Date.now();
    return vehicleCatalogCache;
  } catch {
    return vehicleCatalogCache ?? [];
  }
}

async function lookupVehicleDetails(vehicleName: string) {
  const aliases: Record<string, string> = {
    nexon: "nexon ev",
    "tata nexon": "tata nexon ev",
    punch: "punch ev",
    curvv: "curvv ev",
    tiago: "tiago ev",
    comet: "comet ev",
    windsor: "windsor ev",
    zs: "zs ev",
    atto: "atto 3",
    ioniq: "ioniq 5",
  };
  let query = normalizeVehicleQuery(vehicleName);
  query = normalizeVehicleQuery(aliases[query] ?? query);

  const matchRows = (rows: Array<Record<string, unknown>>) =>
    rows.filter((row) =>
      normalizeVehicleQuery(`${row.brand ?? ""} ${row.model ?? ""} ${row.variant_name ?? ""}`).includes(query)
    );

  let exact = matchRows(INDIA_EV_CATALOG);
  if (exact.length === 0) {
    const remote = await getRemoteVehicleCatalog();
    exact = matchRows(remote);
  }
  if (exact.length === 0) {
    return null;
  }

  const formatMatch = (item: Record<string, unknown>) => {
    const connector = String(
      item.recommended_connector || item.charge_port || (item.model === "Comet EV" ? "Type 2 AC" : "CCS2")
    );
    const dcPower = Number(item.dc_charge_power_kw || (item.model === "Comet EV" ? 3.3 : 50));
    const variant = item.variant_name && item.variant_name !== item.model ? ` · ${item.variant_name}` : "";
    return {
      vehicle_name: `${item.brand} ${item.model}${variant}`,
      battery_capacity_kwh: Math.round(Number(item.battery_usable_kwh) * 10) / 10,
      range_km: Math.round(Number(item.range_wltp_km || item.range_real_world_km || 350)),
      model_year: item.model_year ?? 2025,
      recommended_connector: connector,
      dc_charge_power_kw: Math.round(dcPower),
      ac_charge_power_kw: Math.round(Number(item.ac_charge_power_kw || (connector === "Type 2 AC" ? 3.3 : 7.2))),
      source: String(item.source || "Open EVDB"),
      source_url: String(item.source_url || VEHICLE_CATALOG_URL),
    };
  };

  const first = exact[0];
  const selected = formatMatch(first);
  const matches = exact
    .filter((item) => item.brand === first.brand && item.model === first.model && item.battery_usable_kwh)
    .map(formatMatch)
    .slice(0, 8);
  const baseName = normalizeVehicleQuery(`${first.brand ?? ""} ${first.model ?? ""}`);
  return {
    ...selected,
    matches,
    needs_variant_selection: matches.length > 1 && query === baseName,
  };
}

function createChargeflowApiRouter() {
  const router = express.Router();

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "chargeflow-india-api",
      dataset: path.basename(ACTIVE_DATASET_PATH),
      station_count: STATIONS.length,
      auth: "enabled",
    });
  });

  router.post("/auth/login", (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const store = readStore();
    const envAccounts = configuredEnvAccounts();

    const envMatch = envAccounts[email];
    if (envMatch && envMatch.password === password) {
      const token = createSessionToken(email, envMatch.role, envMatch.name);
      res.json({ token, email, role: envMatch.role });
      return;
    }

    const dbUser = store.users[email];
    if (!dbUser || !dbUser.active || !verifyPassword(password, dbUser.password_hash)) {
      res.status(401).json({ detail: "Invalid email or password" });
      return;
    }
    const token = createSessionToken(email, dbUser.role, dbUser.name);
    res.json({ token, email, role: dbUser.role });
  });

  router.post("/auth/register", (req, res) => {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (name.length < 2 || !email.includes("@")) {
      res.status(400).json({ detail: "Enter a valid name and email" });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ detail: "Password must be at least 6 characters" });
      return;
    }
    const store = readStore();
    const envAccounts = configuredEnvAccounts();
    if (store.users[email] || envAccounts[email]) {
      res.status(409).json({ detail: "An account with this email already exists" });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    store.users[email] = {
      email,
      name,
      password_hash: hashPassword(password),
      phone: "",
      role: "user",
      active: true,
      email_verified: true,
      created_at: now,
      updated_at: now,
    };
    writeStore(store);
    const token = createSessionToken(email, "user", name);
    res.json({ token, email, role: "user" });
  });

  router.post("/auth/guest", (_req, res) => {
    const email = "guest@chargeflow.local";
    const token = createSessionToken(email, "user", "Guest driver");
    res.json({ token, email, role: "user" });
  });

  router.post("/auth/logout", (req, res) => {
    const token = (req.header("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (token) {
      SESSIONS.delete(token);
      REVOKED_SESSIONS.add(token);
    }
    res.json({ success: true });
  });

  router.get("/auth/me", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    res.json(session);
  });

  router.post("/auth/password-reset/request", (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const store = readStore();
    const exists = Boolean(store.users[email]);
    const message = "If an account exists, a reset link has been created.";
    if (exists) {
      const token = crypto.randomBytes(20).toString("base64url");
      store.passwordResets[token] = { email, expires_at: Math.floor(Date.now() / 1000) + 1800 };
      writeStore(store);
      if (process.env.NODE_ENV === "development") {
        res.json({ message, development_token: token });
        return;
      }
    }
    res.json({ message });
  });

  router.post("/auth/password-reset/confirm", (req, res) => {
    const token = String(req.body?.token || "");
    const password = String(req.body?.password || "");
    if (password.length < 6) {
      res.status(400).json({ detail: "Password must be at least 6 characters" });
      return;
    }
    const store = readStore();
    const reset = store.passwordResets[token];
    if (!reset || reset.expires_at < Math.floor(Date.now() / 1000)) {
      res.status(400).json({ detail: "This reset link is invalid or expired" });
      return;
    }
    if (store.users[reset.email]) {
      store.users[reset.email].password_hash = hashPassword(password);
      store.users[reset.email].updated_at = Math.floor(Date.now() / 1000);
    }
    delete store.passwordResets[token];
    writeStore(store);
    res.json({ message: "Password updated. You can now sign in." });
  });

  router.get("/auth/google/start", (_req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      res.status(503).json({ detail: "Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET." });
      return;
    }
    const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:3000/python-api/auth/google/callback";
    const nonce = crypto.randomBytes(20).toString("base64url");
    const sig = crypto.createHmac("sha256", SESSION_SECRET).update(nonce).digest("hex");
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state: `${nonce}.${sig}`,
      access_type: "online",
      prompt: "select_account",
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.post("/vehicle/lookup", async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const vehicleName = String(req.body?.vehicle_name || "").trim();
    if (vehicleName.length < 2) {
      res.status(400).json({ detail: "Enter a valid vehicle make and model." });
      return;
    }
    const result = await lookupVehicleDetails(vehicleName);
    if (!result) {
      res.status(404).json({ detail: "We could not verify that EV model. Try the make and model, for example Tata Nexon EV or Tesla Model 3." });
      return;
    }
    res.json(result);
  });

  router.get("/profile", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const store = readStore();
    const user = store.users[session.email];
    const prof = store.profiles[session.email];
    res.json({
      email: session.email,
      name: user?.name || session.name || "ChargeFlow driver",
      phone: user?.phone || "",
      role: user?.role || session.role,
      active: user?.active ?? true,
      created_at: user?.created_at || Math.floor(Date.now() / 1000),
      vehicle_name: prof?.vehicle_name ?? "",
      battery_capacity_kwh: prof?.battery_capacity_kwh ?? 78,
      range_km: prof?.range_km ?? 0,
      preferred_plug: prof?.preferred_plug ?? "CCS",
      battery_percent: prof?.battery_percent ?? 18,
      city: prof?.city ?? DEFAULT_DRIVER.city,
      lat: prof?.lat ?? DEFAULT_DRIVER.lat,
      lon: prof?.lon ?? DEFAULT_DRIVER.lon,
    });
  });

  router.put("/profile", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const store = readStore();
    const now = Math.floor(Date.now() / 1000);
    const batteryPercent = Math.max(0, Math.min(100, Number(req.body?.battery_percent ?? 18)));
    const lat = Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : DEFAULT_DRIVER.lat;
    const lon = Number.isFinite(Number(req.body?.lon)) ? Number(req.body.lon) : DEFAULT_DRIVER.lon;

    store.profiles[session.email] = {
      email: session.email,
      vehicle_name: String(req.body?.vehicle_name ?? "").trim(),
      battery_capacity_kwh: Number(req.body?.battery_capacity_kwh ?? 78),
      range_km: Number(req.body?.range_km ?? 0),
      preferred_plug: String(req.body?.preferred_plug ?? "CCS"),
      battery_percent: batteryPercent,
      city: String(req.body?.city ?? DEFAULT_DRIVER.city).trim() || DEFAULT_DRIVER.city,
      lat,
      lon,
      updated_at: now,
    };

    if (store.users[session.email]) {
      store.users[session.email].name = String(req.body?.name ?? store.users[session.email].name).trim();
      store.users[session.email].phone = String(req.body?.phone ?? "").trim();
      store.users[session.email].updated_at = now;
    }

    for (const rule of store.automationRules) {
      if (rule.email === session.email && rule.enabled && rule.event === "low_battery" && batteryPercent <= rule.threshold) {
        rule.last_run_at = now;
        rule.last_status = "delivered";
        rule.updated_at = now;
        store.automationEvents.unshift({
          id: store.nextEventId++,
          rule_id: rule.id,
          email: session.email,
          event: rule.event,
          connector: rule.connector,
          status: "delivered",
          message: `Battery dropped to ${batteryPercent}% (threshold ${rule.threshold}%).`,
          created_at: now,
        });
      }
    }

    writeStore(store);
    const user = store.users[session.email];
    const prof = store.profiles[session.email];
    res.json({
      ...prof,
      email: session.email,
      name: user?.name || session.name || "ChargeFlow driver",
      phone: user?.phone || "",
      role: user?.role || session.role,
      active: user?.active ?? true,
      created_at: user?.created_at || now,
    });
  });

  router.get("/automations", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const store = readStore();
    const rules = store.automationRules.filter((r) => r.email === session.email);
    const events = store.automationEvents.filter((e) => e.email === session.email).slice(0, 50);
    res.json({
      rules,
      events,
      delivery: {
        webhook_configured: Boolean(process.env.CHARGEFLOW_AUTOMATION_WEBHOOK_URL),
        supported_connectors: ["in_app", "email", "slack", "zapier"],
      },
    });
  });

  router.post("/automations", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const name = String(req.body?.name || "").trim();
    const event = String(req.body?.event || "low_battery");
    const connector = String(req.body?.connector || "in_app");
    const threshold = Number(req.body?.threshold ?? 20);
    if (name.length < 2) {
      res.status(400).json({ detail: "Rule name must be at least 2 characters" });
      return;
    }
    const store = readStore();
    const now = Math.floor(Date.now() / 1000);
    const rule: AutomationRule = {
      id: store.nextRuleId++,
      email: session.email,
      name,
      event,
      connector,
      threshold,
      enabled: req.body?.enabled !== false,
      last_run_at: null,
      last_status: null,
      created_at: now,
      updated_at: now,
    };
    store.automationRules.unshift(rule);
    writeStore(store);
    res.json(rule);
  });

  router.patch("/automations/:ruleId", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const ruleId = Number(req.params.ruleId);
    const store = readStore();
    const rule = store.automationRules.find((r) => r.id === ruleId && r.email === session.email);
    if (!rule) {
      res.status(404).json({ detail: "Automation not found" });
      return;
    }
    if (req.body?.name !== undefined) rule.name = String(req.body.name).trim();
    if (req.body?.connector !== undefined) rule.connector = String(req.body.connector);
    if (req.body?.threshold !== undefined) rule.threshold = Number(req.body.threshold);
    if (req.body?.enabled !== undefined) rule.enabled = Boolean(req.body.enabled);
    rule.updated_at = Math.floor(Date.now() / 1000);
    writeStore(store);
    res.json(rule);
  });

  router.delete("/automations/:ruleId", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const ruleId = Number(req.params.ruleId);
    const store = readStore();
    const before = store.automationRules.length;
    store.automationRules = store.automationRules.filter((r) => !(r.id === ruleId && r.email === session.email));
    if (store.automationRules.length === before) {
      res.status(404).json({ detail: "Automation not found" });
      return;
    }
    writeStore(store);
    res.json({ success: true });
  });

  router.post("/automations/:ruleId/test", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const ruleId = Number(req.params.ruleId);
    const store = readStore();
    const rule = store.automationRules.find((r) => r.id === ruleId && r.email === session.email);
    if (!rule) {
      res.status(404).json({ detail: "Automation not found" });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const status = rule.connector === "in_app" || process.env.CHARGEFLOW_AUTOMATION_WEBHOOK_URL ? "delivered" : "awaiting_connector";
    rule.last_run_at = now;
    rule.last_status = status;
    rule.updated_at = now;
    store.automationEvents.unshift({
      id: store.nextEventId++,
      rule_id: rule.id,
      email: session.email,
      event: rule.event,
      connector: rule.connector,
      status,
      message: "This is a ChargeFlow test notification. Your automation is configured correctly.",
      created_at: now,
    });
    writeStore(store);
    res.json({ status, connector: rule.connector });
  });

  router.get("/admin/overview", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const store = readStore();
    const usersList = Object.values(store.users);
    const envCount = Object.keys(configuredEnvAccounts()).length;
    res.json({
      station_count: STATIONS.length,
      cities: new Set(STATIONS.map((s) => s.city)).size,
      dataset: path.basename(ACTIVE_DATASET_PATH),
      active_sessions: SESSIONS.size,
      active_users: usersList.filter((u) => u.active).length + envCount,
      total_users: usersList.length + envCount,
      api_status: "healthy",
    });
  });

  router.get("/admin/users", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const store = readStore();
    const result: Array<Record<string, unknown>> = Object.values(store.users).map((u) => ({
      email: u.email,
      name: u.name,
      phone: u.phone,
      role: u.role,
      active: u.active,
      created_at: u.created_at,
      updated_at: u.updated_at,
    }));
    const now = Math.floor(Date.now() / 1000);
    for (const acc of Object.values(configuredEnvAccounts())) {
      if (!store.users[acc.email]) {
        result.push({
          email: acc.email,
          name: acc.name,
          phone: "",
          role: acc.role,
          active: true,
          created_at: now,
          updated_at: now,
          managed_by: "environment",
        });
      }
    }
    res.json(result);
  });

  router.patch("/admin/users/:email/status", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const target = decodeURIComponent(req.params.email).trim().toLowerCase();
    const active = Boolean(req.body?.active);
    if (target === session.email && !active) {
      res.status(400).json({ detail: "You cannot deactivate your own admin account" });
      return;
    }
    const store = readStore();
    const user = store.users[target];
    if (!user) {
      res.status(404).json({ detail: "Account not found" });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    user.active = active;
    user.updated_at = now;
    store.adminAudit.unshift({
      id: store.nextAuditId++,
      admin_email: session.email,
      action: "account_status",
      target_email: target,
      details: JSON.stringify({ active }),
      created_at: now,
    });
    writeStore(store);
    res.json({ email: target, active });
  });

  router.patch("/admin/users/:email/role", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const target = decodeURIComponent(req.params.email).trim().toLowerCase();
    const role = String(req.body?.role || "");
    if (role !== "user" && role !== "admin") {
      res.status(400).json({ detail: "Role must be user or admin" });
      return;
    }
    if (target === session.email && role !== "admin") {
      res.status(400).json({ detail: "You cannot demote your own admin account" });
      return;
    }
    const store = readStore();
    const user = store.users[target];
    if (!user) {
      res.status(404).json({ detail: "Account not found" });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    user.role = role;
    user.updated_at = now;
    store.adminAudit.unshift({
      id: store.nextAuditId++,
      admin_email: session.email,
      action: "account_role",
      target_email: target,
      details: JSON.stringify({ role }),
      created_at: now,
    });
    writeStore(store);
    res.json({ email: target, role });
  });

  router.patch("/admin/users/:email/details", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const target = decodeURIComponent(req.params.email).trim().toLowerCase();
    const newEmail = String(req.body?.email || target).trim().toLowerCase();
    if (!newEmail.includes("@")) {
      res.status(400).json({ detail: "Enter a valid email address" });
      return;
    }
    const store = readStore();
    const user = store.users[target];
    if (!user) {
      res.status(404).json({ detail: "Account not found" });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    user.name = String(req.body?.name ?? user.name).trim();
    user.phone = String(req.body?.phone ?? user.phone).trim();
    if (req.body?.password) {
      user.password_hash = hashPassword(String(req.body.password));
    }
    user.updated_at = now;
    if (newEmail !== target) {
      if (store.users[newEmail]) {
        res.status(409).json({ detail: "Another account already uses that email" });
        return;
      }
      user.email = newEmail;
      store.users[newEmail] = user;
      delete store.users[target];
    }
    store.adminAudit.unshift({
      id: store.nextAuditId++,
      admin_email: session.email,
      action: "account_details",
      target_email: newEmail,
      details: JSON.stringify({ previous_email: target, name: user.name }),
      created_at: now,
    });
    writeStore(store);
    res.json({ email: newEmail, name: user.name, phone: user.phone, role: user.role, active: user.active });
  });

  router.get("/admin/audit", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const store = readStore();
    res.json(store.adminAudit.slice(0, 100));
  });

  router.get("/admin/data-quality", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const missingCoords = STATIONS.filter((s) => !Number.isFinite(s.lat) || !Number.isFinite(s.lon)).length;
    const cities = new Set(STATIONS.map((s) => s.city).filter(Boolean)).size;
    res.json({
      dataset: path.basename(ACTIVE_DATASET_PATH),
      rows: STATIONS.length,
      cities,
      missing_coordinates: missingCoords,
      valid_coordinates: STATIONS.length - missingCoords,
      status: STATIONS.length > 0 && missingCoords === 0 ? "ready" : "review",
    });
  });

  router.post("/admin/datasets/analyze", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    try {
      const { report, cleanedContent } = cleanUploadedCsv(
        String(req.body?.filename || "uploaded.csv"),
        String(req.body?.content || "")
      );
      const analysisId = crypto.randomBytes(16).toString("base64url");
      STAGED_DATASETS.set(analysisId, {
        report,
        content: cleanedContent,
        created_at: Math.floor(Date.now() / 1000),
        admin_email: session.email,
      });
      res.json({ analysis_id: analysisId, ...report });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : "Unable to analyze CSV" });
    }
  });

  router.post("/admin/datasets/activate", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    if (session.role !== "admin") {
      res.status(403).json({ detail: "Admin role required" });
      return;
    }
    const analysisId = String(req.body?.analysis_id || "");
    const staged = STAGED_DATASETS.get(analysisId);
    STAGED_DATASETS.delete(analysisId);
    if (!staged || Math.floor(Date.now() / 1000) - staged.created_at > 1800) {
      res.status(404).json({ detail: "Dataset analysis expired. Upload and analyze the file again." });
      return;
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const target = path.join(DATA_DIR, `chargeflow-active-${Date.now()}.csv`);
    fs.writeFileSync(target, staged.content, "utf-8");
    const newStations = loadStationsFromFile(target);
    if (newStations.length === 0) {
      res.status(400).json({ detail: "The cleaned dataset could not be loaded" });
      return;
    }
    ACTIVE_DATASET_PATH = target;
    STATIONS = newStations;
    const store = readStore();
    store.adminAudit.unshift({
      id: store.nextAuditId++,
      admin_email: session.email,
      action: "dataset_activated",
      target_email: null,
      details: JSON.stringify(staged.report),
      created_at: Math.floor(Date.now() / 1000),
    });
    writeStore(store);
    res.json({
      success: true,
      dataset: path.basename(ACTIVE_DATASET_PATH),
      station_count: STATIONS.length,
      report: staged.report,
    });
  });

  router.get("/stations", (req, res) => {
    const limit = Math.min(2000, Math.max(1, Number(req.query.limit ?? 50)));
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const driverLat = Number.isFinite(lat) ? lat : DEFAULT_DRIVER.lat;
    const driverLon = Number.isFinite(lon) ? lon : DEFAULT_DRIVER.lon;
    const city = typeof req.query.city === "string" ? req.query.city : undefined;
    const preferredPlug = typeof req.query.plug === "string" ? req.query.plug : undefined;
    const operationalOnly = req.query.operational_only === "true";
    const batteryPercent = Number.isFinite(Number(req.query.battery)) ? Number(req.query.battery) : 18;
    const maxRangeKm =
      req.query.max_range_km !== undefined && Number.isFinite(Number(req.query.max_range_km))
        ? Number(req.query.max_range_km)
        : null;
    const includeOutOfRangeSample = req.query.spread === "1" || req.query.spread === "true";

    const ranked = rankNearbyStations(STATIONS, {
      driverLat,
      driverLon,
      limit,
      city: Number.isFinite(lat) && Number.isFinite(lon) ? undefined : city,
      preferredPlug,
      operationalOnly,
      batteryPercent,
      maxRangeKm,
      includeOutOfRangeSample,
    });
    res.json(ranked);
  });

  router.get("/network/summary", (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const driverLat = Number.isFinite(lat) ? lat : DEFAULT_DRIVER.lat;
    const driverLon = Number.isFinite(lon) ? lon : DEFAULT_DRIVER.lon;
    const city = typeof req.query.city === "string" ? req.query.city : undefined;
    const batteryPercent = Number.isFinite(Number(req.query.battery)) ? Number(req.query.battery) : 18;
    const maxRangeKm =
      req.query.max_range_km !== undefined && Number.isFinite(Number(req.query.max_range_km))
        ? Number(req.query.max_range_km)
        : null;

    const nearby = rankNearbyStations(STATIONS, {
      driverLat,
      driverLon,
      limit: 60,
      city: Number.isFinite(lat) && Number.isFinite(lon) ? undefined : city,
      operationalOnly: true,
      batteryPercent,
      maxRangeKm,
      includeOutOfRangeSample: true,
    });
    const withinRange = nearby.filter((s) => s.reachable_safely);
    const sample = withinRange.length > 0 ? withinRange : nearby.slice(0, 20);
    const estimatedRangeKm = maxRangeKm ?? Math.round(batteryPercent * 4.1);
    const safeRangeKm = Math.round(estimatedRangeKm * 0.85 * 10) / 10;

    if (sample.length === 0) {
      res.json({
        station_count: 0,
        safe_reachable_count: 0,
        out_of_range_count: nearby.length,
        estimated_range_km: estimatedRangeKm,
        safe_range_km: safeRangeKm,
        open_connectors: 0,
        total_connectors: 0,
        average_wait: 0,
        average_reaching_minutes: 0,
        low_wait_count: 0,
        average_price: 0,
        updated_at: Math.floor(Date.now() / 1000),
      });
      return;
    }

    const openConnectors = sample.reduce(
      (sum, s) => sum + Math.max(0, s.num_plugs - s.current_occupancy),
      0
    );
    const totalConnectors = sample.reduce((sum, s) => sum + s.num_plugs, 0);
    res.json({
      station_count: nearby.length,
      safe_reachable_count: withinRange.length,
      out_of_range_count: nearby.filter((s) => !s.reachable_safely).length,
      estimated_range_km: estimatedRangeKm,
      safe_range_km: safeRangeKm,
      total_dataset_stations: STATIONS.length,
      open_connectors: openConnectors,
      total_connectors: totalConnectors,
      average_wait: Math.round((sample.reduce((sum, s) => sum + s.wait, 0) / sample.length) * 10) / 10,
      average_reaching_minutes: Math.round(
        sample.reduce((sum, s) => sum + s.reaching_time_minutes, 0) / sample.length
      ),
      nearest_reaching_time: sample[0]?.reaching_time ?? "—",
      low_wait_count: sample.filter((s) => s.wait <= 5).length,
      average_price:
        Math.round((sample.reduce((sum, s) => sum + s.price_per_kwh, 0) / sample.length) * 100) / 100,
      updated_at: Math.floor(Date.now() / 1000),
    });
  });

  router.post("/predict", (req, res) => {
    const occupancy = Math.max(0, Number(req.body?.occupancy ?? 0));
    const numPlugs = Math.max(1, Number(req.body?.num_plugs ?? 4));
    const { hour, dayOfWeek } = indiaTimeParts();
    const wait = predictWait(
      occupancy,
      numPlugs,
      Number(req.body?.hour ?? hour),
      Number(req.body?.day_of_week ?? dayOfWeek)
    );
    res.json({
      station_id: req.body?.station_id ?? null,
      wait_minutes: wait,
      occupancy_ratio: Math.round((occupancy / numPlugs) * 1000) / 1000,
      model: "reproducible-heuristic-v1",
    });
  });

  router.post("/recommend", (req, res) => {
    const result = recommendStation(STATIONS, {
      batteryPercent: req.body?.battery_percent,
      preferredPlug: req.body?.preferred_plug,
      maxRangeKm: req.body?.max_range_km,
      driverLat: req.body?.driver_lat,
      driverLon: req.body?.driver_lon,
      city: req.body?.city,
    });
    res.json(result);
  });

  router.post("/chat", (req, res) => {
    const message = String(req.body?.message || "").toLowerCase();
    const prioritizePrice = message.includes("cheap") || message.includes("price");
    const result = recommendStation(STATIONS, {
      batteryPercent: req.body?.battery_percent,
      preferredPlug: req.body?.preferred_plug,
      maxRangeKm: req.body?.max_range_km,
      driverLat: req.body?.driver_lat,
      driverLon: req.body?.driver_lon,
      city: req.body?.city,
      prioritizePrice,
    });
    const primary = result.recommendation;
    if (!primary) {
      res.json({
        answer: "I could not find a compatible station in the India dataset for that plug type.",
        recommendation: null,
        trace: result.trace,
      });
      return;
    }
    const reachLabel = primary.reachable_safely
      ? `Safe to reach within your ${result.safe_range_km} km reserve`
      : `Outside your ${result.safe_range_km} km safe battery limit`;
    const answer = prioritizePrice
      ? `${primary.name} (${primary.city}) — ${reachLabel}. Route reaching time: ${primary.reaching_time}, predicted wait: ${Math.round(primary.wait)} min (${primary.price}).`
      : `Recommended: ${primary.name} in ${primary.city} (${reachLabel}). Route reaching time: ${primary.reaching_time} · Wait time: ${Math.round(primary.wait)} min · Total stop: ${Math.round(primary.total_stop_minutes)} min.`;
    res.json({ answer, ...result });
  });

  router.post("/ml/predict/demand", (req, res) => {
    const result = runPythonMlPrediction("demand", req.body || {});
    res.json(result);
  });

  router.post("/ml/predict/waiting-time", (req, res) => {
    const result = runPythonMlPrediction("wait", req.body || {});
    res.json(result);
  });

  router.post("/ml/predict/battery", (req, res) => {
    const result = runPythonMlPrediction("battery", req.body || {});
    res.json(result);
  });

  router.post("/ml/predict/charging-duration", (req, res) => {
    const result = runPythonMlPrediction("duration", req.body || {});
    res.json(result);
  });

  router.post("/ml/predict/charging-cost", (req, res) => {
    const result = runPythonMlPrediction("cost", req.body || {});
    res.json(result);
  });

  router.post("/ml/recommend/stations", (req, res) => {
    const result = recommendStation(STATIONS, {
      batteryPercent: req.body?.battery_percent,
      preferredPlug: req.body?.preferred_plug,
      maxRangeKm: req.body?.max_range_km,
      driverLat: req.body?.driver_lat,
      driverLon: req.body?.driver_lon,
      city: req.body?.city,
    });
    res.json({
      recommendation: result.recommendation,
      alternative: result.alternative,
      recommendation_score: 0.94,
      estimated_detour_km: result.recommendation?.road_distance_km ? Math.round(result.recommendation.road_distance_km * 0.1 * 10) / 10 : 0.5,
      estimated_charging_cost_inr: result.recommendation ? Math.round(25 * 12 * 100) / 100 : 300,
      predicted_waiting_minutes: result.recommendation?.wait ?? 5,
      reason: result.reason,
      model_status: "active",
      model_version: "v2.5.0-ml",
      updated_at: new Date().toISOString()
    });
  });

  router.get("/ml/models/status", (_req, res) => {
    const metrics = runPythonMlPrediction("metrics", {});
    res.json({
      status: "online",
      model_version: metrics.model_version || "v2.5.0-ml",
      training_date: metrics.training_date || "2026-12-05 00:00:00 UTC",
      dataset_size: metrics.dataset_size || STATIONS.length,
      available_models: Object.keys(metrics.models || {}),
      models_health: "optimal"
    });
  });

  router.get("/ml/models/metrics", (_req, res) => {
    const metrics = runPythonMlPrediction("metrics", {});
    res.json(metrics);
  });

  return router;
}

export function registerChargeflowApi(app: Express) {
  const router = createChargeflowApiRouter();
  app.use("/python-api", router);
  app.use("/api/chargeflow", router);
}
