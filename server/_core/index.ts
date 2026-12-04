import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { registerPythonApiProxy } from "../pythonProxy";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerPythonApiProxy(app);
  app.get("/health", async (_req, res) => {
    const pythonPort = Number(process.env.CHARGEFLOW_PYTHON_PORT ?? "8001");
    try {
      const upstream = await fetch(`http://127.0.0.1:${pythonPort}/health`);
      const body = await upstream.json().catch(() => ({ detail: "Invalid Python health response" }));
      res.status(upstream.ok ? 200 : 503).json({ service: "chargeflow", python: body });
    } catch {
      res.status(503).json({ service: "chargeflow", python: { status: "starting" } });
    }
  });
  registerStorageProxy(app);
  // The active ChargeFlow login uses the FastAPI authentication routes.
  // Only register the template's Manus OAuth routes when explicitly configured.
  if (process.env.OAUTH_SERVER_URL) {
    registerOAuthRoutes(app);
  }
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // Development mode uses Vite by default; production mode uses static files.
  // This default also makes `pnpm dev` work on Windows without Unix-only
  // `NODE_ENV=development` syntax in package.json.
  if (process.env.NODE_ENV !== "production") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
