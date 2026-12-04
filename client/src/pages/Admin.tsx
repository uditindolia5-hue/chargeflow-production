import { ChangeEvent, useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Database, FileUp, Gauge, KeyRound, LogOut, MapPinned, Pencil, RefreshCw, Save, ShieldCheck, SlidersHorizontal, Users, X, Zap } from "lucide-react";
import { useLocation } from "wouter";
import { clearSession, getSession } from "@/lib/auth";

import { API_BASE } from "@/lib/api";
type Overview = { station_count: number; cities: number; dataset: string; active_sessions: number; active_users: number; total_users: number; api_status: string };
type Quality = { dataset: string; rows: number; cities: number; missing_coordinates: number; valid_coordinates: number; status: string };
type Account = { email: string; name: string; phone?: string; role: "user" | "admin"; active: boolean; created_at: number; updated_at: number; managed_by?: string };
type Audit = { id: number; admin_email: string; action: string; target_email: string | null; details: string; created_at: number };
type DatasetReport = { analysis_id: string; filename: string; input_rows: number; clean_rows: number; rejected_rows: number; duplicate_rows: number; columns: string[]; cities: number; status: string; cleaning: string[] };

export default function Admin() {
  const [, navigate] = useLocation();
  const session = getSession();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [users, setUsers] = useState<Account[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [datasetBusy, setDatasetBusy] = useState(false);
  const [datasetReport, setDatasetReport] = useState<DatasetReport | null>(null);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [accountDraft, setAccountDraft] = useState({ name: "", email: "", phone: "", password: "" });
  const [guardrails, setGuardrails] = useState({ compatibility: true, reachability: true });
  const headers: Record<string, string> = session ? { Authorization: `Bearer ${session.token}` } : {};

  const load = async () => {
    if (!session || session.role !== "admin") { navigate("/login"); return; }
    setBusy(true); setError("");
    try {
      const responses = await Promise.all([
        fetch(`${API_BASE}/admin/overview`, { headers }), fetch(`${API_BASE}/admin/data-quality`, { headers }),
        fetch(`${API_BASE}/admin/users`, { headers }), fetch(`${API_BASE}/admin/audit`, { headers }),
      ]);
      if (responses.some((response) => !response.ok)) throw new Error("Admin authorization required");
      setOverview(await responses[0].json()); setQuality(await responses[1].json()); setUsers(await responses[2].json()); setAudit(await responses[3].json());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load admin controls"); }
    finally { setBusy(false); }
  };
  useEffect(() => { void load(); }, [navigate]);

  const analyzeDataset = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) { setError("Please choose a CSV dataset."); return; }
    setDatasetBusy(true); setError(""); setNotice("Analyzing and cleaning the new dataset…"); setDatasetReport(null);
    try {
      const response = await fetch(`${API_BASE}/admin/datasets/analyze`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ filename: file.name, content: await file.text() }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail ?? "Dataset analysis failed");
      setDatasetReport(result as DatasetReport); setNotice("Dataset analyzed. Review the cleaning report before activating it.");
    } catch (cause) { setNotice(""); setError(cause instanceof Error ? cause.message : "Dataset analysis failed"); }
    finally { setDatasetBusy(false); }
  };
  const activateDataset = async () => {
    if (!datasetReport) return;
    setDatasetBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/admin/datasets/activate`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ analysis_id: datasetReport.analysis_id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail ?? "Dataset activation failed");
      setDatasetReport(null); setNotice(`Dataset activated successfully with ${result.station_count} clean stations.`); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Dataset activation failed"); }
    finally { setDatasetBusy(false); }
  };
  const updateAccount = async (email: string, kind: "status" | "role", value: boolean | string) => {
    if (!session) return;
    const response = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(email)}/${kind}`, { method: "PATCH", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(kind === "status" ? { active: value } : { role: value }) });
    const data = await response.json(); if (!response.ok) { setError(data.detail ?? "Account update failed"); return; }
    setNotice(`${email} updated successfully.`); void load();
  };
  const beginAccountEdit = (account: Account) => { setEditingAccount(account); setAccountDraft({ name: account.name, email: account.email, phone: account.phone ?? "", password: "" }); setError(""); setNotice(""); };
  const saveAccountDetails = async () => {
    if (!editingAccount || !accountDraft.name.trim() || !accountDraft.email.trim()) { setError("Name and email are required."); return; }
    const response = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(editingAccount.email)}/details`, { method: "PATCH", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ ...accountDraft, password: accountDraft.password || null }) });
    const data = await response.json();
    if (!response.ok) { setError(data.detail ?? "Account details update failed"); return; }
    setEditingAccount(null); setNotice(`${data.email} account details updated successfully.`); void load();
  };
  const logout = async () => { if (session) await fetch(`${API_BASE}/auth/logout`, { method: "POST", headers }).catch(() => undefined); clearSession(); navigate("/login"); };
  if (!session || session.role !== "admin") return null;

  return <div className="admin-shell">
    <header className="admin-topbar"><div className="brand-lockup"><div className="brand-mark"><Zap size={19} fill="currentColor" /></div><div><div className="brand-name">charge<span>flow</span></div><div className="brand-caption">Control room</div></div></div><div className="admin-user"><span className="admin-badge"><ShieldCheck size={13} /> ADMIN</span><span>{session.email}</span><button onClick={() => void logout}><LogOut size={15} /> Sign out</button></div></header>
    <main className="admin-content"><button className="back-link" onClick={() => navigate("/back", { replace: true })}><ArrowLeft size={15} /> Back to dashboard</button>
      <div className="admin-heading"><div><div className="eyebrow">Restricted controls</div><h1>Network control room</h1><p>Manage accounts, station data quality, model guardrails, and the audit trail.</p></div><button className="admin-refresh" onClick={() => void load()} disabled={busy}><RefreshCw size={14} className={busy ? "spin" : ""} /> Refresh</button></div>
      {error && <div className="auth-error"><AlertTriangle size={15} /> {error}</div>}{notice && <div className="auth-success"><CheckCircle2 size={15} /> {notice}</div>}
      <section className="admin-metrics"><div className="admin-stat"><Database size={18} /><span>Stations loaded</span><strong>{overview?.station_count ?? "—"}</strong><small>{overview?.dataset ?? "India dataset"}</small></div><div className="admin-stat"><MapPinned size={18} /><span>Mapped cities</span><strong>{overview?.cities ?? "—"}</strong><small>with station data</small></div><div className="admin-stat"><Users size={18} /><span>Active accounts</span><strong>{overview?.active_users ?? "—"}</strong><small>{overview?.total_users ?? 0} total registered</small></div><div className="admin-stat"><Gauge size={18} /><span>API status</span><strong>{overview?.api_status?.toUpperCase() ?? "—"}</strong><small>{overview?.active_sessions ?? 0} active sessions</small></div></section>
      <section className="admin-grid"><div className="admin-card"><div className="admin-card-title"><Gauge size={17} /><h2>Model guardrails</h2></div><p>Safety controls used by the Python recommendation service.</p><div className="control-row"><div><strong>Prediction strategy</strong><span>Current serving mode</span></div><select defaultValue="heuristic-v1" onChange={(event) => setNotice(`Prediction strategy set to ${event.target.value}.`)}><option value="heuristic-v1">Reproducible heuristic</option><option value="random-forest">Random Forest (when trained)</option></select></div>{(["compatibility", "reachability"] as const).map((key) => <div className="control-row" key={key}><div><strong>{key === "compatibility" ? "Require plug compatibility" : "Reachability guardrail"}</strong><span>{key === "compatibility" ? "Filter incompatible connectors" : "Reject unsafe recommendations"}</span></div><button className={`toggle ${guardrails[key] ? "on" : ""}`} onClick={() => setGuardrails((current) => ({ ...current, [key]: !current[key] }))} aria-pressed={guardrails[key]}><span /></button></div>)}</div>
        <div className="admin-card dataset-health-card"><div className="admin-card-title"><SlidersHorizontal size={17} /><h2>Dataset health</h2><label className="dataset-add-button"><FileUp size={14} /> {datasetBusy ? "Analyzing…" : "Add dataset"}<input type="file" accept=".csv,text/csv" onChange={analyzeDataset} disabled={datasetBusy} /></label></div><div className="dataset-box"><div className="dataset-icon"><Database size={20} /></div><div><strong>{quality?.dataset ?? "Loading…"}</strong><span>{quality ? `${quality.valid_coordinates} valid coordinates · ${quality.missing_coordinates} missing` : "Checking dataset"}</span></div><span className="dataset-status">{quality?.status?.toUpperCase() ?? "LOADING"}</span></div><p className="admin-help">Rows: {quality?.rows ?? "—"} · Cities: {quality?.cities ?? "—"} · Active recommendations use only the validated dataset.</p>{datasetReport && <div className="dataset-review"><div className="dataset-review-head"><div><div className="eyebrow">Pre-ingestion review</div><strong>{datasetReport.filename}</strong></div><button onClick={() => setDatasetReport(null)} aria-label="Close dataset review"><X size={15} /></button></div><div className="dataset-review-stats"><span><strong>{datasetReport.clean_rows}</strong> clean rows</span><span><strong>{datasetReport.rejected_rows}</strong> rejected</span><span><strong>{datasetReport.duplicate_rows}</strong> duplicates</span><span><strong>{datasetReport.cities}</strong> cities</span></div><p>Cleaning applied: {datasetReport.cleaning.join(" · ")}.</p><button className="dataset-activate" onClick={() => void activateDataset()} disabled={datasetBusy}><CheckCircle2 size={14} /> Activate cleaned dataset</button></div>}</div></section>
      <section className="admin-card admin-wide"><div className="admin-card-title"><Users size={17} /><div><h2>Account management</h2><span className="admin-card-subtitle">Update user details on request — including contact information and password.</span></div><span className="admin-card-meta">{users.length} registered accounts</span></div><div className="account-table"><div className="account-head"><span>Account</span><span>Role</span><span>Status</span><span>Actions</span></div>{users.length === 0 ? <p className="history-empty">No database accounts yet. New users appear here after registration.</p> : users.map((account) => <div className="account-row" key={account.email}><span><strong>{account.name}</strong><small>{account.email}{account.phone ? ` · ${account.phone}` : ""}</small></span><select value={account.role} onChange={(event) => void updateAccount(account.email, "role", event.target.value)} disabled={account.email === session.email || account.managed_by === "environment"}><option value="user">User</option><option value="admin">Admin</option></select><span className={`account-status ${account.active ? "active" : "disabled"}`}>{account.active ? "Active" : "Disabled"}</span><span className="account-actions"><button className="icon-action" onClick={() => beginAccountEdit(account)} disabled={account.managed_by === "environment"} title="Edit account details"><Pencil size={13} /> Edit</button><button onClick={() => void updateAccount(account.email, "status", !account.active)} disabled={account.email === session.email || account.managed_by === "environment"}>{account.managed_by === "environment" ? "Environment" : account.active ? "Disable" : "Enable"}</button></span></div>)}</div>{editingAccount && <div className="account-editor"><div className="account-editor-head"><div><div className="eyebrow"><KeyRound size={11} /> Secure account update</div><h3>Edit {editingAccount.name}</h3><p>Changes are applied immediately and recorded in the admin audit trail.</p></div><button className="icon-close" onClick={() => setEditingAccount(null)} aria-label="Close editor"><X size={15} /></button></div><div className="account-editor-grid"><label>Full name<input value={accountDraft.name} onChange={(event) => setAccountDraft((draft) => ({ ...draft, name: event.target.value }))} /></label><label>Gmail / email address<input type="email" value={accountDraft.email} onChange={(event) => setAccountDraft((draft) => ({ ...draft, email: event.target.value }))} disabled={editingAccount.email === session.email} /></label><label>Phone number<input value={accountDraft.phone} onChange={(event) => setAccountDraft((draft) => ({ ...draft, phone: event.target.value }))} placeholder="+91 98765 43210" /></label><label>New password <span>(optional)</span><input type="password" value={accountDraft.password} onChange={(event) => setAccountDraft((draft) => ({ ...draft, password: event.target.value }))} placeholder="Leave blank to keep current password" /></label></div><div className="account-editor-actions"><button className="secondary-action" onClick={() => setEditingAccount(null)}>Cancel</button><button className="primary-action" onClick={() => void saveAccountDetails()}><Save size={14} /> Save account changes</button></div></div>}</section>
      <section className="admin-card admin-wide"><div className="admin-card-title"><ShieldCheck size={17} /><h2>Admin audit trail</h2><span className="admin-card-meta">Last 100 changes</span></div>{audit.length === 0 ? <p className="history-empty">No administrative changes recorded yet.</p> : <div className="audit-list">{audit.map((entry) => <div className="audit-row" key={entry.id}><span>{new Date(entry.created_at * 1000).toLocaleString()}</span><strong>{entry.action.replace("_", " ")}</strong><span>{entry.target_email ?? "—"}</span><small>{entry.admin_email}</small></div>)}</div>}</section>
    </main></div>;
}
