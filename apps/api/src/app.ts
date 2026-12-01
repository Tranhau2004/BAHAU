import express, { Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { requestIdMiddleware } from "./middlewares/request-id.middleware.js";
import { traceIdMiddleware } from "./middlewares/trace.middleware.js";
import { metricsMiddleware } from "./metrics/metrics.middleware.js";
import { HealthController } from "./controllers/health.controller.js";
import { authenticate } from "./middlewares/auth.middleware.js";
import { asyncHandler } from "./middlewares/async.middleware.js";
import { notFoundHandler, errorHandler } from "./middlewares/error.middleware.js";
import v1Router from "./routes/v1/index.js";
import { initEventSubscribers } from "./events/index.js";

export function createApp(): Express {
  // Khởi tạo Decoupled Event-Driven Bus & Subscribers
  initEventSubscribers();

  const app = express();
  const trustProxyEnv = process.env["TRUST_PROXY"]?.trim();
  app.set(
    "trust proxy",
    trustProxyEnv === "true"
      ? true
      : trustProxyEnv === "false"
        ? false
        : trustProxyEnv && /^\d+$/.test(trustProxyEnv)
          ? Number.parseInt(trustProxyEnv, 10)
          : trustProxyEnv || "loopback"
  );

  // Security headers
  app.use(helmet());

  // CORS whitelist configuration (OWASP Compliant)
  const allowedOrigins = process.env["CORS_ALLOWED_ORIGINS"]
    ? process.env["CORS_ALLOWED_ORIGINS"]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== "*")
    : [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:4000",
        "http://127.0.0.1:4000",
      ];

  app.use(
    cors({
      origin: (origin, callback) => {
        // Cho phép các yêu cầu nội bộ hoặc không có Origin header (Postman, server-to-server)
        if (!origin) return callback(null, true);

        const isExplicitlyAllowed = allowedOrigins.includes(origin);
        const isLocalDev =
          (process.env["NODE_ENV"] === "development" || process.env["NODE_ENV"] === "test") &&
          (/^http:\/\/localhost(:\d+)?$/.test(origin) ||
            /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin));

        if (isExplicitlyAllowed || isLocalDev) {
          return callback(null, true);
        }

        // Từ chối origin không được tin cậy
        return callback(null, false);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Request-Id",
        "X-Trace-Id",
        "X-Correlation-Id",
        "X-Session-Id",
        "X-Kiosk-Key",
        "Idempotency-Key",
        "X-Test-Rate-Limit",
      ],
      exposedHeaders: [
        "X-Request-Id",
        "X-Trace-Id",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "Retry-After",
      ],
      maxAge: 600,
    })
  );

  // Parsers, Tracing & Observability
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(traceIdMiddleware);
  app.use(metricsMiddleware);
  app.use(authenticate);

  // Root Prometheus Metrics endpoint (standard OpenMetrics scraper target)
  app.get("/metrics", asyncHandler((req, res) => HealthController.getPrometheusMetrics(req, res)));

  // API Routes
  app.use("/api/v1", v1Router);

  // 404 Handler
  app.use(notFoundHandler);

  // Centralized Error Handler
  app.use(errorHandler);

  return app;
}

export const app = createApp();
export default app;
