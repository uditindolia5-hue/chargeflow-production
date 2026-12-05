import { useMemo, useState } from "react";
import {
  Clock3,
  Crosshair,
  LocateFixed,
  MapPin,
  Navigation,
  PlugZap,
  ShieldCheck,
  X,
  Zap,
} from "lucide-react";

export type NearbyStationItem = {
  id: string;
  name: string;
  area: string;
  address?: string;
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
  reachColor?: "green" | "red";
  tone: "mint" | "amber" | "coral";
  stationLat?: number;
  stationLon?: number;
};

interface NearbyStationsModalProps {
  open: boolean;
  onClose: () => void;
  stations: NearbyStationItem[];
  locationLabel: string;
  city: string;
  lat: number;
  lon: number;
  batteryPercent?: number;
  estimatedRangeKm?: number;
  safeRangeKm?: number;
  gpsStatus: "locating" | "active" | "denied" | "unavailable";
  onRefreshGps: () => void;
  onFocusStation: (stationId: string) => void;
  onInspectStation: (stationId: string) => void;
  onStartRoute: (stationId: string) => void;
}

export function NearbyStationsModal({
  open,
  onClose,
  stations,
  locationLabel,
  city,
  lat,
  lon,
  batteryPercent,
  estimatedRangeKm,
  safeRangeKm,
  gpsStatus,
  onRefreshGps,
  onFocusStation,
  onInspectStation,
  onStartRoute,
}: NearbyStationsModalProps) {
  const [sortBy, setSortBy] = useState<"reach" | "distance" | "wait">("reach");
  const [reachFilter, setReachFilter] = useState<"all" | "safe" | "unsafe">("all");
  const [operationalOnly, setOperationalOnly] = useState(true);

  const counts = useMemo(() => {
    const opPool = operationalOnly ? stations.filter((s) => s.operational !== false) : stations;
    const safe = opPool.filter((s) => s.reachableSafely !== false).length;
    const unsafe = opPool.length - safe;
    return { total: opPool.length, safe, unsafe };
  }, [stations, operationalOnly]);

  const visibleStations = useMemo(() => {
    const opFiltered = operationalOnly
      ? stations.filter((s) => s.operational !== false)
      : stations;
    const basePool = opFiltered.length > 0 ? opFiltered : stations;
    const reachFiltered =
      reachFilter === "safe"
        ? basePool.filter((s) => s.reachableSafely !== false)
        : reachFilter === "unsafe"
          ? basePool.filter((s) => s.reachableSafely === false)
          : basePool;

    return [...reachFiltered].sort((a, b) => {
      if (reachFilter === "all" && (a.reachableSafely !== false) !== (b.reachableSafely !== false)) {
        return a.reachableSafely !== false ? -1 : 1;
      }
      if (sortBy === "wait") return a.wait - b.wait;
      if (sortBy === "distance") return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
      return (
        (a.reachingMinutes ?? Number.parseInt(a.drive, 10) ?? 999) -
        (b.reachingMinutes ?? Number.parseInt(b.drive, 10) ?? 999)
      );
    });
  }, [stations, sortBy, reachFilter, operationalOnly]);

  if (!open) return null;

  return (
    <div
      className="nearby-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="nearby-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Nearby charging stations model"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="nearby-modal-head">
          <div>
            <div className="eyebrow">Live location &amp; battery reachability model</div>
            <h2>Nearby charging stations</h2>
          </div>
          <button
            type="button"
            className="drawer-close"
            onClick={onClose}
            aria-label="Close nearby stations modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="nearby-live-banner">
          <div className="nearby-live-meta">
            <span className={`nearby-gps-pill ${gpsStatus}`}>
              <span className="live-dot" />
              {gpsStatus === "active"
                ? "Live GPS active"
                : gpsStatus === "locating"
                  ? "Detecting GPS…"
                  : "Active coordinates"}
            </span>
            <strong>
              {locationLabel.toLowerCase().includes(city.toLowerCase())
                ? `${locationLabel}, India`
                : `${locationLabel} · ${city}, India`}
            </strong>
            <span className="nearby-coords">
              <Crosshair size={12} /> {lat.toFixed(5)}, {lon.toFixed(5)}
            </span>
          </div>
          <button
            type="button"
            className="nearby-refresh-gps"
            onClick={onRefreshGps}
          >
            <LocateFixed size={14} /> Refresh live GPS
          </button>
        </div>

        {safeRangeKm !== undefined && (
          <div className="nearby-reach-banner">
            <div className="nearby-reach-summary">
              <span>
                Battery <strong>{batteryPercent ?? "—"}%</strong> · Est. range <strong>{Math.round(estimatedRangeKm ?? 0)} km</strong> · Safe reach (15% buffer) <strong>≤ {safeRangeKm.toFixed(1)} km</strong>
              </span>
            </div>
            <div className="nearby-reach-legend">
              <span><i className="reach-dot green" /> Green: Safe to reach ({counts.safe})</span>
              <span><i className="reach-dot red" /> Red: Cannot reach safely ({counts.unsafe})</span>
            </div>
          </div>
        )}

        <div className="nearby-controls">
          <div className="nearby-sort-pills" role="group" aria-label="Filter by battery reachability">
            <button
              type="button"
              className={reachFilter === "all" ? "active" : ""}
              onClick={() => setReachFilter("all")}
            >
              All ({counts.total})
            </button>
            <button
              type="button"
              className={reachFilter === "safe" ? "active safe-tab" : "safe-tab"}
              onClick={() => setReachFilter("safe")}
            >
              Safe to reach ({counts.safe})
            </button>
            <button
              type="button"
              className={reachFilter === "unsafe" ? "active unsafe-tab" : "unsafe-tab"}
              onClick={() => setReachFilter("unsafe")}
            >
              Out of range ({counts.unsafe})
            </button>
          </div>
          <div className="nearby-sort-pills" role="group" aria-label="Sort nearby stations">
            <button
              type="button"
              className={sortBy === "reach" ? "active" : ""}
              onClick={() => setSortBy("reach")}
            >
              Fastest reaching time
            </button>
            <button
              type="button"
              className={sortBy === "distance" ? "active" : ""}
              onClick={() => setSortBy("distance")}
            >
              Nearest km
            </button>
            <button
              type="button"
              className={sortBy === "wait" ? "active" : ""}
              onClick={() => setSortBy("wait")}
            >
              Lowest wait
            </button>
          </div>
          <label className="nearby-op-toggle">
            <input
              type="checkbox"
              checked={operationalOnly}
              onChange={(event) => setOperationalOnly(event.target.checked)}
            />
            <span>Operational only</span>
          </label>
        </div>

        <div className="nearby-list">
          {visibleStations.length === 0 ? (
            <div className="station-empty">
              No stations match the selected reachability filter. Try &ldquo;All&rdquo; or increase your battery range.
            </div>
          ) : (
            visibleStations.map((station, index) => {
              const reachMin = station.reachingMinutes ?? (Number.parseInt(station.drive, 10) || 5);
              const totalMin = Math.round(reachMin + station.wait);
              const isSafe = station.reachableSafely !== false;
              return (
                <div className={`nearby-card ${isSafe ? "is-safe" : "is-unsafe"}`} key={station.id}>
                  <div className="nearby-card-top">
                    <div className="nearby-card-title">
                      <span className={`mini-station-icon ${isSafe ? "mint" : "coral"}`}>
                        <PlugZap size={14} />
                      </span>
                      <div>
                        <div className="nearby-name-line">
                          <strong>{station.name}</strong>
                          <span className={`reach-pill ${isSafe ? "safe" : "unsafe"}`}>
                            {isSafe ? "SAFE TO REACH" : "OUT OF RANGE"}
                          </span>
                          {index === 0 && isSafe && <span className="best-pill">BEST</span>}
                        </div>
                        <span className="nearby-area">
                          <MapPin size={11} /> {station.area}
                          {station.operator && station.operator !== "ChargeFlow Partner"
                            ? ` · ${station.operator}`
                            : ""}
                        </span>
                      </div>
                    </div>
                    <div className={`nearby-reach-badge ${isSafe ? "safe" : "unsafe"}`}>
                      <Clock3 size={13} />
                      <span>{station.reachingTime ?? station.drive} · {Math.round(station.wait)}m wait</span>
                    </div>
                  </div>

                  <div className="nearby-metrics-strip">
                    <div>
                      <span>Distance</span>
                      <strong>
                        {station.distance}
                        {station.roadDistanceKm ? ` (${station.roadDistanceKm.toFixed(1)} rd)` : ""}
                      </strong>
                    </div>
                    <div>
                      <span>Route reach</span>
                      <strong>{station.reachingTime ?? station.drive}</strong>
                    </div>
                    <div>
                      <span>Wait time</span>
                      <strong className={isSafe ? "text-mint" : "text-coral"}>{Math.round(station.wait)} min</strong>
                    </div>
                    <div>
                      <span>Total stop</span>
                      <strong>{totalMin} min</strong>
                    </div>
                    <div>
                      <span>Connectors</span>
                      <strong>{station.plugs}</strong>
                    </div>
                    <div>
                      <span>Status</span>
                      <strong className={station.operational === false ? "text-coral" : "text-mint"}>
                        {station.status ?? "Operational"}
                      </strong>
                    </div>
                  </div>

                  <div className="nearby-card-actions">
                    <span className="nearby-plug-tag">
                      <Zap size={12} /> {station.type} · {station.price}
                    </span>
                    <div className="nearby-buttons">
                      <button
                        type="button"
                        className="nearby-btn-ghost"
                        onClick={() => {
                          onFocusStation(station.id);
                          onClose();
                        }}
                      >
                        Show on map
                      </button>
                      <button
                        type="button"
                        className="nearby-btn-ghost"
                        onClick={() => {
                          onInspectStation(station.id);
                          onClose();
                        }}
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        className="nearby-btn-primary"
                        onClick={() => onStartRoute(station.id)}
                      >
                        <Navigation size={13} /> Route
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="nearby-modal-foot">
          <ShieldCheck size={14} />
          <span>
            Green stations fit within your safe battery reserve (15% safety buffer on estimated road distance); red stations exceed safe reach.
          </span>
        </div>
      </div>
    </div>
  );
}
