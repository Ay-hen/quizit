import { pool } from "./config/db.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { createApp } from "./app.js";
import { purgeExpiredOtps } from "./modules/auth/otp.service.js";

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Unusable one-time codes are deleted once a day (they are kept 24 h past expiry for support).
const purgeTimer = setInterval(
  () => void purgeExpiredOtps().catch((err: unknown) => console.warn("OTP purge failed", err)),
  24 * 60 * 60 * 1000,
);
purgeTimer.unref();

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    await Promise.all([pool.end(), prisma.$disconnect()]);
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
