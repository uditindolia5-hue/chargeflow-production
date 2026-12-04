import { FormEvent, useEffect, useState } from "react";
import { ArrowLeft, CarFront, CheckCircle2, Mail, LogOut, MapPin, Phone, Save, Search, ShieldCheck, UserRound, Zap } from "lucide-react";
import { useLocation } from "wouter";
import { clearSession, getSession } from "@/lib/auth";
import { LoadingDots } from "@/components/LoadingDots";

import { API_BASE } from "@/lib/api";
const SUPPORT_PHONE = import.meta.env.VITE_CHARGEFLOW_SUPPORT_PHONE ?? "+91 1800 123 4567";
const SUPPORT_EMAIL = import.meta.env.VITE_CHARGEFLOW_SUPPORT_EMAIL ?? "uditindolia5@gmail.com";
type ProfileData = { email: string; name: string; phone: string; role: "user" | "admin"; vehicle_name: string; battery_capacity_kwh: number; range_km: number; preferred_plug: string; battery_percent: number; city: string; lat: number; lon: number };
type VehicleMatch = { vehicle_name: string; battery_capacity_kwh: number; range_km: number; model_year?: number; recommended_connector: string; dc_charge_power_kw: number; ac_charge_power_kw: number; source: string; source_url: string };
type VehicleDetails = VehicleMatch & { matches?: VehicleMatch[]; needs_variant_selection?: boolean };

export default function Profile() {
  const [, navigate] = useLocation();
  const session = getSession();
  const sessionToken = session?.token ?? "";
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [vehicleLookupBusy, setVehicleLookupBusy] = useState(false);
  const [vehicleSource, setVehicleSource] = useState("");
  const [vehicleSourceUrl, setVehicleSourceUrl] = useState("");
  const [vehicleMatches, setVehicleMatches] = useState<VehicleMatch[]>([]);
  const [vehicleConnector, setVehicleConnector] = useState("");
  const [vehicleDcCharge, setVehicleDcCharge] = useState(0);
  const [vehicleAcCharge, setVehicleAcCharge] = useState(0);
  useEffect(() => { if (!sessionToken) { navigate("/login"); return; } fetch(`${API_BASE}/profile`, { headers: { Authorization: `Bearer ${sessionToken}` } }).then(async (response) => { if (!response.ok) throw new Error("Unable to load your profile"); setProfile(await response.json() as ProfileData); }).catch((cause) => setError(cause instanceof Error ? cause.message : "Unable to load profile")); }, [navigate, sessionToken]);
  const update = async (event: FormEvent) => {
    event.preventDefault();
    if (!profile || !session) return;
    setBusy(true); setVehicleLookupBusy(true); setError(""); setNotice("");
    try {
      if (!profile.vehicle_name.trim()) throw new Error("Enter your vehicle make and model so ChargeFlow can verify its specifications.");
      const lookupResponse = await fetch(`${API_BASE}/vehicle/lookup`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ vehicle_name: profile.vehicle_name }) });
      const lookup = await lookupResponse.json() as VehicleDetails & { detail?: string };
      if (!lookupResponse.ok) throw new Error(lookupResponse.status === 404 ? "Vehicle not found. Enter the manufacturer and model, such as Tata Nexon EV, MG Comet EV, Hyundai Ioniq 5, or Tesla Model 3." : (lookup.detail ?? "Vehicle verification is temporarily unavailable. Please try again."));
      if (lookup.needs_variant_selection && lookup.matches && lookup.matches.length > 1) { setVehicleMatches(lookup.matches); setNotice("Several trims match this model. Choose the correct battery variant before saving."); return; }
      setVehicleMatches([]); setVehicleConnector(lookup.recommended_connector); setVehicleDcCharge(lookup.dc_charge_power_kw); setVehicleAcCharge(lookup.ac_charge_power_kw);
      setVehicleSource(lookup.source); setVehicleSourceUrl(lookup.source_url);
      const enriched = { ...profile, vehicle_name: lookup.vehicle_name, battery_capacity_kwh: lookup.battery_capacity_kwh, range_km: lookup.range_km };
      const response = await fetch(`${API_BASE}/profile`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` }, body: JSON.stringify(enriched) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail ?? "Unable to save profile");
      setProfile(data as ProfileData); setNotice(`Verified ${lookup.vehicle_name}. Battery and range updated automatically.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save profile"); } finally { setVehicleLookupBusy(false); setBusy(false); }
  };
  const logout = async () => { if (session) await fetch(`${API_BASE}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` } }).catch(() => undefined); clearSession(); navigate("/login"); };
  if (!profile) return <div className="profile-loading"><LoadingDots label="Loading your profile" /></div>;
  if (vehicleLookupBusy) return <div className="profile-loading profile-vehicle-lookup"><LoadingDots label="Checking vehicle specifications" /><p>Searching trusted EV data for battery capacity and driving range.</p></div>;
  return <div className="profile-shell"><header className="admin-topbar"><div className="brand-lockup"><div className="brand-mark"><Zap size={19} fill="currentColor" /></div><div><div className="brand-name">charge<span>flow</span></div><div className="brand-caption">Account center</div></div></div><div className="admin-user"><span className="admin-badge"><ShieldCheck size={13} /> {profile.role.toUpperCase()}</span><span>{profile.email}</span><button onClick={() => void logout()}><LogOut size={15} /> Sign out</button></div></header><main className="profile-content"><button className="back-link" onClick={() => navigate("/back", { replace: true })}><ArrowLeft size={15} /> Back to dashboard</button><div className="profile-heading"><div><div className="eyebrow">Account center</div><h1>Your profile</h1><p>Enter only your EV make and model. ChargeFlow verifies the specifications automatically.</p></div></div>{error && <div className="auth-error">{error}</div>}{notice && <div className="auth-success">{notice}</div>}<form className="profile-grid" onSubmit={update}><section className="profile-card vehicle-profile-card"><div className="profile-card-title"><CarFront size={17} /><h2>Vehicle intelligence</h2></div><label>Vehicle make and model<input value={profile.vehicle_name} onChange={(event) => { setProfile({ ...profile, vehicle_name: event.target.value }); setVehicleMatches([]); }} placeholder="Tesla Model 3" required minLength={2} /><small className="profile-help">Examples: Tata Nexon EV, Hyundai Ioniq 5, Tesla Model 3</small></label>{vehicleMatches.length > 1 && <label className="variant-picker">Choose trim or battery variant<select value={profile.vehicle_name} onChange={(event) => { const selected = vehicleMatches.find((item) => item.vehicle_name === event.target.value); if (selected) { setProfile({ ...profile, vehicle_name: selected.vehicle_name, battery_capacity_kwh: selected.battery_capacity_kwh, range_km: selected.range_km }); setVehicleConnector(selected.recommended_connector); setVehicleDcCharge(selected.dc_charge_power_kw); } }}>{vehicleMatches.map((match) => <option key={match.vehicle_name} value={match.vehicle_name}>{match.vehicle_name} · {match.battery_capacity_kwh} kWh · {match.range_km} km</option>)}</select></label>}<div className="vehicle-spec-grid"><div><span>Verified battery</span><strong>{profile.battery_capacity_kwh ? `${profile.battery_capacity_kwh} kWh` : "—"}</strong></div><div><span>Estimated range</span><strong>{profile.range_km ? `${profile.range_km} km` : "—"}</strong></div><div><span>Recommended connector</span><strong>{vehicleConnector || "—"}</strong></div><div><span>DC fast charge</span><strong>{vehicleDcCharge ? `${vehicleDcCharge} kW` : "—"}</strong></div><div><span>AC charging</span><strong>{vehicleAcCharge ? `${vehicleAcCharge} kW` : "—"}</strong></div></div>{vehicleSource && <a className="vehicle-source" href={vehicleSourceUrl || undefined} target="_blank" rel="noreferrer"><CheckCircle2 size={14} /> Specifications verified from {vehicleSource} · View source</a>}<label>Preferred connector<select value={profile.preferred_plug} onChange={(event) => setProfile({ ...profile, preferred_plug: event.target.value })}><option>CCS</option><option>Type 2</option><option>NACS</option></select></label></section><section className="profile-card"><div className="profile-card-title"><UserRound size={17} /><h2>Personal information</h2></div><label>Full name<input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} required minLength={2} /></label><label>Email address<input value={profile.email} disabled /></label><label>Phone number<input value={profile.phone ?? ""} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} placeholder="+91 98765 43210" /></label><div className="account-role"><ShieldCheck size={15} /><span>Account role</span><strong>{profile.role}</strong></div></section><section className="profile-card"><div className="profile-card-title"><MapPin size={17} /><h2>Route context</h2></div><label>Home or current city<input value={profile.city} onChange={(event) => setProfile({ ...profile, city: event.target.value })} required /></label><div className="profile-two"><label>Latitude<input type="number" step="0.0001" value={profile.lat} onChange={(event) => setProfile({ ...profile, lat: Number(event.target.value) })} /></label><label>Longitude<input type="number" step="0.0001" value={profile.lon} onChange={(event) => setProfile({ ...profile, lon: Number(event.target.value) })} /></label></div><p className="profile-help">These coordinates are used to rank reachable charging stations.</p></section><aside className="profile-support-card"><div className="profile-card-title"><Phone size={17} /><h2>Need help?</h2></div><p>Our support team can help with account access, charging data, or recommendation issues.</p><a href={`tel:${SUPPORT_PHONE.replace(/[^+\d]/g, "")}`}><Phone size={15} /> Call helpline <strong>{SUPPORT_PHONE}</strong></a><a href={`mailto:${SUPPORT_EMAIL}?subject=ChargeFlow%20support%20request`}><Mail size={15} /> Email support <strong>{SUPPORT_EMAIL}</strong></a></aside><button className="profile-save" disabled={busy}><Search size={16} /> {busy ? "Verifying vehicle…" : "Verify and save profile"} <Save size={15} /></button></form></main></div>;
}
