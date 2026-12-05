import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { lazy, Suspense, useEffect, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { LoadingDots } from "./components/LoadingDots";
import { ThemeProvider } from "./contexts/ThemeContext";
import { API_BASE } from "@/lib/api";
import { getSession, saveSession, type SessionUser } from "@/lib/auth";

const NotFound = lazy(() => import("@/pages/NotFound"));
const BackPage = lazy(() => import("@/pages/BackPage"));
const Admin = lazy(() => import("@/pages/Admin"));
const Login = lazy(() => import("@/pages/Login"));
const PasswordReset = lazy(() => import("@/pages/PasswordReset"));
const Profile = lazy(() => import("@/pages/Profile"));
const Automations = lazy(() => import("@/pages/Automations"));
const Home = lazy(() => import("./pages/Home"));

function ProtectedHome() {
  const [, navigate] = useLocation();
  const [session, setSession] = useState<SessionUser | null>(() => getSession());
  const [autostarting, setAutostarting] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("autostart") === "1" && !getSession();
  });

  useEffect(() => {
    if (session) return;
    const isAutostart = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("autostart") === "1";
    if (!isAutostart) {
      navigate("/login");
      return;
    }

    let cancelled = false;
    fetch(`${API_BASE}/auth/guest`, { method: "POST" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Guest session unavailable");
        const guest = (await res.json()) as SessionUser;
        if (!cancelled) {
          saveSession(guest);
          setSession(guest);
          setAutostarting(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAutostarting(false);
          navigate("/login");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [navigate, session]);

  if (autostarting) {
    return (
      <div className="route-loading">
        <LoadingDots label="Starting ChargeFlow live session" />
      </div>
    );
  }

  return session ? <Home /> : null;
}

function Router() {
  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/reset-password" component={PasswordReset} />
      <Route path="/admin" component={Admin} />
      <Route path="/profile" component={Profile} />
      <Route path="/automations" component={Automations} />
      <Route path="/back" component={BackPage} />
      <Route path="/" component={ProtectedHome} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function PageTransition() {
  const [location] = useLocation();
  return <div key={location} className="page-transition"><Router /></div>;
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <Suspense fallback={<div className="route-loading"><LoadingDots label="Loading ChargeFlow" /></div>}><PageTransition /></Suspense>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
