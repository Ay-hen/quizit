import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { signAccessToken } from "../lib/tokens.js";
import { AppError } from "../lib/errors.js";
import { optionalAuth, requireAuth, requireRole } from "./auth.js";

function reqWith(authorization?: string, user?: Request["user"]) {
  return { headers: authorization ? { authorization } : {}, user } as unknown as Request;
}

const res = {} as Response;

function run(
  middleware: (req: Request, res: Response, next: (err?: unknown) => void) => void,
  req: Request,
) {
  const next = vi.fn();
  middleware(req, res, next);
  return next;
}

describe("requireAuth", () => {
  it("rejects a missing token", () => {
    const next = run(requireAuth, reqWith());
    expect(next.mock.calls[0][0]).toBeInstanceOf(AppError);
    expect(next.mock.calls[0][0].status).toBe(401);
  });

  it("rejects a garbage token", () => {
    const next = run(requireAuth, reqWith("Bearer not-a-jwt"));
    expect(next.mock.calls[0][0].code).toBe("INVALID_TOKEN");
  });

  it("accepts a valid token and sets req.user", () => {
    const req = reqWith(`Bearer ${signAccessToken({ sub: "u1", role: "USER" })}`);
    const next = run(requireAuth, req);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual({ id: "u1", role: "USER" });
  });
});

describe("optionalAuth", () => {
  it("continues anonymously without a token", () => {
    const req = reqWith();
    const next = run(optionalAuth, req);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
  });

  it("still rejects an invalid token", () => {
    const next = run(optionalAuth, reqWith("Bearer nope"));
    expect(next.mock.calls[0][0].status).toBe(401);
  });
});

describe("requireRole", () => {
  it("forbids a USER on an ADMIN route", () => {
    const next = run(requireRole("ADMIN"), reqWith(undefined, { id: "u1", role: "USER" }));
    expect(next.mock.calls[0][0].status).toBe(403);
  });

  it("allows an ADMIN", () => {
    const next = run(requireRole("ADMIN"), reqWith(undefined, { id: "a1", role: "ADMIN" }));
    expect(next).toHaveBeenCalledWith();
  });

  it("requires authentication first", () => {
    const next = run(requireRole("ADMIN"), reqWith());
    expect(next.mock.calls[0][0].status).toBe(401);
  });
});
