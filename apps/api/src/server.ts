import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { existsSync } from "node:fs";
import helmet from "helmet";
import mongoose from "mongoose";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { connectDatabase, disconnectDatabase } from "./db.js";
import { loadSession } from "./http.js";
import authRouter from "./routes/auth.js";
import auditRouter from "./routes/audit.js";
import { adminAllocationRouter, schoolAllocationRouter } from "./routes/allocations.js";
import configurationRouter from "./routes/configuration.js";
import { adminRouter, schoolRouter } from "./routes/schools.js";
import {
  adminRegistrationRouter,
  publicRegistrationRouter,
  schoolRegistrationRouter,
} from "./routes/registrations.js";
import { publicVoucherRouter, schoolVoucherRouter } from "./routes/school-vouchers.js";
import redemptionRouter from "./routes/redemptions.js";
import { adminReportsRouter, schoolReportsRouter } from "./routes/reports.js";
import voucherRouter from "./routes/vouchers.js";
import { requestOriginIsAllowed, safeErrorMessage } from "./security.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(loadSession);
  app.use((req, res, next) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !requestOriginIsAllowed(req)) {
      res.status(403).json({ error: "Request origin is not allowed" });
      return;
    }
    next();
  });

  const api = express.Router();
  api.get("/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? "ok" : "database_unavailable",
    });
  });
  api.use("/auth", authRouter);
  api.use("/public", publicVoucherRouter);
  api.use("/public", publicRegistrationRouter);
  api.use("/admin/schools", adminRouter);
  api.use("/admin/schools", adminAllocationRouter);
  api.use("/admin/audit-logs", auditRouter);
  api.use("/admin", configurationRouter);
  api.use("/admin", voucherRouter);
  api.use("/admin", redemptionRouter);
  api.use("/admin", adminReportsRouter);
  api.use("/admin", adminRegistrationRouter);
  api.use("/school", schoolReportsRouter);
  api.use("/school", schoolRouter);
  api.use("/school", schoolAllocationRouter);
  api.use("/school", schoolVoucherRouter);
  api.use("/school", schoolRegistrationRouter);
  app.use("/api/v1", api);

  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  const webDistPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  if (existsSync(webDistPath)) {
    app.use(
      express.static(webDistPath, {
        index: false,
        maxAge: config.nodeEnv === "production" ? "1y" : 0,
        immutable: config.nodeEnv === "production",
      }),
    );
    app.get(/.*/, (req, res, next) => {
      if (req.method !== "GET" || req.path.includes(".") || !req.accepts("html")) {
        next();
        return;
      }
      res.sendFile(
        resolve(webDistPath, "index.html"),
        { headers: { "Cache-Control": "no-cache" } },
        (error) => {
          if (error) next(error);
        },
      );
    });
  }
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    void _next;
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      res.status(409).json({ error: "A record with the supplied unique value already exists" });
      return;
    }
    console.error("Request failed:", safeErrorMessage(error));
    res.status(500).json({ error: "An unexpected server error occurred" });
  };
  app.use(errorHandler);
  return app;
}

async function start(): Promise<void> {
  await connectDatabase();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`ECA-SVMS API listening on port ${config.port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (process.env.NODE_ENV !== "test") {
  start().catch((error: unknown) => {
    console.error("ECA-SVMS API failed to start:", safeErrorMessage(error));
    process.exitCode = 1;
  });
}
