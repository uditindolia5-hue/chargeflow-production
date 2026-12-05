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
  gpsStatus,
  onRefreshGps,
  onFocusStation,
  onInspectStation,
  onStartRoute,
}: NearbyStationsModalProps) {
  const [sortBy, setSortBy] = useState<"reach" | "distance" | "wait">("reach");
  const [operationalOnly, setOperationalOnly] = useState(true);

  const visibleStations = useMemo(() => {
    const filtered = operationalOnly
      ? stations.filter((s) => s.operational !== false)
      : stations;
    const pool = filtered.length > 0 ? filtered : stations;
    return [...pool].sort((a, b) => {
      if (sortBy === "wait") return a.wait - b.wait;
      if (sortBy === "distance") return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
      return (a.reachingMinutes ?? Number.parseInt(a.drive, 10) ?? 999) - (b.reachingMinutes ?? Number.parseInt(b.drive, 10) ?? 999);
    });
  }, [stations, sortBy, operationalOnly]);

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
            <div className="eyebrow">Live location &amp; reaching time model</div>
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

        <div className="nearby-controls">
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
          {visibleStations.map((station, index) => {
            const reachMin = station.reachingMinutes ?? (Number.parseInt(station.drive, 10) || 5);
            const totalMin = Math.round(reachMin + station.wait);
            return (
              <div className="nearby-card" key={station.id}>
                <div className="nearby-card-top">
                  <div className="nearby-card-title">
                    <span className={`mini-station-icon ${station.tone}`}>
                      <PlugZap size={14} />
                    </span>
                    <div>
                      <div className="nearby-name-line">
                        <strong>{station.name}</strong>
                        {index === 0 && <span className="best-pill">NEAREST</span>}
                      </div>
                      <span className="nearby-area">
                        <MapPin size={11} /> {station.area}
                        {station.operator && station.operator !== "ChargeFlow Partner"
                          ? ` · ${station.operator}`
                          : ""}
                      </span>
                    </div>
                  </div>
                  <div className="nearby-reach-badge">
                    <Clock3 size={13} />
                    <span>{station.reachingTime ?? station.drive} reach</span>
                  </div>
                </div>

                <div className="nearby-metrics-strip">
                  <div>
                    <span>Distance</span>
                    <strong>{station.distance}</strong>
                  </div>
                  <div>
                    <span>Reaching time</span>
                    <strong>{station.reachingTime ?? station.drive}</strong>
                  </div>
                  <div>
                    <span>Predicted wait</span>
                    <strong className={`wait-text ${station.tone}`}>{Math.round(station.wait)} min</strong>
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
          })}
        </div>

        <div className="nearby-modal-foot">
          <ShieldCheck size={14} />
          <span>
            Reaching times and distances are computed live from your coordinates against the Kaggle India EV dataset.
          </span>
        </div>
      </div>
    </div>
  );
}
