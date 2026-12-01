import { PrismaClient } from "@prisma/client";

if (!process.env["DATABASE_URL"]) {
  if (process.env["NODE_ENV"] === "production") {
    throw new Error(
      "DATABASE_URL environment variable is required in production."
    );
  }
  process.env["DATABASE_URL"] =
    "postgresql://bahau_admin:bahau_secret_password_2026@localhost:5433/bahau_hrms?schema=public";
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const logLevels: Array<"query" | "info" | "warn" | "error"> =
  process.env["PRISMA_LOG_QUERIES"] === "true"
    ? ["query", "warn", "error"]
    : process.env["NODE_ENV"] === "development"
      ? ["warn", "error"]
      : ["error"];

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: logLevels,
  });

globalForPrisma.prisma = prisma;

/**
 * Gracefully disconnect the shared PrismaClient instance.
 */
export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}

export default prisma;
