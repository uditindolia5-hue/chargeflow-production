import { useEffect } from "react";
import { useLocation } from "wouter";

export default function BackPage() {
  const [, navigate] = useLocation();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (window.history.length > 1) window.history.back();
      else navigate("/");
    }, 420);
    return () => window.clearTimeout(timer);
  }, [navigate]);
  return <div className="back-page" role="status" aria-label="Loading"><div className="back-loader-dots" aria-hidden="true"><i /><i /><i /></div></div>;
}
