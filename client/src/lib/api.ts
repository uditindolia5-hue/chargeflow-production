const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

/**
 * Browser API base URL.
 *
 * Local full-stack development keeps using the Node proxy at /python-api.
 * Vercel builds should set VITE_API_URL to the public Render FastAPI URL.
 */
export const API_BASE = (configuredApiUrl || "/python-api").replace(/\/$/, "");
