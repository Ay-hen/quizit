import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import {
  generateOpaqueToken,
  hashToken,
  signAccessToken,
  verifyAccessToken,
} from "./tokens.js";

describe("access tokens", () => {
  it("round-trips subject and role", () => {
    const token = signAccessToken({ sub: "user-1", role: "ADMIN" });
    expect(verifyAccessToken(token)).toEqual({ sub: "user-1", role: "ADMIN" });
  });

  it("rejects a token signed with another secret", () => {
    const forged = jwt.sign({ role: "ADMIN" }, "x".repeat(40), { subject: "user-1" });
    expect(() => verifyAccessToken(forged)).toThrow();
  });

  it("rejects an expired token", () => {
    const expired = jwt.sign({ role: "USER" }, process.env.JWT_ACCESS_SECRET!, {
      subject: "user-1",
      expiresIn: -10,
    });
    expect(() => verifyAccessToken(expired)).toThrow();
  });

  it("rejects an unsigned (alg none) token", () => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ sub: "user-1", role: "ADMIN" })).toString("base64url");
    expect(() => verifyAccessToken(`${header}.${body}.`)).toThrow();
  });

  it("rejects a valid signature with an unknown role", () => {
    const token = jwt.sign({ role: "SUPERUSER" }, process.env.JWT_ACCESS_SECRET!, {
      subject: "user-1",
    });
    expect(() => verifyAccessToken(token)).toThrow();
  });
});

describe("opaque tokens", () => {
  it("generates unique, long tokens", () => {
    const a = generateOpaqueToken();
    const b = generateOpaqueToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(60);
  });

  it("hashes deterministically and never returns the raw token", () => {
    const token = generateOpaqueToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });
});
