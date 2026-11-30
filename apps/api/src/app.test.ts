import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// These tests exercise the real Express app over HTTP. The database client is
// mocked: they cover routing, validation, auth guards and the error format.
vi.mock("./config/prisma.js", () => ({
  prisma: {
    user: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
    refreshToken: { create: vi.fn(), findUnique: vi.fn().mockResolvedValue(null), updateMany: vi.fn() },
    otpCode: { findFirst: vi.fn().mockResolvedValue(null) },
  },
}));

import { createApp } from "./app.js";
import { signAccessToken } from "./lib/tokens.js";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(() => {
  server.close();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function json(res: Response): Promise<any> {
  return res.json();
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("validation errors", () => {
  it("returns 400 VALIDATION_ERROR with field details", async () => {
    const res = await post("/auth/login", { email: "nope" });
    const body = await json(res);
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details.map((d: { path: string }) => d.path)).toContain("email");
  });

  it("returns 400 INVALID_JSON for a malformed body", async () => {
    const res = await post("/auth/login", "{bad");
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe("INVALID_JSON");
  });

  it("rejects a weak password at registration", async () => {
    const res = await post("/auth/register", { email: "a@b.co", password: "x", name: "Al" });
    expect(res.status).toBe(400);
  });
});

describe("auth guards", () => {
  it("protects /users/me and /questions", async () => {
    expect((await fetch(`${base}/users/me`)).status).toBe(401);
    expect((await fetch(`${base}/questions`)).status).toBe(401);
  });

  it("rejects a bad token with INVALID_TOKEN", async () => {
    const res = await fetch(`${base}/questions`, { headers: { authorization: "Bearer abc" } });
    expect(res.status).toBe(401);
    expect((await json(res)).error.code).toBe("INVALID_TOKEN");
  });

  it("validates query params for an authenticated user before touching the database", async () => {
    const token = signAccessToken({ sub: "u1", role: "USER" });
    const res = await fetch(`${base}/questions?subcategory=java`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await json(res);
    expect(res.status).toBe(400); // subcategory without category
    expect(body.error.details[0].path).toBe("category");
  });

  it("refuses profile updates that try to set the role (mass assignment)", async () => {
    const token = signAccessToken({ sub: "u1", role: "USER" });
    const res = await fetch(`${base}/users/me`, {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ role: "ADMIN" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("exam routes", () => {
  const auth = () => ({
    authorization: `Bearer ${signAccessToken({ sub: "u1", role: "USER" })}`,
    "content-type": "application/json",
  });

  it("require authentication", async () => {
    expect((await post("/exams/generate", { questionCount: 10 })).status).toBe(401);
    expect((await fetch(`${base}/exams/history`)).status).toBe(401);
    expect((await fetch(`${base}/exams/11111111-1111-4111-8111-111111111111/results`)).status).toBe(401);
  });

  it("generate requires questionCount unless an exam template is used", async () => {
    const res = await post("/exams/generate", { mode: "EXAM" }, auth());
    const body = await json(res);
    expect(res.status).toBe(400);
    expect(body.error.details.map((d: { path: string }) => d.path)).toContain("questionCount");
  });

  it("generate rejects unknown fields and conflicting filters", async () => {
    expect((await post("/exams/generate", { questionCount: 10, userId: "someone-else" }, auth())).status).toBe(400);
    expect((await post("/exams/generate", { examSlug: "dev-java", category: "dev" }, auth())).status).toBe(400);
    expect((await post("/exams/generate", { questionCount: 500 }, auth())).status).toBe(400);
  });

  it("rejects malformed ids and bodies before touching the database", async () => {
    const put = (path: string, body: unknown) =>
      fetch(`${base}${path}`, { method: "PUT", headers: auth(), body: JSON.stringify(body) });
    const id = "11111111-1111-4111-8111-111111111111";

    expect((await fetch(`${base}/exams/not-a-uuid`, { headers: auth() })).status).toBe(400);
    expect((await put(`/exams/${id}/answers/${id}`, { optionId: "nope" })).status).toBe(400);
    expect((await put(`/exams/${id}/answers/${id}`, { optionId: id, isCorrect: true })).status).toBe(400);
  });
});

describe("progress, bookmarks, mistakes and achievements routes", () => {
  const auth = () => ({
    authorization: `Bearer ${signAccessToken({ sub: "u1", role: "USER" })}`,
    "content-type": "application/json",
  });

  it("require authentication", async () => {
    for (const path of ["/progress", "/progress/statistics", "/progress/weak-topics", "/bookmarks", "/mistakes", "/achievements"]) {
      expect((await fetch(`${base}${path}`)).status, path).toBe(401);
    }
    expect((await post("/mistakes/retry", {})).status).toBe(401);
  });

  it("validate query parameters before touching the database", async () => {
    const get = (path: string) => fetch(`${base}${path}`, { headers: auth() });
    expect((await get("/progress/statistics?days=15")).status).toBe(400);
    expect((await get("/progress?timezone=Mars/Olympus")).status).toBe(400);
    expect((await get("/progress/weak-topics?limit=500")).status).toBe(400);
    expect((await get("/mistakes?subcategory=java")).status).toBe(400);
    expect((await get("/bookmarks?pageSize=1000")).status).toBe(400);
  });

  it("validate request bodies", async () => {
    expect((await post("/bookmarks", {}, auth())).status).toBe(400);
    expect((await post("/bookmarks", { questionId: "JAVA-001", extra: 1 }, auth())).status).toBe(400);
    expect((await post("/mistakes/retry", { questionCount: 0 }, auth())).status).toBe(400);
    expect((await post("/mistakes/retry", { userId: "other" }, auth())).status).toBe(400);
  });

  it("reject an unknown timezone when submitting an exam", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect((await post(`/exams/${id}/submit`, { timezone: "Nowhere/Land" }, auth())).status).toBe(400);
  });
});

describe("sessions", () => {
  it("refresh without a cookie is 401 NO_REFRESH_TOKEN", async () => {
    const res = await post("/auth/refresh", {});
    expect(res.status).toBe(401);
    expect((await json(res)).error.code).toBe("NO_REFRESH_TOKEN");
  });

  it("logout is idempotent and clears the cookie", async () => {
    const res = await post("/auth/logout", {});
    expect(res.status).toBe(204);
  });

  it("forgot-password answers 202 without revealing whether the email exists", async () => {
    const res = await post("/auth/forgot-password", { email: "ghost@example.com" });
    expect(res.status).toBe(202);
    expect(await json(res)).toMatchObject({ email: "ghost@example.com", expiresInSeconds: 300, resendAfterSeconds: 60 });
  });

  it("verify-email and verify-reset-otp give one generic answer for an unknown email", async () => {
    for (const path of ["/auth/verify-email", "/auth/verify-reset-otp"]) {
      const res = await post(path, { email: "ghost@example.com", code: "123456" });
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe("INVALID_OTP");
    }
  });

  it("rejects a malformed code before touching the database", async () => {
    const res = await post("/auth/verify-email", { email: "a@b.co", code: "12ab" });
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe("VALIDATION_ERROR");
  });

  it("resend-verification answers 202 for any address", async () => {
    const res = await post("/auth/resend-verification", { email: "ghost@example.com" });
    expect(res.status).toBe(202);
  });
});

describe("misc", () => {
  it("unknown routes return the JSON 404 format", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe("NOT_FOUND");
  });

  it("sets security headers", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
