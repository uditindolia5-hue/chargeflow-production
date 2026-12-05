import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  cleanUploadedCsv,
  estimateReachingMinutes,
  formatReachingTime,
  haversineKm,
  loadStationsFromFile,
  parseStationsCsvContent,
  predictWait,
  rankNearbyStations,
  recommendStation,
} from "./stationEngine";

const SAMPLE_KAGGLE_CSV = `station_id,station_name,city,state,country,latitude,longitude,charging_points,status,operator
479727,Nikol EV Charging station ,Pune,Unknown,India,18.7171819,74.18292088,1,Operational,Unknown
479445,Blaze Fast Charger For 2 Ev Wheeler ,Lb Nagar,Telangana,India,17.34047579,78.5453955,1,Operational,Bolt.Earth (IN)
479331,Electric Vehicle Charging Station,Unknown,Odisha,India,21.035982,81.5461322,1,Not Operational,Unknown
313859,Lulu International Shopping Mall EVCS - GO EC,Edapally,Kerala,India,10.025853,76.30847988,4,Operational,GO EC (IN)
313858,EcoPlug EVCS - GO EC,Neriyamangalam,Kerala,India,10.05657909,76.77664747,1,Operational,GO EC (IN)`;

test("parses Kaggle EV charging CSV rows accurately", () => {
  const stations = parseStationsCsvContent(SAMPLE_KAGGLE_CSV);
  assert.equal(stations.length, 5);
  assert.equal(stations[0].id, "IN-479727");
  assert.equal(stations[0].city, "Pune");
  assert.equal(stations[2].operational, false);
  assert.equal(stations[3].num_plugs, 4);
  assert.ok(stations[3].plug_types.includes("CCS"));
  assert.equal(stations[3].operator, "GO EC (IN)");
});

test("loads all valid rows from the attached Kaggle CSV file", () => {
  const filePath = path.resolve(
    process.cwd(),
    "public/assets/aistudio/ev_charging_stations_india_cleaned_9559d40b.csv"
  );
  const stations = loadStationsFromFile(filePath);
  assert.ok(stations.length >= 990, `Expected >= 990 stations, got ${stations.length}`);
  assert.ok(stations.every((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon)));
});

test("calculates Haversine distance and reaching time accurately", () => {
  const km = haversineKm(10.02, 76.31, 10.025853, 76.30847988);
  assert.ok(km < 1.5, `Expected short distance < 1.5km, got ${km}`);
  assert.equal(estimateReachingMinutes(2.0), 7);
  assert.equal(estimateReachingMinutes(15.0), 35);
  assert.equal(formatReachingTime(42), "42 min");
  assert.equal(formatReachingTime(75), "1 hr 15 min");
});

test("ranks nearby stations by live user coordinates and operational status", () => {
  const stations = parseStationsCsvContent(SAMPLE_KAGGLE_CSV);
  // User is near Kochi/Edapally (10.025, 76.308)
  const nearby = rankNearbyStations(stations, {
    driverLat: 10.025,
    driverLon: 76.308,
    limit: 5,
  });
  assert.equal(nearby[0].id, "IN-313859");
  assert.ok(nearby[0].distance_km <= 1.0);
  assert.ok(nearby[0].reaching_time_minutes >= 2);
  // Not operational station should sort after operational ones
  assert.equal(nearby[nearby.length - 1].id, "IN-479331");
});

test("recommendStation selects reachable operational station with trace", () => {
  const stations = parseStationsCsvContent(SAMPLE_KAGGLE_CSV);
  const rec = recommendStation(stations, {
    batteryPercent: 40,
    preferredPlug: "CCS",
    driverLat: 10.025,
    driverLon: 76.308,
  });
  assert.ok(rec.recommendation);
  assert.equal(rec.recommendation.id, "IN-313859");
  assert.equal(rec.trace.length, 4);
  assert.ok(rec.recommendation.reaching_time_minutes >= 2);
});

test("predictWait stays bounded and responds to peak hours", () => {
  const offPeak = predictWait(2, 4, 14, 2);
  const peak = predictWait(2, 4, 18, 2);
  assert.ok(peak > offPeak);
  assert.ok(predictWait(0, 4, 14, 2) >= 2);
});

test("cleanUploadedCsv validates and removes duplicates", () => {
  const dupCsv = `${SAMPLE_KAGGLE_CSV}\n479727,Nikol EV Charging station ,Pune,Unknown,India,18.7171819,74.18292088,1,Operational,Unknown`;
  const { report } = cleanUploadedCsv("test.csv", dupCsv);
  assert.equal(report.clean_rows, 5);
  assert.equal(report.duplicate_rows, 1);
  assert.equal(report.rejected_rows, 0);
});

test("classifies stations green when safely within battery range and red when beyond safe reach", () => {
  const stations = parseStationsCsvContent(SAMPLE_KAGGLE_CSV);
  // Edapally is ~0.2 km away (safe at 10 km range), Neriyamangalam is ~51 km away (unsafe at 10 km range)
  const ranked = rankNearbyStations(stations, {
    driverLat: 10.025,
    driverLon: 76.308,
    maxRangeKm: 10,
    limit: 5,
  });
  const edapally = ranked.find((s) => s.id === "IN-313859");
  const farStation = ranked.find((s) => s.id === "IN-313858");
  assert.ok(edapally);
  assert.ok(farStation);
  assert.equal(edapally.reachable_safely, true);
  assert.equal(edapally.reach_color, "green");
  assert.equal(farStation.reachable_safely, false);
  assert.equal(farStation.reach_color, "red");
});

test("recommendStation flags when no station is within safe range", () => {
  const stations = parseStationsCsvContent(SAMPLE_KAGGLE_CSV);
  const rec = recommendStation(stations, {
    maxRangeKm: 2,
    preferredPlug: "CCS",
    driverLat: 10.0,
    driverLon: 76.28,
  });
  assert.equal(rec.all_out_of_range, true);
  assert.equal(rec.safe_reachable_count, 0);
  assert.ok(rec.recommendation);
  assert.equal(rec.recommendation.reachable_safely, false);
});

