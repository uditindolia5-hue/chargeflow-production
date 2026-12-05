import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { cn } from "@/lib/utils";

export type MapStationMarker = {
  id: string;
  position: { lat: number; lng: number };
  title: string;
  label?: string;
  reachingTime?: string;
  distance?: string;
  roadDistanceKm?: number;
  waitMinutes?: number;
  operator?: string;
  reachableSafely?: boolean;
  tone?: "mint" | "amber" | "coral";
  selected?: boolean;
};

interface MapViewProps {
  className?: string;
  initialCenter?: { lat: number; lng: number };
  initialZoom?: number;
  onMapReady?: (map: L.Map) => void;
  markers?: MapStationMarker[];
  userLocation?: { lat: number; lng: number };
  selectedStationId?: string;
  safeRangeKm?: number;
  estimatedRangeKm?: number;
  recenterSignal?: number;
  onSelectStation?: (stationId: string) => void;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function MapView({
  className,
  initialCenter = { lat: 9.9312, lng: 76.2673 },
  initialZoom = 12,
  onMapReady,
  markers = [],
  userLocation,
  selectedStationId,
  safeRangeKm,
  recenterSignal = 0,
  onSelectStation,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const lastFittedOriginRef = useRef<string>("");
  const onSelectRef = useRef(onSelectStation);
  onSelectRef.current = onSelectStation;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [initialCenter.lat, initialCenter.lng],
      zoom: initialZoom,
      zoomControl: true,
      attributionControl: true,
    });

    const primaryTiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    });
    primaryTiles.addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const invalidateTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 60);

    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(containerRef.current);

    if (onMapReady) onMapReady(map);

    return () => {
      window.clearTimeout(invalidateTimer);
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    map.invalidateSize();
    group.clearLayers();

    const boundsPoints: L.LatLngExpression[] = [];

    if (userLocation && Number.isFinite(userLocation.lat) && Number.isFinite(userLocation.lng)) {
      const userPos: L.LatLngExpression = [userLocation.lat, userLocation.lng];
      boundsPoints.push(userPos);

      if (safeRangeKm !== undefined && Number.isFinite(safeRangeKm) && safeRangeKm > 0) {
        L.circle(userPos, {
          radius: Math.min(safeRangeKm, 120) * 1000,
          color: "#16a34a",
          fillColor: "#22c55e",
          fillOpacity: 0.08,
          weight: 1.75,
          dashArray: "6 5",
        }).addTo(group);
      }

      L.circle(userPos, {
        radius: 450,
        color: "#1f9c78",
        fillColor: "#1f9c78",
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: "4 4",
      }).addTo(group);

      const userIcon = L.divIcon({
        className: "cf-user-pin-wrap",
        html: `<div class="cf-user-pin"><span class="cf-user-pulse"></span><span class="cf-user-dot"></span><span class="cf-user-tag">You · Live</span></div>`,
        iconSize: [94, 32],
        iconAnchor: [14, 16],
      });

      L.marker(userPos, { icon: userIcon, zIndexOffset: 1000 })
        .bindPopup(
          `<div class="cf-popup"><strong>Your Live Location</strong><div>${userLocation.lat.toFixed(5)}, ${userLocation.lng.toFixed(5)}</div>${safeRangeKm !== undefined ? `<div>Safe reach limit: <b>${safeRangeKm.toFixed(1)} km</b></div>` : ""}</div>`
        )
        .addTo(group);
    }

    let selectedMarkerPos: L.LatLngExpression | null = null;
    let selectedIsSafe = true;

    markers.forEach((item, index) => {
      if (!Number.isFinite(item.position.lat) || !Number.isFinite(item.position.lng)) return;
      const pos: L.LatLngExpression = [item.position.lat, item.position.lng];
      if (index < 8) boundsPoints.push(pos);

      const isSafe = item.reachableSafely !== false;
      const isSelected = item.id === selectedStationId || item.selected;
      if (isSelected) {
        selectedMarkerPos = pos;
        selectedIsSafe = isSafe;
      }

      const badgeText = item.reachingTime ? `${item.reachingTime}` : item.label ?? `${Math.round(item.waitMinutes ?? 4)}m`;

      const stationIcon = L.divIcon({
        className: "cf-station-pin-wrap",
        html: `<div class="cf-station-pin ${isSafe ? "is-safe" : "is-unsafe"} ${isSelected ? "is-selected" : ""}"><span class="cf-station-dot">${isSafe ? "⚡" : "!"}</span><span class="cf-station-badge">${escapeHtml(badgeText)}</span></div>`,
        iconSize: [98, 30],
        iconAnchor: [15, 15],
      });

      const marker = L.marker(pos, {
        icon: stationIcon,
        zIndexOffset: isSelected ? 700 : isSafe ? 360 : 240,
      });

      const roadNote = item.roadDistanceKm ? ` (road ${item.roadDistanceKm.toFixed(1)} km)` : "";

      marker.bindPopup(
        `<div class="cf-popup">
          <span class="cf-popup-status ${isSafe ? "safe" : "unsafe"}">${isSafe ? "● Safe to reach" : "● Cannot reach safely"}</span>
          <strong>${escapeHtml(item.title)}</strong>
          <div class="cf-popup-meta">
            <span>Route reaching time: <b>${escapeHtml(item.reachingTime ?? "—")}</b></span>
            <span>Wait time: <b>${Math.round(item.waitMinutes ?? 0)} min</b></span>
            <span>Distance: <b>${escapeHtml(item.distance ?? "—")}${escapeHtml(roadNote)}</b></span>
          </div>
        </div>`
      );

      marker.on("click", () => {
        onSelectRef.current?.(item.id);
      });

      marker.addTo(group);
    });

    if (userLocation && selectedMarkerPos) {
      L.polyline([[userLocation.lat, userLocation.lng], selectedMarkerPos], {
        color: selectedIsSafe ? "#16a34a" : "#dc2626",
        weight: 2.75,
        opacity: 0.85,
        dashArray: "6 6",
      }).addTo(group);
    }

    const originKey = userLocation
      ? `${userLocation.lat.toFixed(2)},${userLocation.lng.toFixed(2)}:${markers[0]?.id ?? ""}`
      : "";

    if (boundsPoints.length >= 2 && lastFittedOriginRef.current !== originKey) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [46, 46], maxZoom: 13 });
      lastFittedOriginRef.current = originKey;
    } else if (userLocation && lastFittedOriginRef.current !== originKey) {
      map.setView([userLocation.lat, userLocation.lng], initialZoom);
      lastFittedOriginRef.current = originKey;
    }
  }, [markers, userLocation, selectedStationId, safeRangeKm, initialZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation) return;
    if (recenterSignal > 0) {
      map.invalidateSize();
      const nearbyPoints: L.LatLngExpression[] = [[userLocation.lat, userLocation.lng]];
      markers.slice(0, 4).forEach((m) => {
        if (Number.isFinite(m.position.lat) && Number.isFinite(m.position.lng)) {
          nearbyPoints.push([m.position.lat, m.position.lng]);
        }
      });
      if (nearbyPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(nearbyPoints), { padding: [46, 46], maxZoom: 13, animate: true });
      } else {
        map.setView([userLocation.lat, userLocation.lng], initialZoom, { animate: true });
      }
    }
  }, [recenterSignal, userLocation?.lat, userLocation?.lng]);

  return (
    <div
      ref={containerRef}
      data-testid="live-station-map"
      className={cn("cf-map-mount", className)}
      style={{ width: "100%", height: "100%", minHeight: "320px" }}
    />
  );
}
