import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Real-PostgreSQL tests run separately: `npm run test:integration`.
    exclude: ["src/**/*.integration.test.ts", "node_modules/**"],
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123",
      CLIENT_URL: "http://localhost:5173",
    },
  },
});
