import dotenv from "dotenv";
dotenv.config();

import { app } from "./app.js";
import { disconnectPrisma } from "@bahau/database";
import { JobScheduler } from "./jobs/scheduler.js";
import { WorkerQueue } from "./jobs/worker-queue.js";

const PORT = Number(process.env["PORT"]) || 4000;
const SHUTDOWN_TIMEOUT_MS = Number(process.env["SHUTDOWN_TIMEOUT_MS"]) || 10_000;

const server = app.listen(PORT, () => {
  console.log(`[BAHAU API] Server listening on port ${PORT} (PID: ${process.pid})`);
  // Tự động khởi động JobScheduler cho background tasks nếu không ở môi trường test
  if (process.env["NODE_ENV"] !== "test") {
    JobScheduler.getInstance().start();
    console.log("[BAHAU API] Background JobScheduler & Outbox Poller daemon activated.");
  }
});

// Harden HTTP server socket & request timeouts (headersTimeout must exceed keepAliveTimeout)
server.keepAliveTimeout = 5_000;
server.headersTimeout = 10_000;
server.requestTimeout = 30_000;

let isShuttingDown = false;

/**
 * Stop background daemons, drain in-flight jobs, close HTTP server, and disconnect Prisma cleanly.
 */
function handleShutdown(reason: string, exitCode = 0): void {
  if (isShuttingDown) {
    console.warn(`[BAHAU API] Shutdown already in progress (ignoring ${reason}).`);
    return;
  }
  isShuttingDown = true;

  console.log(`[BAHAU API] Received ${reason}, shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error("[BAHAU API] Forced shutdown after timeout.");
    server.closeAllConnections?.();
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  try {
    JobScheduler.getInstance().stop();
  } catch (err) {
    console.error("[BAHAU API] Error stopping JobScheduler:", err);
  }

  try {
    WorkerQueue.getInstance().pause();
  } catch (err) {
    console.error("[BAHAU API] Error pausing WorkerQueue:", err);
  }

  server.close(async (closeErr) => {
    if (closeErr) {
      console.error("[BAHAU API] Error closing HTTP server:", closeErr);
      exitCode = 1;
    } else {
      console.log("[BAHAU API] HTTP server closed.");
    }

    try {
      await WorkerQueue.getInstance().drain();
      console.log("[BAHAU API] WorkerQueue drained.");
    } catch (err) {
      console.error("[BAHAU API] Error during WorkerQueue drain:", err);
      exitCode = 1;
    }

    try {
      await disconnectPrisma();
      console.log("[BAHAU API] Database disconnected.");
    } catch (err) {
      console.error("[BAHAU API] Error during database disconnect:", err);
      exitCode = 1;
    }

    clearTimeout(forceTimer);
    process.exit(exitCode);
  });

  // Close idle keep-alive sockets immediately so server.close() completes promptly
  server.closeIdleConnections?.();
}

server.on("error", (err) => {
  console.error("[BAHAU API] HTTP server error:", err);
  handleShutdown("SERVER_ERROR", 1);
});

process.on("SIGTERM", () => handleShutdown("SIGTERM", 0));
process.on("SIGINT", () => handleShutdown("SIGINT", 0));

process.on("unhandledRejection", (reason) => {
  console.error("[BAHAU API] Unhandled Promise Rejection:", reason);
  handleShutdown("UNHANDLED_REJECTION", 1);
});

process.on("uncaughtException", (err) => {
  console.error("[BAHAU API] Uncaught Exception:", err);
  handleShutdown("UNCAUGHT_EXCEPTION", 1);
});

export default server;
