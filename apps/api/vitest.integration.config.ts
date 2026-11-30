import { defineConfig } from "vitest/config";

// Real PostgreSQL tests. Needs TEST_DATABASE_URL with the schema applied:
//   TEST_DATABASE_URL=postgresql://... npx prisma db push --skip-generate
//   TEST_DATABASE_URL=postgresql://... npm run test:integration
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://test:test@localhost:5432/test",
      JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123",
      CLIENT_URL: "http://localhost:5173",
    },
  },
});
