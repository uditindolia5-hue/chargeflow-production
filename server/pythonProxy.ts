
import { spawn, type ChildProcess } from "node:child_process";
import { Readable } from "node:stream";
import type { Express, Request, Response } from "express";

let pythonProcess: ChildProcess | null = null;
const pythonPort = Number(process.env.CHARGEFLOW_PYTHON_PORT ?? "8001");

function ensurePythonApi() {
  if (pythonProcess && !pythonProcess.killed) return;

  const pythonCommand = process.platform === "win32" ? "python" : "python3";

  pythonProcess = spawn(
    pythonCommand,
    [
      "-m",
      "uvicorn",
      "backend.main:app",
      "--host",
      "127.0.0.1",
      "--port",
      String(pythonPort),
    ],
    {
      stdio: ["ignore", "ignore", "inherit"],
    }
  );

  pythonProcess.on("exit", () => {
    pythonProcess = null;
  });
}

export function registerPythonApiProxy(app: Express) {
  ensurePythonApi();

  app.use("/python-api", async (req: Request, res: Response) => {
    ensurePythonApi();

    const targetPath = req.originalUrl.replace(/^\/python-api/, "") || "/";
    const headers: Record<string, string> = {};

    for (const headerName of [
      "content-type",
      "authorization",
      "cookie",
      "accept",
      "x-forwarded-host",
      "x-forwarded-proto",
    ]) {
      const value = req.get(headerName);
      if (value) headers[headerName] = value;
    }

    try {
      const upstream = await fetch(
        `http://127.0.0.1:${pythonPort}${targetPath}`,
        {
          method: req.method,
          headers,
          redirect: "manual",
          body:
            req.method === "GET" || req.method === "HEAD"
              ? undefined
              : JSON.stringify(req.body ?? {}),
        }
      );

      res.status(upstream.status);

      upstream.headers.forEach((value, key) => {
        if (key !== "content-encoding" && key !== "transfer-encoding") {
          res.setHeader(key, value);
        }
      });

      if (upstream.body) {
        Readable.fromWeb(upstream.body as never).pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      console.error("[Python API] Proxy request failed", error);

      res.status(503).json({
        detail:
          "The recommendation service is starting. Please retry shortly.",
      });
    }
  });
}
