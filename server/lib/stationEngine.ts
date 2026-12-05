import fs from "node:fs";
import path from "node:path";

export type RawStation = {
  id: string;
  name: string;
  state: string;
  city: string;
  area: string;
  address: string;
  operator: string;
  status: string;
  operational: boolean;
  lat: number;
  lon: number;
  num_plugs: number;
  current_occupancy: number;
  plug_types: string[];
  type: string;
  charging_rate_kw: number;
  charging_rate: string;
  price_per_kwh: number;
  price: string;
  plugs: string;
  source_type: string;
};

export type ComputedStation = RawStation & {
  distance_km: number;
  road_distance_km: number;
  distance: string;
  drive_minutes: number;
  reaching_time_minutes: number;
  reaching_time: string;
  wait: number;
  wait_minutes: number;
  total_stop_minutes: number;
  wait_prediction: string;
  estimated_range_km: number;
  safe_range_km: number;
  reachable_safely: boolean;
  reach_status: "safe" | "out_of_range";
  reach_color: "green" | "red";
};

export const DEFAULT_DRIVER = {
  lat: 9.9312,
  lon: 76.2673,
  city: "Kochi",
  country: "India",
};

export function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      values.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radiusKm = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  const km = 2 * radiusKm * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(km * 10) / 10;
}

export function computeSafeReachKm(estimatedRangeKm: number): number {
  if (!Number.isFinite(estimatedRangeKm) || estimatedRangeKm <= 0) return 0;
  return Math.round(estimatedRangeKm * 0.85 * 10) / 10;
}

export function estimateReachingMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 2;
  const roadDistanceKm = distanceKm * 1.25;
  if (distanceKm <= 5) {
    return Math.max(2, Math.round((roadDistanceKm / 22) * 60));
  }
  if (distanceKm <= 25) {
    return Math.max(10, Math.round((roadDistanceKm / 32) * 60));
  }
  return Math.max(30, Math.round((roadDistanceKm / 55) * 60));
}

export function formatReachingTime(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hours} hr` : `${hours} hr ${mins} min`;
}

export function predictWait(
  occupancy: number,
  numPlugs: number,
  hour = 9,
  dayOfWeek = 1
): number {
  const safePlugs = Math.max(1, numPlugs);
  const ratio = Math.max(0, Math.min(1, occupancy / safePlugs));
  const peakBonus = [7, 8, 9, 17, 18, 19].includes(hour) ? 3.0 : 0.0;
  const weekendBonus = [5, 6].includes(dayOfWeek) ? 1.5 : 0.0;
  return Math.round(Math.max(2.0, ratio * 18 + peakBonus + weekendBonus) * 10) / 10;
}

export function indiaTimeParts(now: Date = new Date()): { hour: number; dayOfWeek: number } {
  const istString = now.toLocaleString("en-US", {
    timeZone: "Asia/Kolkata",
    hour12: false,
    weekday: "short",
    hour: "2-digit",
  });
  const [weekdayRaw, hourRaw] = istString.split(/[\s,]+/).filter(Boolean);
  const weekdayMap: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  const parsedHour = Number.parseInt(hourRaw ?? "9", 10);
  return {
    hour: Number.isFinite(parsedHour) ? parsedHour % 24 : 9,
    dayOfWeek: weekdayMap[weekdayRaw ?? "Tue"] ?? 1,
  };
}

function cleanText(value: string | undefined, fallback = ""): string {
  const trimmed = (value ?? "")
    .replace(/[`'"]+$/g, "")
    .replace(/^[`'"]+/g, "")
    .replace(/\bNew Dehi\b/gi, "New Delhi")
    .replace(/\bKeral\b/gi, "Kerala")
    .trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown") return fallback;
  return trimmed;
}

function titleCase(value: string): string {
  return value.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function inferConnectorProfile(params: {
  name: string;
  operator: string;
  chargingPoints: number;
  sourceType: string;
}): {
  plugTypes: string[];
  typeLabel: string;
  chargingRateKw: number;
  pricePerKwh: number;
} {
  const haystack = `${params.name} ${params.operator}`.toLowerCase();
  const isTwoWheeler =
    haystack.includes("2 ev wheeler") ||
    haystack.includes("e rickshaw") ||
    haystack.includes("e-rickshaw") ||
    haystack.includes("scooter") ||
    haystack.includes("bolt.earth");

  const isFastDc =
    params.sourceType.trim() === "12" ||
    (!isTwoWheeler &&
      (params.chargingPoints >= 2 ||
        /tata power|chargezone|zeon|statiq|jio-?bp|adani|go ec|chargemod|bpcl|hpcl|hindustan petroleum|eesl|relux|hydra|super|fast|\bdc\b/.test(
          haystack
        )));

  if (isFastDc) {
    const rateKw = /\b160\s*kw\b/i.test(haystack)
      ? 160
      : /\b120\s*kw\b/i.test(haystack)
        ? 120
        : /super/i.test(haystack)
          ? 90
          : 60;
    return {
      plugTypes: ["CCS", "DC Fast", "Type 2"],
      typeLabel: "CCS · DC Fast",
      chargingRateKw: rateKw,
      pricePerKwh: 12,
    };
  }

  return {
    plugTypes: ["Type 2", "AC"],
    typeLabel: "Type 2 · AC",
    chargingRateKw: isTwoWheeler ? 7.4 : 22,
    pricePerKwh: 8,
  };
}

export function parseStationsCsvContent(csvContent: string): RawStation[] {
  const lines = csvContent
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];

  const rawHeaders = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const rows: RawStation[] = [];
  const { hour, dayOfWeek } = indiaTimeParts();

  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]);
    if (values.length < 3) continue;
    const record: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c += 1) {
      record[rawHeaders[c]] = (values[c] ?? "").trim();
    }

    const lat = Number(record.latitude ?? record.lattitude ?? record.lat);
    const lon = Number(record.longitude ?? record.lon ?? record.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180 ||
      (lat === 0 && lon === 0)
    ) {
      continue;
    }

    const rawName = (record.station_name || record.name || "EV Charging Station").trim();
    const rawCity = cleanText(record.city);
    const rawState = cleanText(record.state, "India");
    const rawOperator = cleanText(record.operator);
    const rawAddress = cleanText(record.address || record.location);
    const rawStatus = (record.status || "Operational").trim();
    const operational =
      rawStatus.toLowerCase() === "operational" ||
      rawStatus.toLowerCase().includes("partly operational");

    const rawPoints = Number.parseInt(record.charging_points || "", 10);
    const sourceType = (record.type || "").trim();
    const numPlugs =
      Number.isFinite(rawPoints) && rawPoints > 0
        ? Math.min(rawPoints, 24)
        : sourceType === "12"
          ? 6
          : 4;

    const connector = inferConnectorProfile({
      name: rawName,
      operator: rawOperator,
      chargingPoints: numPlugs,
      sourceType,
    });

    const cityDisplay = titleCase(rawCity || rawState || "India");
    const areaParts = [
      rawCity ? titleCase(rawCity) : "",
      rawState && rawState.toLowerCase() !== rawCity.toLowerCase() ? rawState : "",
      rawOperator || "",
    ].filter(Boolean);
    const area = (rawAddress || areaParts.slice(0, 2).join(" · ") || "India EV Network").slice(
      0,
      56
    );
    const address =
      rawAddress ||
      [rawCity ? titleCase(rawCity) : "", rawState, rawOperator].filter(Boolean).join(", ");

    const stationIdRaw = (record.station_id || "").trim();
    const id = stationIdRaw ? `IN-${stationIdRaw}` : `IN-${String(i).padStart(4, "0")}`;

    const occupied = operational
      ? numPlugs === 1
        ? (i % 4 === 0 ? 1 : 0)
        : (i * 3 + cityDisplay.length) % numPlugs
      : numPlugs;

    predictWait(occupied, numPlugs, hour, dayOfWeek);

    rows.push({
      id,
      name: rawName,
      state: rawState,
      city: cityDisplay,
      area,
      address,
      operator: rawOperator || "ChargeFlow Partner",
      status: rawStatus,
      operational,
      lat,
      lon,
      num_plugs: numPlugs,
      current_occupancy: occupied,
      plug_types: connector.plugTypes,
      type: connector.typeLabel,
      charging_rate_kw: connector.chargingRateKw,
      charging_rate: `Up to ${connector.chargingRateKw} kW`,
      price_per_kwh: connector.pricePerKwh,
      price: `₹${connector.pricePerKwh}/kWh`,
      plugs: `${Math.max(0, numPlugs - occupied)} / ${numPlugs} free`,
      source_type: sourceType || (connector.plugTypes.includes("CCS") ? "12" : "6"),
    });
  }

  return rows;
}

export function loadStationsFromFile(filePath: string): RawStation[] {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, "utf-8");
  return parseStationsCsvContent(content);
}

export function resolveDefaultDatasetPath(cwd: string = process.cwd()): string {
  const kagglePath = path.resolve(
    cwd,
    "public/assets/aistudio/ev_charging_stations_india_cleaned_9559d40b.csv"
  );
  if (fs.existsSync(kagglePath)) return kagglePath;
  return path.resolve(cwd, "data/ev-charging-stations-india.csv");
}

export function enrichStationForDriver(
  station: RawStation,
  driverLat: number,
  driverLon: number,
  now: Date = new Date(),
  estimatedRangeKm = 74
): ComputedStation {
  const { hour, dayOfWeek } = indiaTimeParts(now);
  const distanceKm = haversineKm(driverLat, driverLon, station.lat, station.lon);
  const roadDistanceKm = Math.round(distanceKm * 1.25 * 10) / 10;
  const reachingMinutes = estimateReachingMinutes(distanceKm);
  const wait = station.operational
    ? predictWait(station.current_occupancy, station.num_plugs, hour, dayOfWeek)
    : 45;
  const safeRangeKm = computeSafeReachKm(estimatedRangeKm);
  const reachableSafely = station.operational && roadDistanceKm <= safeRangeKm;

  return {
    ...station,
    distance_km: distanceKm,
    road_distance_km: roadDistanceKm,
    distance: `${distanceKm.toFixed(1)} km`,
    drive_minutes: reachingMinutes,
    reaching_time_minutes: reachingMinutes,
    reaching_time: formatReachingTime(reachingMinutes),
    wait,
    wait_minutes: wait,
    total_stop_minutes: Math.round((reachingMinutes + wait) * 10) / 10,
    wait_prediction: station.operational
      ? "Predicted from occupancy, connector count, hour and day"
      : `Station status: ${station.status}`,
    estimated_range_km: Math.round(estimatedRangeKm * 10) / 10,
    safe_range_km: safeRangeKm,
    reachable_safely: reachableSafely,
    reach_status: reachableSafely ? "safe" : "out_of_range",
    reach_color: reachableSafely ? "green" : "red",
  };
}

export function rankNearbyStations(
  stations: RawStation[],
  options: {
    driverLat: number;
    driverLon: number;
    limit?: number;
    city?: string;
    preferredPlug?: string;
    operationalOnly?: boolean;
    batteryPercent?: number;
    maxRangeKm?: number | null;
    includeOutOfRangeSample?: boolean;
    now?: Date;
  }
): ComputedStation[] {
  const {
    driverLat,
    driverLon,
    limit = 50,
    city,
    preferredPlug,
    operationalOnly = false,
    batteryPercent = 18,
    maxRangeKm = null,
    includeOutOfRangeSample = false,
    now = new Date(),
  } = options;

  const estimatedRangeKm =
    maxRangeKm != null && Number.isFinite(maxRangeKm) && maxRangeKm >= 0
      ? Number(maxRangeKm)
      : Math.max(0, batteryPercent) * 4.1;

  let pool = stations;
  if (operationalOnly) {
    const op = pool.filter((s) => s.operational);
    if (op.length > 0) pool = op;
  }

  if (preferredPlug && preferredPlug.toUpperCase() !== "ALL") {
    const target = preferredPlug.toUpperCase();
    const plugMatched = pool.filter((s) =>
      s.plug_types.some((p) => p.toUpperCase().includes(target))
    );
    if (plugMatched.length > 0) pool = plugMatched;
  }

  let computed = pool.map((s) =>
    enrichStationForDriver(s, driverLat, driverLon, now, estimatedRangeKm)
  );

  if (city && city.trim()) {
    const query = city.trim().toLowerCase();
    const nearbyOrCity = computed.filter(
      (s) =>
        s.distance_km <= 60 ||
        s.city.toLowerCase().includes(query) ||
        s.state.toLowerCase().includes(query) ||
        s.area.toLowerCase().includes(query)
    );
    if (nearbyOrCity.length >= 6) {
      computed = nearbyOrCity;
    }
  }

  computed.sort((a, b) => {
    if (a.operational !== b.operational) return a.operational ? -1 : 1;
    if (a.distance_km !== b.distance_km) return a.distance_km - b.distance_km;
    return a.total_stop_minutes - b.total_stop_minutes;
  });

  const maxLimit = Math.max(1, Math.min(2000, limit));
  if (!includeOutOfRangeSample) {
    return computed.slice(0, maxLimit);
  }

  const closestBudget = Math.max(1, Math.min(maxLimit, maxLimit - 8));
  const closest = computed.slice(0, closestBudget);
  const selectedIds = new Set(closest.map((s) => s.id));
  const outOfRangeTail = computed
    .filter((s) => !s.reachable_safely && !selectedIds.has(s.id))
    .slice(0, Math.max(0, maxLimit - closest.length));

  return [...closest, ...outOfRangeTail];
}

export function recommendStation(
  stations: RawStation[],
  params: {
    batteryPercent?: number;
    preferredPlug?: string;
    maxRangeKm?: number | null;
    driverLat?: number;
    driverLon?: number;
    city?: string | null;
    prioritizePrice?: boolean;
    now?: Date;
  }
) {
  const battery = Math.max(0, Math.min(100, Number(params.batteryPercent ?? 18)));
  const preferredPlug = (params.preferredPlug || "CCS").trim().toUpperCase();
  const driverLat = Number.isFinite(params.driverLat) ? Number(params.driverLat) : DEFAULT_DRIVER.lat;
  const driverLon = Number.isFinite(params.driverLon) ? Number(params.driverLon) : DEFAULT_DRIVER.lon;
  const reachableRange =
    params.maxRangeKm != null && Number.isFinite(params.maxRangeKm) && params.maxRangeKm >= 0
      ? Number(params.maxRangeKm)
      : battery * 4.1;
  const safeRangeKm = computeSafeReachKm(reachableRange);
  const now = params.now ?? new Date();

  const operationalPool = stations.filter((s) => s.operational);
  const basePool = operationalPool.length > 0 ? operationalPool : stations;

  let compatible = basePool.filter((s) =>
    s.plug_types.some((p) => p.toUpperCase().includes(preferredPlug))
  );
  if (compatible.length === 0) {
    compatible = basePool;
  }

  const enriched = compatible.map((s) =>
    enrichStationForDriver(s, driverLat, driverLon, now, reachableRange)
  );
  const safeStations = enriched.filter((s) => s.reachable_safely);
  const outOfRangeCount = enriched.length - safeStations.length;
  const allOutOfRange = safeStations.length === 0;

  const candidatePool = allOutOfRange
    ? [...enriched].sort((a, b) => a.distance_km - b.distance_km).slice(0, 8)
    : safeStations;

  const ranked = [...candidatePool].sort((a, b) => {
    if (params.prioritizePrice && a.price_per_kwh !== b.price_per_kwh) {
      return a.price_per_kwh - b.price_per_kwh;
    }
    return a.total_stop_minutes - b.total_stop_minutes;
  });

  const primary = ranked[0] ?? null;
  const alternative =
    ranked.find((s) => s.id !== primary?.id && s.price_per_kwh <= (primary?.price_per_kwh ?? 99)) ??
    ranked[1] ??
    null;

  return {
    recommendation: primary,
    alternative,
    estimated_range_km: Math.round(reachableRange * 10) / 10,
    safe_range_km: safeRangeKm,
    safe_reachable_count: safeStations.length,
    out_of_range_count: outOfRangeCount,
    all_out_of_range: allOutOfRange,
    reason: primary
      ? allOutOfRange
        ? `Beyond safe battery reach (${safeRangeKm} km safe limit): nearest station requires ${primary.road_distance_km} km road distance (~${primary.reaching_time} route + ${Math.round(primary.wait)} min wait).`
        : `Safe to reach within your ${safeRangeKm} km safe battery reserve: ${primary.reaching_time} route reaching time + ${Math.round(primary.wait)} min predicted wait (${primary.distance}).`
      : "No compatible stations found in the active dataset.",
    driver: {
      lat: driverLat,
      lon: driverLon,
      city: params.city || DEFAULT_DRIVER.city,
      country: "India",
      battery_percent: battery,
      estimated_range_km: Math.round(reachableRange * 10) / 10,
      safe_range_km: safeRangeKm,
    },
    trace: [
      {
        tool_name: "get_driver_battery_status",
        args: {
          battery_percent: battery,
          estimated_range_km: Math.round(reachableRange * 10) / 10,
          safe_range_km: safeRangeKm,
        },
        result: `${battery}% battery · ${Math.round(reachableRange)} km est. range (${safeRangeKm} km safe reach with 15% buffer)`,
      },
      {
        tool_name: "calculate_route_distance",
        args: { driver_lat: driverLat, driver_lon: driverLon, safe_count: safeStations.length, out_of_range_count: outOfRangeCount },
        result: `${safeStations.length} green (safe to reach) · ${outOfRangeCount} red (beyond safe range)`,
      },
      {
        tool_name: "predict_station_wait_time",
        args: { candidate_count: candidatePool.length },
        result: `Route reaching time & predicted wait computed across ${candidatePool.length} compatible stations`,
      },
      {
        tool_name: "recommendation_guardrail",
        args: { preferred_plug: preferredPlug, safe_range_km: safeRangeKm },
        result: primary
          ? allOutOfRange
            ? `Warning: 0 safely reachable · nearest ${primary.name} (${primary.reaching_time} route, ${Math.round(primary.wait)}m wait)`
            : `${primary.name} selected: ${primary.reaching_time} route reaching time + ${Math.round(primary.wait)} min wait`
          : "No station matched guardrails",
      },
    ],
  };
}

export function cleanUploadedCsv(filename: string, content: string) {
  const safeName = path.basename(filename || "uploaded-dataset.csv");
  if (!safeName.toLowerCase().endsWith(".csv")) {
    throw new Error("Only CSV datasets are supported");
  }

  const lines = content
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("No valid station rows remained after cleaning");
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const hasLat = headers.includes("latitude") || headers.includes("lattitude") || headers.includes("lat");
  const hasLon = headers.includes("longitude") || headers.includes("lon") || headers.includes("lng");
  const hasName = headers.includes("station_name") || headers.includes("name") || headers.includes("station");

  if (!hasLat || !hasLon || !hasName) {
    throw new Error("Missing required columns: station_name/name, latitude, longitude");
  }

  const seen = new Set<string>();
  const cleanedRows: string[][] = [];
  let rejected = 0;
  let duplicates = 0;
  const cities = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const vals = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      rec[headers[c]] = (vals[c] ?? "").trim();
    }

    const stationId = rec.station_id || String(i);
    const name = (rec.station_name || rec.name || rec.station || "").trim();
    const city = (rec.city || "Unknown").trim();
    const state = (rec.state || "India").trim();
    const country = (rec.country || "India").trim();
    const lat = Number(rec.latitude ?? rec.lattitude ?? rec.lat);
    const lon = Number(rec.longitude ?? rec.lon ?? rec.lng);
    const points = rec.charging_points || (rec.type === "12" ? "6" : "2");
    const status = rec.status || "Operational";
    const operator = rec.operator || "Unknown";

    if (
      !name ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      rejected += 1;
      continue;
    }

    const key = `${name.toLowerCase()}|${lat.toFixed(6)}|${lon.toFixed(6)}`;
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    if (city.toLowerCase() !== "unknown") cities.add(titleCase(city));

    const escapeCsv = (v: string) =>
      v.includes(",") || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;

    cleanedRows.push(
      [
        stationId,
        name,
        city,
        state,
        country,
        lat.toFixed(6),
        lon.toFixed(6),
        points,
        status,
        operator,
      ].map(escapeCsv)
    );
  }

  if (cleanedRows.length === 0) {
    throw new Error("No valid station rows remained after cleaning");
  }

  const outHeader =
    "station_id,station_name,city,state,country,latitude,longitude,charging_points,status,operator";
  const cleanedContent = [outHeader, ...cleanedRows.map((r) => r.join(","))].join("\n");

  return {
    report: {
      filename: safeName,
      input_rows: lines.length - 1,
      clean_rows: cleanedRows.length,
      rejected_rows: rejected,
      duplicate_rows: duplicates,
      columns: outHeader.split(","),
      cities: cities.size,
      status: rejected === 0 ? "ready" : "ready_with_cleaning",
      cleaning: [
        "trimmed whitespace",
        "validated coordinate ranges",
        "removed duplicate station-coordinate rows",
        "standardized Kaggle schema columns",
      ],
    },
    cleanedContent,
  };
}
