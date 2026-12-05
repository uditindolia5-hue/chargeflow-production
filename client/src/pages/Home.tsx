import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Activity,
  ArrowUpRight,
  BatteryCharging,
  CarFront,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Crosshair,
  Gauge,
  GitBranch,
  Layers3,
  Lightbulb,
  LocateFixed,
  LogOut,
  Mail,
  MapPin,
  Menu,
  MessageSquareText,
  Navigation,
  PlugZap,
  Phone,
  Radar,
  Route,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  TimerReset,
  TrendingDown,
  X,
  Zap,
  Star,
} from "lucide-react";
import { API_BASE } from "@/lib/api";
import { clearSession, getSession } from "@/lib/auth";
import { LoadingDots } from "@/components/LoadingDots";
import { MapView } from "@/components/Map";
import { NearbyStationsModal } from "@/components/NearbyStationsModal";

type Station = {
  id: string;
  name: string;
  area: string;
  distance: string;
  distanceKm?: number;
  roadDistanceKm?: number;
  drive: string;
  reachingTime?: string;
  reachingMinutes?: number;
  wait: number;
  price: string;
  chargingRate: string;
  plugs: string;
  type: string;
  operator?: string;
  status?: string;
  operational?: boolean;
  reachableSafely?: boolean;
  reachStatus?: "safe" | "out_of_range";
  reachColor?: "green" | "red";
  tone: "mint" | "amber" | "coral";
  x: number;
  y: number;
  selected?: boolean;
  address?: string;
  connectors?: string;
  occupancy?: string;
  stationLat?: number;
  stationLon?: number;
};

type LocationContext = { label: string; city: string; lat: number; lon: number };
type NetworkSummary = {
  station_count: number;
  safe_reachable_count?: number;
  out_of_range_count?: number;
  estimated_range_km?: number;
  safe_range_km?: number;
  open_connectors: number;
  total_connectors: number;
  average_wait: number;
  low_wait_count: number;
  average_price: number;
  nearest_reaching_time?: string;
  updated_at: number;
};
type RouteRecord = { id: string; stationId: string; stationName: string; city: string; wait: number; distance: string; reachingTime?: string; createdAt: string };

const LOCATION_PRESETS: LocationContext[] = [
  { label: "Kochi", city: "Kochi", lat: 9.9312, lon: 76.2673 },
  { label: "Bhubaneswar", city: "Bhubaneswar", lat: 20.2961, lon: 85.8245 },
  { label: "Kozhikode", city: "Kozhikode", lat: 11.2588, lon: 75.7804 },
  { label: "Chennai", city: "Chennai", lat: 13.0827, lon: 80.2707 },
  { label: "Pune", city: "Pune", lat: 18.5204, lon: 73.8567 },
  { label: "New Delhi", city: "New Delhi", lat: 28.6139, lon: 77.209 },
  { label: "Bengaluru", city: "Bengaluru", lat: 12.9716, lon: 77.5946 },
  { label: "Mumbai", city: "Mumbai", lat: 19.076, lon: 72.8777 },
];

function nearestPreset(lat: number, lon: number): LocationContext {
  return LOCATION_PRESETS.reduce((closest, preset) => {
    const currentDistance = Math.hypot(lat - preset.lat, lon - preset.lon);
    const closestDistance = Math.hypot(lat - closest.lat, lon - closest.lon);
    return currentDistance < closestDistance ? preset : closest;
  }, LOCATION_PRESETS[0]);
}

type TraceItem = {
  tool: string;
  detail: string;
  result: string;
  status: "complete" | "warning";
};

type ApiTrace = { tool_name: string; args: Record<string, unknown>; result: string };

type PythonRecommendation = {
  recommendation: { id?: string; name: string; drive_minutes: number; wait: number; distance?: string; reaching_time?: string; reachable_safely?: boolean } | null;
  alternative: { name: string; price?: string; distance?: string } | null;
  estimated_range_km?: number;
  safe_range_km?: number;
  safe_reachable_count?: number;
  out_of_range_count?: number;
  all_out_of_range?: boolean;
  reason: string;
};

const PYTHON_API_BASE = API_BASE;
const SUPPORT_PHONE = import.meta.env.VITE_CHARGEFLOW_SUPPORT_PHONE ?? "+91 1800 123 4567";
const SUPPORT_EMAIL = import.meta.env.VITE_CHARGEFLOW_SUPPORT_EMAIL ?? "uditindolia5@gmail.com";

const fallbackStations: Station[] = [
  { id: "STN-001", name: "KSEB Ernakulam Hub", area: "Kochi · Kerala", distance: "1.4 km", distanceKm: 1.4, roadDistanceKm: 1.8, drive: "4 min", reachingTime: "4 min", reachingMinutes: 4, wait: 4, price: "₹12/kWh", chargingRate: "Up to 60 kW", plugs: "4 / 6 free", type: "CCS · DC Fast", operator: "KSEB", status: "Operational", operational: true, reachableSafely: true, reachStatus: "safe", reachColor: "green", tone: "mint", x: 68, y: 34, stationLat: 9.939, stationLon: 76.271, selected: true },
  { id: "STN-002", name: "Zeon Marine Drive", area: "Kochi · Kerala", distance: "2.3 km", distanceKm: 2.3, roadDistanceKm: 2.9, drive: "6 min", reachingTime: "6 min", reachingMinutes: 6, wait: 7, price: "₹14/kWh", chargingRate: "Up to 60 kW", plugs: "3 / 6 free", type: "CCS · DC Fast", operator: "Zeon Charging", status: "Operational", operational: true, reachableSafely: true, reachStatus: "safe", reachColor: "green", tone: "mint", x: 42, y: 56, stationLat: 9.972, stationLon: 76.276 },
  { id: "STN-003", name: "Tata Power Edappally", area: "Kochi · Kerala", distance: "5.2 km", distanceKm: 5.2, roadDistanceKm: 6.5, drive: "12 min", reachingTime: "12 min", reachingMinutes: 12, wait: 11, price: "₹13/kWh", chargingRate: "Up to 60 kW", plugs: "2 / 6 free", type: "CCS · DC Fast", operator: "Tata Power", status: "Operational", operational: true, reachableSafely: true, reachStatus: "safe", reachColor: "green", tone: "mint", x: 77, y: 66, stationLat: 10.025, stationLon: 76.308 },
];

const initialTrace: TraceItem[] = [
  { tool: "get_driver_battery_status", detail: "local driver session", result: "18% battery · 74 km estimated range", status: "complete" },
  { tool: "calculate_route_distance", detail: "Live GPS → nearby India stations", result: "Distances & reaching times calculated from CSV coordinates", status: "complete" },
  { tool: "predict_station_wait_time", detail: "India dataset candidates", result: "Wait estimates calculated per compatible station", status: "complete" },
  { tool: "recommendation_guardrail", detail: "reachability + plug compatibility", result: "Nearest operational station selected by total stop time", status: "complete" },
];

function MetricSkeleton() {
  return <div className="metric-card metric-skeleton" aria-hidden="true"><span /><strong /><small /></div>;
}

function StationRowSkeleton() {
  return <div className="station-row station-row-skeleton" aria-hidden="true"><span><i /><b /><small /></span><span /><span /><span /><span /></div>;
}

function Metric({ label, value, accent, sub }: { label: string; value: string; accent?: string; sub?: string }) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value" style={accent ? { color: accent } : undefined}>{value}</div>
      {sub && <div className="metric-sub">{sub}</div>}
    </div>
  );
}

function TraceRow({ item, index }: { item: TraceItem; index: number }) {
  return (
    <div className="trace-row">
      <div className={`trace-icon ${item.status}`}>
        {index === 0 ? <BatteryCharging size={14} /> : index === 1 ? <Route size={14} /> : index === 2 ? <Gauge size={14} /> : <ShieldCheck size={14} />}
      </div>
      <div className="trace-copy">
        <div className="trace-tool">{item.tool}</div>
        <div className="trace-detail">{item.detail}</div>
        <div className="trace-result">{item.result}</div>
      </div>
      <ChevronRight className="trace-chevron" size={15} />
    </div>
  );
}

export default function Home() {
  const [, navigate] = useLocation();
  const [selectedId, setSelectedId] = useState("STN-001");
  const [battery, setBattery] = useState(() => Number(localStorage.getItem("chargeflow-battery") ?? 18));
  const [vehicleName, setVehicleName] = useState(() => localStorage.getItem("chargeflow-vehicle") ?? "Polestar 2 Long Range");
  const [vehicleRangeKm, setVehicleRangeKm] = useState(() => Number(localStorage.getItem("chargeflow-range-km") ?? 0));
  const [customRangeKm, setCustomRangeKm] = useState<number | null>(() => {
    const saved = localStorage.getItem("chargeflow-custom-range-km");
    if (!saved) return null;
    const parsed = Number(saved);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  });
  const [profileName, setProfileName] = useState("ChargeFlow driver");
  const [preferredPlug, setPreferredPlug] = useState(() => localStorage.getItem("chargeflow-plug") ?? "CCS");
  const [locationContext, setLocationContext] = useState<LocationContext>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("chargeflow-location") ?? "") as LocationContext;
      if (parsed && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lon)) return parsed;
    } catch {
      // ignore invalid saved state
    }
    return LOCATION_PRESETS[0];
  });
  const manualOverrideRef = useRef(false);
  const gpsLiveRef = useRef(false);

  const [message, setMessage] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [traceOpen, setTraceOpen] = useState(true);
  const [trace, setTrace] = useState<TraceItem[]>(initialTrace);
  const [pythonStatus, setPythonStatus] = useState("connecting");
  const [pythonRecommendation, setPythonRecommendation] = useState<PythonRecommendation | null>(null);
  const [networkStations, setNetworkStations] = useState<Station[]>(fallbackStations);
  const [chatBusy, setChatBusy] = useState(false);
  const [alertSet, setAlertSet] = useState(false);
  const [sortMode, setSortMode] = useState<"total" | "reach" | "wait" | "price">("reach");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [stationQuery, setStationQuery] = useState("");
  const [plugFilter, setPlugFilter] = useState<"all" | "CCS" | "Type 2">("all");
  const [waitFilter, setWaitFilter] = useState<"all" | "low" | "medium">("all");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [nearbyModalOpen, setNearbyModalOpen] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [vehicleLookupBusy, setVehicleLookupBusy] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => JSON.parse(localStorage.getItem("chargeflow-favorites") ?? "[]") as string[]);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => JSON.parse(localStorage.getItem("chargeflow-recent-searches") ?? "[]") as string[]);
  const [routeHistory, setRouteHistory] = useState<RouteRecord[]>(() => JSON.parse(localStorage.getItem("chargeflow-route-history") ?? "[]") as RouteRecord[]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profilePhone, setProfilePhone] = useState("");
  const [locationOpen, setLocationOpen] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<"locating" | "active" | "denied" | "unavailable">("locating");
  const [networkSummary, setNetworkSummary] = useState<NetworkSummary | null>(null);
  const [stationsLoading, setStationsLoading] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [chatMessages, setChatMessages] = useState([
    { from: "agent", text: "I’m watching Indian stations near your live coordinates. Ask me for the fastest reaching time or lowest cost stop.", time: "09:41" },
    { from: "user", text: "Show me the fastest nearby CCS station with reaching time.", time: "09:42" },
    { from: "agent", text: "All nearby stations are ranked live from your coordinates with driving reaching time, predicted wait, and open connectors.", time: "09:42" },
  ]);

  const autoRangeKm = vehicleRangeKm > 0
    ? Math.max(2, Math.round((vehicleRangeKm * battery) / 100))
    : Math.max(2, Math.round(battery * 4.1));
  const effectiveRangeKm = customRangeKm ?? autoRangeKm;
  const safeReachKm = Math.round(effectiveRangeKm * 0.85 * 10) / 10;

  const selectedStation = useMemo(() => networkStations.find((station) => station.id === selectedId) ?? networkStations[0], [networkStations, selectedId]);
  const selectedReachMinutes = selectedStation.reachingMinutes ?? (Number.parseInt(selectedStation.drive, 10) || 0);
  const totalStop = selectedReachMinutes + Math.round(selectedStation.wait);
  const safeStationCount = networkSummary?.safe_reachable_count ?? networkStations.filter((s) => s.reachableSafely !== false).length;
  const unsafeStationCount = networkSummary?.out_of_range_count ?? networkStations.filter((s) => s.reachableSafely === false).length;

  const sortedStations = useMemo(() => [...networkStations]
    .filter((station) =>
      station.name.toLowerCase().includes(stationQuery.toLowerCase()) ||
      station.area.toLowerCase().includes(stationQuery.toLowerCase()) ||
      (station.operator ?? "").toLowerCase().includes(stationQuery.toLowerCase())
    )
    .filter((station) => plugFilter === "all" || station.type.includes(plugFilter))
    .filter((station) => waitFilter === "all" || (waitFilter === "low" ? station.wait <= 5 : station.wait > 5 && station.wait <= 12))
    .sort((a, b) => {
      const aReach = a.reachingMinutes ?? (Number.parseInt(a.drive, 10) || 0);
      const bReach = b.reachingMinutes ?? (Number.parseInt(b.drive, 10) || 0);
      const base = sortMode === "wait"
        ? a.wait - b.wait
        : sortMode === "reach"
          ? aReach - bReach
          : sortMode === "price"
            ? Number.parseFloat(a.price.replace(/[^0-9.]/g, "")) - Number.parseFloat(b.price.replace(/[^0-9.]/g, ""))
            : (aReach + a.wait) - (bReach + b.wait);
      return sortDirection === "asc" ? base : -base;
    }), [networkStations, sortMode, sortDirection, stationQuery, plugFilter, waitFilter]);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((current) => current === text ? "" : current), 3500);
  }, []);

  const applyGpsCoords = useCallback((latitude: number, longitude: number, announce = true) => {
    const preset = nearestPreset(latitude, longitude);
    gpsLiveRef.current = true;
    setLocationContext({
      label: `GPS · ${preset.city}`,
      city: preset.city,
      lat: latitude,
      lon: longitude,
    });
    setGpsStatus("active");
    setRecenterSignal((s) => s + 1);
    if (announce) {
      showNotice(`Live GPS updated near ${preset.city} (${latitude.toFixed(4)}, ${longitude.toFixed(4)}).`);
    }
  }, [showNotice]);

  const refreshGpsLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus("unavailable");
      showNotice("Browser geolocation unavailable; choose a city preset above.");
      return;
    }
    manualOverrideRef.current = false;
    setGpsStatus("locating");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        applyGpsCoords(coords.latitude, coords.longitude, true);
      },
      () => {
        setGpsStatus("denied");
        showNotice("Location access was denied; using selected city coordinates.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  }, [applyGpsCoords, showNotice]);

  const logout = async () => {
    const session = getSession();
    if (session) await fetch(`${PYTHON_API_BASE}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` } }).catch(() => undefined);
    clearSession();
    navigate("/login");
  };

  useEffect(() => { localStorage.setItem("chargeflow-battery", String(battery)); }, [battery]);
  useEffect(() => { localStorage.setItem("chargeflow-vehicle", vehicleName); }, [vehicleName]);
  useEffect(() => { localStorage.setItem("chargeflow-range-km", String(vehicleRangeKm)); }, [vehicleRangeKm]);
  useEffect(() => {
    if (customRangeKm !== null) localStorage.setItem("chargeflow-custom-range-km", String(customRangeKm));
    else localStorage.removeItem("chargeflow-custom-range-km");
  }, [customRangeKm]);
  useEffect(() => { localStorage.setItem("chargeflow-plug", preferredPlug); }, [preferredPlug]);
  useEffect(() => { localStorage.setItem("chargeflow-location", JSON.stringify(locationContext)); }, [locationContext]);
  useEffect(() => { localStorage.setItem("chargeflow-favorites", JSON.stringify(favoriteIds)); }, [favoriteIds]);
  useEffect(() => { localStorage.setItem("chargeflow-recent-searches", JSON.stringify(recentSearches)); }, [recentSearches]);
  useEffect(() => { localStorage.setItem("chargeflow-route-history", JSON.stringify(routeHistory)); }, [routeHistory]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsStatus("unavailable");
      return;
    }
    let watchId: number | undefined;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!manualOverrideRef.current) {
          applyGpsCoords(coords.latitude, coords.longitude, true);
        }
      },
      () => setGpsStatus("denied"),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
    if (typeof navigator.geolocation.watchPosition === "function") {
      watchId = navigator.geolocation.watchPosition(
        ({ coords }) => {
          if (manualOverrideRef.current) return;
          setLocationContext((prev) => {
            const movedKm = Math.hypot(coords.latitude - prev.lat, coords.longitude - prev.lon) * 111;
            if (movedKm < 0.25 && gpsLiveRef.current) return prev;
            const preset = nearestPreset(coords.latitude, coords.longitude);
            gpsLiveRef.current = true;
            return { label: `GPS · ${preset.city}`, city: preset.city, lat: coords.latitude, lon: coords.longitude };
          });
          setGpsStatus("active");
        },
        () => undefined,
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 },
      );
    }
    return () => {
      if (watchId !== undefined && typeof navigator.geolocation.clearWatch === "function") {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [applyGpsCoords]);

  useEffect(() => {
    const session = getSession();
    if (!session) return;
    fetch(`${PYTHON_API_BASE}/profile`, { headers: { Authorization: `Bearer ${session.token}` } }).then(async (response) => {
      if (!response.ok) return;
      const data = await response.json() as { name: string; phone?: string; vehicle_name: string; battery_capacity_kwh: number; range_km: number; preferred_plug: string; battery_percent: number; city: string; lat: number; lon: number };
      setProfileName(data.name || "ChargeFlow driver");
      setProfilePhone(data.phone ?? "");
      if (data.vehicle_name) setVehicleName(data.vehicle_name);
      if (data.range_km) setVehicleRangeKm(data.range_km);
      setPreferredPlug(data.preferred_plug);
      setBattery(data.battery_percent);
      if (!gpsLiveRef.current && !manualOverrideRef.current && Number.isFinite(data.lat) && Number.isFinite(data.lon)) {
        const preset = nearestPreset(data.lat, data.lon);
        setLocationContext({ label: data.city || preset.city, city: data.city || preset.city, lat: data.lat, lon: data.lon });
      }
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const query = stationQuery.trim();
    if (!query) return;
    const timer = window.setTimeout(() => setRecentSearches((current) => [query, ...current.filter((item) => item.toLowerCase() !== query.toLowerCase())].slice(0, 5)), 500);
    return () => window.clearTimeout(timer);
  }, [stationQuery]);

  useEffect(() => {
    const loadPythonRecommendation = async () => {
      try {
        const healthResponse = await fetch(`${PYTHON_API_BASE}/health`);
        if (!healthResponse.ok) throw new Error("API unavailable");
        setPythonStatus("connected");
        const response = await fetch(`${PYTHON_API_BASE}/recommend`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            battery_percent: battery,
            max_range_km: effectiveRangeKm,
            preferred_plug: preferredPlug,
            driver_lat: locationContext.lat,
            driver_lon: locationContext.lon,
            city: locationContext.city,
          }),
        });
        if (response.ok) {
          const data = (await response.json()) as PythonRecommendation & { trace?: ApiTrace[] };
          setPythonRecommendation(data);
          if (data.recommendation?.id) setSelectedId(data.recommendation.id);
          if (data.trace) {
            setTrace(
              data.trace.map((item) => ({
                tool: item.tool_name,
                detail: JSON.stringify(item.args),
                result: item.result,
                status: item.result.toLowerCase().includes("warning") ? "warning" : "complete",
              }))
            );
          }
        }
      } catch {
        setPythonStatus("offline");
      }
    };
    void loadPythonRecommendation();
  }, [battery, effectiveRangeKm, preferredPlug, locationContext]);

  useEffect(() => {
    const loadStations = async () => {
      try {
        const params = new URLSearchParams({
          limit: "36",
          spread: "1",
          battery: String(battery),
          max_range_km: String(effectiveRangeKm),
          lat: String(locationContext.lat),
          lon: String(locationContext.lon),
          city: locationContext.city,
        });
        const response = await fetch(`${PYTHON_API_BASE}/stations?${params.toString()}`);
        if (!response.ok) return;
        const rows = (await response.json()) as Array<Record<string, unknown>>;
        const mapped: Station[] = rows.slice(0, 36).map((row, index) => {
          const wait = Number(row.wait ?? 0);
          const driveMin = Number(row.drive_minutes ?? 0);
          const reachableSafely = row.reachable_safely !== false;
          const tone: "mint" | "amber" | "coral" = reachableSafely ? "mint" : "coral";
          const cityText = String(row.city ?? "India");
          const stateText = String(row.state ?? "");
          const areaText = stateText && stateText !== cityText ? `${cityText} · ${stateText}` : cityText;
          return {
            id: String(row.id ?? `STN-${index + 1}`),
            name: String(row.name ?? "Indian charging station"),
            area: areaText,
            distance: String(row.distance ?? "—"),
            distanceKm: Number(row.distance_km ?? 0),
            roadDistanceKm: Number(row.road_distance_km ?? 0),
            drive: `${driveMin} min`,
            reachingTime: String(row.reaching_time ?? `${driveMin} min`),
            reachingMinutes: driveMin,
            wait,
            price: String(row.price ?? "₹12/kWh"),
            chargingRate: String(row.charging_rate ?? "Up to 60 kW"),
            plugs: String(row.plugs ?? "—"),
            type: String(row.type ?? "CCS"),
            operator: String(row.operator ?? "ChargeFlow Partner"),
            status: String(row.status ?? "Operational"),
            operational: row.operational !== false,
            reachableSafely,
            reachStatus: reachableSafely ? "safe" : "out_of_range",
            reachColor: reachableSafely ? "green" : "red",
            address: String(row.address ?? areaText),
            connectors: String(row.plugs ?? "—"),
            occupancy: row.current_occupancy !== undefined ? `${String(row.current_occupancy)} occupied` : "Live occupancy ready",
            stationLat: Number(row.lat),
            stationLon: Number(row.lon),
            tone,
            x: [68, 42, 77, 22, 58, 33, 83, 14, 52, 28, 72, 45][index % 12] ?? 50,
            y: [34, 56, 66, 33, 21, 72, 44, 58, 78, 42, 17, 86][index % 12] ?? 50,
            selected: index === 0,
          };
        });
        if (mapped.length > 0) {
          setNetworkStations(mapped);
          setSelectedId((prev) => mapped.some((m) => m.id === prev) ? prev : mapped[0].id);
        }
      } catch {
        // Keep fallback stations visible when API is temporarily unavailable.
      } finally {
        setStationsLoading(false);
      }
    };
    const loadSummary = async () => {
      try {
        const params = new URLSearchParams({
          battery: String(battery),
          max_range_km: String(effectiveRangeKm),
          lat: String(locationContext.lat),
          lon: String(locationContext.lon),
          city: locationContext.city,
        });
        const response = await fetch(`${PYTHON_API_BASE}/network/summary?${params.toString()}`);
        if (response.ok) setNetworkSummary((await response.json()) as NetworkSummary);
      } catch {
        // Keep last known summary while API reconnects.
      } finally {
        setSummaryLoading(false);
      }
    };
    void loadStations();
    void loadSummary();
  }, [locationContext, battery, effectiveRangeKm, refreshToken]);

  useEffect(() => {
    const timer = window.setInterval(() => setRefreshToken((token) => token + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const selectStation = (station: Station) => { setSelectedId(station.id); setDetailsOpen(true); };
  const toggleFavorite = (stationId: string) => setFavoriteIds((current) => current.includes(stationId) ? current.filter((id) => id !== stationId) : [...current, stationId]);
  const recordRoute = (station: Station) => {
    const reach = station.reachingTime ?? station.drive;
    const record: RouteRecord = {
      id: `${station.id}-${Date.now()}`,
      stationId: station.id,
      stationName: station.name,
      city: locationContext.city,
      wait: station.wait,
      distance: station.distance,
      reachingTime: reach,
      createdAt: new Date().toISOString(),
    };
    setRouteHistory((current) => [record, ...current.filter((item) => item.stationId !== station.id)].slice(0, 8));
    setSelectedId(station.id);
    setRecenterSignal((s) => s + 1);
    setNearbyModalOpen(false);
    setDetailsOpen(false);
    showNotice(`Route active to ${station.name} (${station.distance} · ${reach} reaching time).`);
  };
  const refreshNetwork = () => {
    setRefreshing(true);
    setRefreshToken((token) => token + 1);
    setRecenterSignal((s) => s + 1);
    window.setTimeout(() => setRefreshing(false), 650);
    showNotice("Nearby network and reaching times refreshed.");
  };

  const saveQuickProfile = async () => {
    const session = getSession();
    if (!session) return;
    setVehicleLookupBusy(true);
    try {
      const lookupResponse = await fetch(`${PYTHON_API_BASE}/vehicle/lookup`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ vehicle_name: vehicleName }) });
      const lookup = await lookupResponse.json() as { detail?: string; vehicle_name?: string; battery_capacity_kwh?: number; range_km?: number; matches?: Array<{ vehicle_name: string; battery_capacity_kwh: number; range_km: number }> };
      if (!lookupResponse.ok || !lookup.vehicle_name) throw new Error(lookupResponse.status === 404 ? "Vehicle not found. Try the manufacturer and model, such as Tata Nexon EV or MG Comet EV." : (lookup.detail ?? "Vehicle verification is temporarily unavailable."));
      const selectedLookup = lookup.matches?.[0] ?? lookup;
      if (!selectedLookup.vehicle_name) throw new Error("Vehicle lookup returned no verified variant");
      const current = await fetch(`${PYTHON_API_BASE}/profile`, { headers: { Authorization: `Bearer ${session.token}` } }).then((response) => response.json()) as Record<string, unknown>;
      const response = await fetch(`${PYTHON_API_BASE}/profile`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ ...current, name: profileName, vehicle_name: selectedLookup.vehicle_name, battery_capacity_kwh: selectedLookup.battery_capacity_kwh, range_km: selectedLookup.range_km, preferred_plug: preferredPlug, battery_percent: battery, city: locationContext.city, lat: locationContext.lat, lon: locationContext.lon }) });
      if (!response.ok) throw new Error("Vehicle settings could not be saved");
      setVehicleName(selectedLookup.vehicle_name); setVehicleRangeKm(selectedLookup.range_km ?? 0); setSettingsOpen(false); showNotice(`Verified ${selectedLookup.vehicle_name}; battery and range updated.`);
    } catch (cause) { showNotice(cause instanceof Error ? cause.message : "Vehicle lookup failed; try again."); } finally { setVehicleLookupBusy(false); }
  };

  const setTableSort = (mode: "total" | "reach" | "wait" | "price") => {
    if (sortMode === mode) setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
    else { setSortMode(mode); setSortDirection("asc"); }
  };

  const submitMessage = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) return;
    setMessage("");
    setChatMessages((current) => [...current, { from: "user", text: trimmed, time: "now" }]);
    setChatBusy(true);
    try {
      const response = await fetch(`${PYTHON_API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, battery_percent: battery, max_range_km: effectiveRangeKm, preferred_plug: preferredPlug, city: locationContext.city, driver_lat: locationContext.lat, driver_lon: locationContext.lon }),
      });
      const data = (await response.json()) as { answer?: string; trace?: ApiTrace[] };
      if (data.trace) setTrace(data.trace.map((item) => ({ tool: item.tool_name, detail: JSON.stringify(item.args), result: item.result, status: "complete" })));
      setChatMessages((current) => [...current, { from: "agent", text: data.answer ?? "I could not calculate a recommendation right now.", time: "now" }]);
    } catch {
      setChatMessages((current) => [...current, { from: "agent", text: "The ChargeFlow intelligence backend is temporarily offline. Refresh in a moment and try again.", time: "now" }]);
    } finally {
      setChatBusy(false);
    }
  };

  const mapMarkers = useMemo(() =>
    networkStations
      .filter((station) => Number.isFinite(station.stationLat) && Number.isFinite(station.stationLon))
      .map((station) => ({
        id: station.id,
        position: { lat: station.stationLat!, lng: station.stationLon! },
        title: station.name,
        label: station.reachingTime ?? station.drive,
        reachingTime: station.reachingTime ?? station.drive,
        distance: station.distance,
        roadDistanceKm: station.roadDistanceKm,
        waitMinutes: station.wait,
        operator: station.operator,
        reachableSafely: station.reachableSafely !== false,
        tone: station.tone,
        selected: station.id === selectedId,
      })),
  [networkStations, selectedId]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark"><Zap size={19} fill="currentColor" /></div>
          <div>
            <div className="brand-name">charge<span>flow</span></div>
            <div className="brand-caption">EV intelligence, in motion</div>
          </div>
        </div>
        <nav className={`topnav ${mobileNav ? "open" : ""}`}>
          <button className="nav-link active" onClick={() => showNotice("Live network is the active workspace.")}><Activity size={15} /> Live network</button>
          <button className="nav-link" onClick={() => setNearbyModalOpen(true)}><Radar size={15} /> Nearby stations</button>
          <button className="nav-link" onClick={() => document.querySelector(".chat-panel")?.scrollIntoView({ behavior: "smooth" })}><MessageSquareText size={15} /> Agent console</button>
          <button className="nav-link" onClick={() => showNotice(`Network API status: ${pythonStatus}. Using Kaggle India EV dataset.`)}><Gauge size={15} /> Model health</button>
        </nav>
        <div className="top-actions">
          <div className="live-chip"><span className="live-dot" /> {gpsStatus === "active" ? "Live GPS on" : "India network live"}</div>
          <button className="icon-button" onClick={() => showNotice("ChargeFlow tracks your live location, predicts reaching time & wait, and explains each stop.")} aria-label="Help"><CircleHelp size={18} /></button>
          <button className="icon-button" onClick={() => setSettingsOpen((open) => !open)} aria-label="Settings"><Settings2 size={18} /></button>
          <button className="avatar" aria-label="Open your account menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen((open) => !open)}>{(profileName || "IN").split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</button>
          <button className="menu-button" onClick={() => setMobileNav((open) => !open)} aria-label="Toggle navigation">{mobileNav ? <X size={20} /> : <Menu size={20} />}</button>
        </div>
      </header>

      {notice && <div className="app-notice" role="status">{notice}</div>}
      {vehicleLookupBusy && <div className="vehicle-lookup-overlay"><LoadingDots label="Checking vehicle specifications" /><p>Searching trusted EV data for battery capacity and range.</p></div>}

      {profileMenuOpen && (
        <div className="profile-menu" role="menu">
          <div className="profile-menu-head">
            <div className="avatar profile-menu-avatar">{(profileName || "IN").split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</div>
            <div><strong>{profileName || "ChargeFlow driver"}</strong><span>{getSession()?.email ?? "Your account"}</span></div>
          </div>
          <div className="profile-summary">
            <div><span>Vehicle</span><strong>{vehicleName}</strong></div>
            <div><span>Connector</span><strong>{preferredPlug}</strong></div>
            <div><span>Location</span><strong>{locationContext.city}</strong></div>
            {profilePhone && <div><span>Phone</span><strong>{profilePhone}</strong></div>}
          </div>
          <button className="profile-menu-action" onClick={() => { setProfileMenuOpen(false); navigate("/profile"); }}><Settings2 size={15} /> View and edit profile <ArrowUpRight size={13} /></button>
          <button className="profile-menu-action" style={{ marginTop: 8 }} onClick={() => { setProfileMenuOpen(false); navigate("/automations"); }}><BellRingIcon /> Manage automations <ArrowUpRight size={13} /></button>
          <div className="profile-menu-divider" />
          <div className="profile-menu-label">Need help?</div>
          <a className="profile-support-link" href={`tel:${SUPPORT_PHONE.replace(/[^+\d]/g, "")}`}><Phone size={14} /><span><strong>Call helpline</strong><small>{SUPPORT_PHONE}</small></span></a>
          <a className="profile-support-link" href={`mailto:${SUPPORT_EMAIL}?subject=ChargeFlow%20support%20request`}><Mail size={14} /><span><strong>Email support</strong><small>{SUPPORT_EMAIL}</small></span></a>
          <button className="profile-menu-signout" onClick={() => void logout()}><LogOut size={14} /> Sign out</button>
        </div>
      )}

      {settingsOpen && (
        <div className="settings-popover">
          <div className="eyebrow">Driver settings</div>
          <label>Vehicle name<input value={vehicleName} onChange={(event) => setVehicleName(event.target.value)} /></label>
          <label>Preferred plug
            <select value={preferredPlug} onChange={(event) => setPreferredPlug(event.target.value)}>
              <option value="CCS">CCS</option>
              <option value="Type 2">Type 2</option>
              <option value="NACS">NACS</option>
            </select>
          </label>
          <button onClick={() => void saveQuickProfile()}>Save settings</button>
          <button className="profile-link" onClick={() => navigate("/profile")}>Open account profile <ArrowUpRight size={13} /></button>
        </div>
      )}

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-heading">
            <div><div className="eyebrow">Driver profile</div><h2>Local driver</h2></div>
            <button className="edit-button" onClick={() => setSettingsOpen(true)}>Edit</button>
          </div>
          <div className="driver-card">
            <div className="driver-card-top"><div className="car-icon"><CarFront size={23} /></div><span className="vehicle-status"><span className="status-dot" /> Connected</span></div>
            <div className="vehicle-name">{vehicleName}</div>
            <div className="vehicle-meta">{preferredPlug} compatible <span>·</span> 78 kWh battery</div>
            <div className="battery-readout"><span>Current charge</span><strong>{battery}%</strong></div>
            <div className="battery-track"><div style={{ width: `${battery}%` }} /></div>
            <div className="battery-foot"><span>Est. {effectiveRangeKm} km</span><span className="range-value">Safe ≤ {safeReachKm} km</span></div>
          </div>
          <div className="sidebar-section">
            <div className="section-label">Current context</div>
            <button className="context-row" onClick={() => setNearbyModalOpen(true)}>
              <div className="context-icon mint"><LocateFixed size={16} /></div>
              <div>
                <strong>{gpsStatus === "active" ? "Your live GPS location" : locationContext.label}</strong>
                <span>{locationContext.lat.toFixed(4)}, {locationContext.lon.toFixed(4)} · Tap for nearby</span>
              </div>
              <ChevronRight size={15} className="context-chevron" />
            </button>
            <button className="context-row" onClick={() => showNotice(`Route reaching time: ${selectedStation.reachingTime ?? selectedStation.drive} · Wait: ${Math.round(selectedStation.wait)} min`)}>
              <div className="context-icon blue"><Clock3 size={16} /></div>
              <div><strong>Reach: {selectedStation.reachingTime ?? selectedStation.drive} · {Math.round(selectedStation.wait)}m wait</strong><span>{selectedStation.distance ?? "—"} to selected hub</span></div>
              <ChevronRight size={15} className="context-chevron" />
            </button>
            <button className="context-row" onClick={() => showNotice(`${preferredPlug} is the active preferred connector.`)}>
              <div className="context-icon amber"><PlugZap size={16} /></div>
              <div><strong>{preferredPlug} preferred</strong><span>Open to NACS with adapter</span></div>
              <ChevronRight size={15} className="context-chevron" />
            </button>
          </div>
          <div className="sidebar-section range-section">
            <div className="section-label">Battery level &amp; range <span className="sim-badge">LIVE</span></div>
            <div className="slider-labels"><span>1%</span><span>Current {battery}%</span><span>100%</span></div>
            <input
              className="battery-slider"
              aria-label="Battery percentage"
              type="range"
              min="1"
              max="100"
              value={battery}
              onChange={(event) => {
                setBattery(Number(event.target.value));
                setCustomRangeKm(null);
              }}
            />
            <div className="range-input-row">
              <label htmlFor="battery-range-km-input">Battery range (km)</label>
              <div className="range-input-wrap">
                <input
                  id="battery-range-km-input"
                  type="number"
                  min="1"
                  max="800"
                  value={effectiveRangeKm}
                  onChange={(event) => {
                    const nextVal = Number(event.target.value);
                    if (Number.isFinite(nextVal) && nextVal >= 1) {
                      setCustomRangeKm(Math.min(800, Math.round(nextVal)));
                    } else if (event.target.value === "") {
                      setCustomRangeKm(null);
                    }
                  }}
                />
                {customRangeKm !== null && (
                  <button type="button" className="range-sync-btn" onClick={() => setCustomRangeKm(null)}>
                    Sync
                  </button>
                )}
              </div>
            </div>
            <p>Green pins are safely reachable within <strong>{safeReachKm} km</strong> (15% safety reserve); red pins exceed safe range.</p>
          </div>
          <div className="sidebar-bottom"><div className="system-note"><ShieldCheck size={15} /><span>All recommendations pass reachability checks.</span></div><div className="sidebar-version">CHARGEFLOW / INTELLIGENCE LAYER</div></div>
        </aside>

        <main className="main-content">
          <div className="main-heading">
            <div>
              <div className="eyebrow">India network <span className="heading-separator">/</span> {locationContext.city} context</div>
              <h1>Find your clearest charge <span className="wave">✦</span></h1>
              <p>Live GPS location matched with the India Kaggle EV dataset, ranked by reaching time and wait.</p>
            </div>
            <div className="location-picker">
              <button className="location-button" onClick={() => setLocationOpen((open) => !open)}>
                <Crosshair size={16} /> {locationContext.label} <ChevronDown size={15} />
              </button>
              {locationOpen && (
                <div className="location-menu">
                  <button onClick={() => { setLocationOpen(false); refreshGpsLocation(); }}>
                    Use my live GPS location
                    <span>{gpsStatus === "active" ? `${locationContext.lat.toFixed(4)}, ${locationContext.lon.toFixed(4)}` : "Allow browser location access"}</span>
                  </button>
                  {LOCATION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      onClick={() => {
                        manualOverrideRef.current = true;
                        gpsLiveRef.current = false;
                        setLocationContext(preset);
                        setLocationOpen(false);
                        setRecenterSignal((s) => s + 1);
                        showNotice(`Location set to ${preset.label}. Nearby stations updated.`);
                      }}
                    >
                      {preset.label}
                      <span>{preset.city}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="metrics-row">
            {summaryLoading && !networkSummary ? <><MetricSkeleton /><MetricSkeleton /><MetricSkeleton /></> : <>
              <Metric label="Safe to reach" value={`${safeStationCount} stations`} accent="#16a34a" sub={`${unsafeStationCount} red (beyond ${safeReachKm} km safe limit)`} />
              <Metric label="Route reach / wait" value={`${selectedStation.reachingTime ?? selectedStation.drive} · ${Math.round(selectedStation.wait)}m`} accent="#1e9b77" sub={`Total stop ${totalStop} min · Avg wait ${networkSummary?.average_wait ?? "—"} min`} />
              <Metric label="Open connectors" value={`${networkSummary?.open_connectors ?? "—"} / ${networkSummary?.total_connectors ?? "—"}`} sub={`Safe range ≤ ${safeReachKm} km`} />
            </>}
          </div>

          <section className="map-card">
            <div className="card-header map-header">
              <div>
                <div className="eyebrow">Live GPS &amp; battery reach map</div>
                <h2>Nearby charging network</h2>
              </div>
              <div className="map-actions">
                <button className="map-control map-control-primary" onClick={() => setNearbyModalOpen(true)}>
                  <Radar size={15} /> Nearby stations ({networkStations.length})
                </button>
                <button className="map-control" onClick={() => setTraceOpen(true)}>
                  <Layers3 size={15} /> Trace
                </button>
                <button className="map-control" onClick={() => { setRecenterSignal((s) => s + 1); refreshGpsLocation(); }}>
                  <LocateFixed size={15} /> Recenter GPS
                </button>
              </div>
            </div>
            <div className="map-canvas real-map-canvas">
              <MapView
                className="h-full"
                initialCenter={{ lat: locationContext.lat, lng: locationContext.lon }}
                initialZoom={12}
                userLocation={{ lat: locationContext.lat, lng: locationContext.lon }}
                safeRangeKm={safeReachKm}
                estimatedRangeKm={effectiveRangeKm}
                markers={mapMarkers}
                selectedStationId={selectedId}
                recenterSignal={recenterSignal}
                onSelectStation={(id) => {
                  const found = networkStations.find((item) => item.id === id);
                  if (found) selectStation(found);
                }}
              />
            </div>
            <div className="map-reach-legend">
              <span><i className="reach-dot green" /> Green: Safe to reach (≤ {safeReachKm} km road)</span>
              <span><i className="reach-dot red" /> Red: Cannot reach safely (&gt; {safeReachKm} km road)</span>
              <span className="map-reach-counts">{safeStationCount} safe · {unsafeStationCount} out of range</span>
            </div>
            <div className="map-footer">
              <span><span className="refresh-dot" /> {gpsStatus === "active" ? `Live GPS: ${locationContext.lat.toFixed(4)}, ${locationContext.lon.toFixed(4)}` : `${locationContext.label}: ${locationContext.lat.toFixed(4)}, ${locationContext.lon.toFixed(4)}`}</span>
              <span>Route reach + wait computed live</span>
              <button onClick={refreshNetwork} disabled={refreshing}><RefreshCw size={13} className={refreshing ? "spin" : ""} /> {refreshing ? "Refreshing…" : "Refresh network"}</button>
              <button onClick={() => setNearbyModalOpen(true)}>Open nearby model <ArrowUpRight size={14} /></button>
            </div>
          </section>

          <section className="stations-section" id="station-comparison">
            <div className="section-title-row">
              <div>
                <div className="eyebrow">Station comparison</div>
                <h2>Best options for this trip</h2>
              </div>
              <button className="sort-button" onClick={() => setTableSort(sortMode)}>
                Sorted by {sortMode === "reach" ? "reaching time" : sortMode === "total" ? "total stop time" : sortMode === "wait" ? "predicted wait" : "energy price"} {sortDirection === "asc" ? "↑" : "↓"}
              </button>
            </div>
            <div className="station-toolbar">
              <label className="station-search"><span>⌕</span><input value={stationQuery} onChange={(event) => setStationQuery(event.target.value)} placeholder="Search stations, operators, or cities" aria-label="Search stations or areas" /></label>
              <select value={plugFilter} onChange={(event) => setPlugFilter(event.target.value as typeof plugFilter)} aria-label="Filter by connector"><option value="all">All connectors</option><option value="CCS">CCS</option><option value="Type 2">Type 2</option></select>
              <select value={waitFilter} onChange={(event) => setWaitFilter(event.target.value as typeof waitFilter)} aria-label="Filter by wait"><option value="all">Any wait</option><option value="low">Low wait ≤ 5m</option><option value="medium">Up to 12m</option></select>
              <button className="history-button" onClick={() => setHistoryOpen((open) => !open)}><Route size={13} /> Trips {routeHistory.length}</button>
            </div>
            {recentSearches.length > 0 && <div className="recent-searches"><span>Recent</span>{recentSearches.map((query) => <button key={query} onClick={() => setStationQuery(query)}>{query}</button>)}</div>}
            <div className="station-table">
              <div className="station-table-head">
                <button onClick={() => setTableSort("total")}>Station</button>
                <button onClick={() => setTableSort("reach")}>Distance / Reach {sortMode === "reach" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</button>
                <button onClick={() => setTableSort("wait")}>Predicted wait {sortMode === "wait" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</button>
                <button onClick={() => setTableSort("price")}>Rate / price {sortMode === "price" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</button>
                <span />
              </div>
              {stationsLoading ? <>{Array.from({ length: 4 }, (_, index) => <StationRowSkeleton key={index} />)}</> : sortedStations.length > 0 ? sortedStations.map((station, index) => {
                const isSafe = station.reachableSafely !== false;
                return (
                  <button key={station.id} className={`station-row ${station.id === selectedId ? "active" : ""} ${isSafe ? "is-safe" : "is-unsafe"}`} onClick={() => selectStation(station)}>
                    <span className="station-name-cell">
                      <span className={`mini-station-icon ${isSafe ? "mint" : "coral"}`}><PlugZap size={14} /></span>
                      <span><strong>{station.name}</strong><small>{station.area} <b>{station.type}</b></small></span>
                      <span className={`reach-pill ${isSafe ? "safe" : "unsafe"}`}>{isSafe ? "SAFE" : "OUT OF RANGE"}</span>
                      {index === 0 && isSafe && <span className="best-pill">BEST</span>}
                    </span>
                    <span><strong>{station.reachingTime ?? station.drive}</strong><small>{station.distance} · route reach</small></span>
                    <span><strong className={`wait-text ${isSafe ? "mint" : "coral"}`}>{Math.round(station.wait)} min</strong><small>wait time</small></span>
                    <span>{station.chargingRate}<small>{station.price} energy</small></span>
                    <span><ChevronRight size={16} /></span>
                  </button>
                );
              }) : <div className="station-empty">No stations match these filters.</div>}
            </div>
            {historyOpen && (
              <div className="trip-history">
                <div className="trip-history-heading"><div><div className="eyebrow">Trip history</div><h3>Recent routes</h3></div><button onClick={() => setRouteHistory([])} disabled={routeHistory.length === 0}>Clear</button></div>
                {routeHistory.length === 0 ? <p className="history-empty">Your routed stations will appear here.</p> : routeHistory.map((route) => (
                  <button className="history-row" key={route.id} onClick={() => { const station = networkStations.find((item) => item.id === route.stationId); if (station) selectStation(station); }}>
                    <span className="history-icon"><Route size={14} /></span>
                    <span><strong>{route.stationName}</strong><small>{route.city} · {route.reachingTime ?? "—"} · {new Date(route.createdAt).toLocaleDateString()}</small></span>
                    <span>{route.distance}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </main>

        {detailsOpen && (
          <div className="station-drawer-backdrop" onClick={() => setDetailsOpen(false)}>
            <aside className="station-drawer" role="dialog" aria-modal="true" aria-label={`${selectedStation.name} details`} onClick={(event) => event.stopPropagation()}>
              <div className="drawer-header">
                <div><div className="eyebrow">Station details</div><h2>{selectedStation.name}</h2></div>
                <div className="drawer-actions">
                  <button className={`favorite-button ${favoriteIds.includes(selectedStation.id) ? "is-favorite" : ""}`} onClick={() => toggleFavorite(selectedStation.id)} aria-label={favoriteIds.includes(selectedStation.id) ? "Remove favorite" : "Add favorite"}><Star size={17} fill={favoriteIds.includes(selectedStation.id) ? "currentColor" : "none"} /></button>
                  <button className="drawer-close" onClick={() => setDetailsOpen(false)} aria-label="Close station details"><X size={18} /></button>
                </div>
              </div>
              <div className="drawer-area"><MapPin size={14} /> {selectedStation.address ?? selectedStation.area}</div>
              <div className={`drawer-reach-banner ${selectedStation.reachableSafely === false ? "unsafe" : "safe"}`}>
                <ShieldCheck size={15} />
                <span>
                  {selectedStation.reachableSafely === false
                    ? `Cannot reach safely — needs ${(selectedStation.roadDistanceKm ?? selectedStation.distanceKm ?? 0).toFixed(1)} km road vs ${safeReachKm} km safe limit`
                    : `Safe to reach — within your ${safeReachKm} km battery reserve`}
                </span>
              </div>
              <div className="drawer-status">
                <span className={`mini-station-icon ${selectedStation.reachableSafely === false ? "coral" : "mint"}`}><PlugZap size={15} /></span>
                <div><strong>{selectedStation.type}</strong><span>{selectedStation.operator ?? "ChargeFlow Partner"} · {selectedStation.status ?? "Operational"}</span></div>
                <span className={`wait-text ${selectedStation.reachableSafely === false ? "coral" : "mint"}`}>{Math.round(selectedStation.wait)} min wait</span>
              </div>
              <div className="drawer-grid">
                <div><span>Route reaching time</span><strong>{selectedStation.reachingTime ?? selectedStation.drive}</strong></div>
                <div><span>Wait time</span><strong>{Math.round(selectedStation.wait)} min</strong></div>
                <div><span>Total stop</span><strong>{totalStop} min</strong></div>
                <div><span>Distance</span><strong>{selectedStation.distance}</strong></div>
                <div><span>Open connectors</span><strong>{selectedStation.connectors ?? selectedStation.plugs}</strong></div>
                <div><span>Energy price</span><strong>{selectedStation.price}</strong></div>
              </div>
              <div className="drawer-note"><ShieldCheck size={15} /> Reaching time and wait estimate are computed live from your current GPS coordinates and the India Kaggle EV dataset.</div>
              <button className="primary-action" onClick={() => recordRoute(selectedStation)}><Navigation size={16} fill="currentColor" /> Start route <ArrowUpRight size={15} /></button>
            </aside>
          </div>
        )}

        <NearbyStationsModal
          open={nearbyModalOpen}
          onClose={() => setNearbyModalOpen(false)}
          stations={networkStations}
          locationLabel={locationContext.label}
          city={locationContext.city}
          lat={locationContext.lat}
          lon={locationContext.lon}
          batteryPercent={battery}
          estimatedRangeKm={effectiveRangeKm}
          safeRangeKm={safeReachKm}
          gpsStatus={gpsStatus}
          onRefreshGps={refreshGpsLocation}
          onFocusStation={(id) => {
            setSelectedId(id);
            setRecenterSignal((s) => s + 1);
            showNotice("Centered map on selected station.");
          }}
          onInspectStation={(id) => {
            setSelectedId(id);
            setDetailsOpen(true);
          }}
          onStartRoute={(id) => {
            const st = networkStations.find((item) => item.id === id);
            if (st) recordRoute(st);
          }}
        />

        <aside className="right-rail">
          <div className={`recommendation-panel ${selectedStation.reachableSafely === false ? "has-warning" : ""}`}>
            <div className="recommendation-top"><div className="recommendation-label"><Sparkles size={15} /> AI recommendation <span className="local-badge">API {pythonStatus.toUpperCase()}</span></div><span className="confidence-badge">{safeStationCount} safe · {unsafeStationCount} red</span></div>
            <div className="recommendation-title">
              <h2>{selectedStation.name}</h2>
              <div className={`selection-check ${selectedStation.reachableSafely === false ? "is-unsafe" : "is-safe"}`}>
                <ShieldCheck size={15} /> {selectedStation.reachableSafely === false ? "Out of safe range" : "Safe to reach"}
              </div>
            </div>
            <div className="recommendation-area"><MapPin size={14} /> {selectedStation.area} <span>·</span> {selectedStation.distance} away</div>
            <div className="recommendation-stats">
              <div><div className="big-stat">{selectedReachMinutes}<small>min</small></div><span>route reaching time</span></div>
              <div><div className="big-stat">{Math.round(selectedStation.wait)}<small>min</small></div><span>wait time</span></div>
              <div><div className="big-stat">{totalStop}<small>min</small></div><span>total stop</span></div>
            </div>
            <div className="recommendation-rate"><Zap size={14} /> {selectedStation.plugs} · {selectedStation.chargingRate} · {selectedStation.price}</div>
            <div className="recommendation-reason"><div className="reason-icon"><Lightbulb size={17} /></div><p><strong>Why this one?</strong> {pythonRecommendation?.reason ?? "The shortest route reaching time and wait time within your safe battery range."}</p></div>
            <button className="primary-action" onClick={() => recordRoute(selectedStation)}><Navigation size={16} fill="currentColor" /> Start route to {selectedStation.name} <ArrowUpRight size={15} /></button>
            <button className="secondary-action" onClick={() => setAlertSet((current) => !current)}><TimerReset size={15} /> {alertSet ? "Arrival alert set" : "Set a 10-minute arrival alert"}</button>
          </div>

          <div className="alternative-panel">
            <div className="panel-title"><h3>Worth considering</h3><button onClick={() => setNearbyModalOpen(true)} aria-label="Compare nearby stations"><ArrowUpRight size={15} /></button></div>
            <div className="alternative-card">
              <div className="alternative-head">
                <div><strong>{pythonRecommendation?.alternative?.name ?? networkStations[1]?.name ?? "Lower-cost alternative"}</strong><span>{pythonRecommendation?.alternative?.distance ? `${pythonRecommendation.alternative.distance} away` : "Nearby backup option"}</span></div>
                <span className="price-tag">{pythonRecommendation?.alternative?.price ?? networkStations[1]?.price ?? "₹10/kWh"}</span>
              </div>
              <div className="alternative-meta"><span><Clock3 size={13} /> {networkStations[1]?.reachingTime ?? "—"} reach</span><span><Route size={13} /> {networkStations[1]?.wait ?? "—"}m wait</span></div>
              <div className="tradeoff"><TrendingDown size={14} /> Compare in Nearby Stations modal</div>
            </div>
          </div>

          <div className="trace-panel">
            <button className="trace-heading" onClick={() => setTraceOpen((open) => !open)}><div><div className="trace-heading-label"><GitBranch size={15} /> Inspectable reasoning</div><h3>Agent trace <span>· {trace.length} tool calls</span></h3></div>{traceOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}</button>
            {traceOpen && <div className="trace-list">{trace.map((item, index) => <TraceRow key={`${item.tool}-${index}`} item={item} index={index} />)}<div className="trace-footer"><span>Live coordinate trace</span><button onClick={() => showNotice(JSON.stringify(trace.map((item) => item.tool)))} aria-label="View raw JSON">View raw JSON <ArrowUpRight size={13} /></button></div></div>}
          </div>

          <div className="chat-panel">
            <div className="chat-panel-heading"><div className="assistant-avatar"><Sparkles size={15} /></div><div><h3>Ask the agent</h3><span>Live recommendation service</span></div><span className="local-badge">{pythonStatus.toUpperCase()}</span></div>
            <div className="chat-messages">{chatMessages.map((chat, index) => <div key={`${chat.time}-${index}`} className={`chat-message ${chat.from}`}><div className="chat-bubble">{chat.text}</div><span>{chat.time}</span></div>)}</div>
            <div className="quick-prompts"><button onClick={() => setMessage("What is the fastest reaching time near me?")}>Fastest reach</button><button onClick={() => setMessage("Find the cheapest option")}>Find cheapest</button></div>
            <form className="chat-input-wrap" onSubmit={submitMessage}><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder={chatBusy ? "Asking the India network..." : "Ask a follow-up..."} aria-label="Ask a follow-up question" disabled={chatBusy} /><button type="submit" aria-label="Send message" disabled={chatBusy}><Send size={16} /></button></form>
          </div>
        </aside>
      </div>
      <footer className="app-footer"><span><span className="footer-spark">✦</span> ChargeFlow intelligence layer</span><span>Kaggle India EV dataset connected <span className="footer-separator">·</span> <button onClick={() => setNearbyModalOpen(true)}>Open nearby model</button></span><span>Network API <i className="footer-status" /> {pythonStatus}</span></footer>
    </div>
  );
}

function BellRingIcon() {
  return <Activity size={15} />;
}
