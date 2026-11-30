import type { Session, User } from "./types";

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "/api";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
  get isNetwork() {
    return this.status === 0;
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

type Options = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Query;
  signal?: AbortSignal;
  /** Set false for endpoints that must not carry (or refresh) a session. */
  auth?: boolean;
};

// ------------------------------------------------------------------ session
// The access token only lives in memory. The refresh token is an httpOnly cookie
// (qcm_refresh) that the browser sends to /api/auth/* by itself.

let accessToken: string | null = null;
let refreshing: Promise<Session | null> | null = null;
let onSessionLost: (() => void) | null = null;
let onSessionRefreshed: ((user: User) => void) | null = null;

/** Offset between the server clock and this device, from the `Date` response header. */
let clockOffsetMs = 0;
export const serverNow = () => Date.now() + clockOffsetMs;

export function bindSession(handlers: {
  lost: () => void;
  refreshed: (user: User) => void;
}) {
  onSessionLost = handlers.lost;
  onSessionRefreshed = handlers.refreshed;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

function buildUrl(path: string, query?: Query) {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return `${BASE}${path}${qs ? `?${qs}` : ""}`;
}

async function parseError(res: Response): Promise<ApiError> {
  let code = "HTTP_ERROR";
  let message = res.statusText || "Request failed";
  let details: unknown;
  try {
    const data = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    if (data.error) {
      code = data.error.code ?? code;
      message = data.error.message ?? message;
      details = data.error.details;
    }
  } catch {
    /* non-JSON body */
  }
  return new ApiError(res.status, code, message, details);
}

async function rawFetch(path: string, opts: Options): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    const res = await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "include",
      signal: opts.signal,
    });
    const date = res.headers.get("Date");
    if (date) {
      const server = Date.parse(date);
      if (!Number.isNaN(server)) clockOffsetMs = server - Date.now();
    }
    return res;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the server. Check your connection.");
  }
}

/** One refresh at a time, whatever the number of requests that hit a 401. */
export function refreshSession(): Promise<Session | null> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await rawFetch("/auth/refresh", { method: "POST", auth: false });
        if (!res.ok) {
          // A network error is not a lost session; only a server refusal is.
          return null;
        }
        const session = (await res.json()) as Session;
        accessToken = session.accessToken;
        onSessionRefreshed?.(session.user);
        return session;
      } catch {
        return null;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  let res = await rawFetch(path, opts);

  if (res.status === 401 && opts.auth !== false && !path.startsWith("/auth/")) {
    const session = await refreshSession();
    if (!session) {
      accessToken = null;
      onSessionLost?.();
      throw await parseError(res);
    }
    res = await rawFetch(path, opts);
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const get = <T>(path: string, query?: Query, signal?: AbortSignal) =>
  api<T>(path, { query, signal });
export const post = <T>(path: string, body?: unknown, query?: Query) =>
  api<T>(path, { method: "POST", body: body ?? {}, query });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: "PUT", body });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body });
export const del = <T = void>(path: string) => api<T>(path, { method: "DELETE" });

/** Maps an error to a message a student can act on. */
export function describeError(err: unknown, t: (s: string) => string): string {
  if (!(err instanceof ApiError)) return t("Something went wrong. Please try again.");
  switch (err.code) {
    case "NETWORK_ERROR":
      return t("Cannot reach the server. Check your connection and try again.");
    case "DEMO_READ_ONLY":
      return t("The demo account is read-only.");
    case "NO_QUESTIONS_AVAILABLE":
      return t("No questions match these settings. Try fewer filters.");
    case "TIME_EXPIRED":
      return t("The time limit has passed. Submit the exam to see your result.");
    case "ANSWER_LOCKED":
      return t("This answer is already locked.");
    case "ATTEMPT_NOT_FOUND":
    case "EXAM_NOT_FOUND":
    case "CATEGORY_NOT_FOUND":
      return t("We could not find this item.");
    case "INVALID_OTP":
      return t("This code is incorrect or has expired. Check it, or request a new one.");
    case "EMAIL_NOT_VERIFIED":
      return t("Verify your email address to continue.");
    case "INVALID_RESET_TOKEN":
      return t("This reset session has expired. Start again from the beginning.");
    case "RATE_LIMITED":
      return t("Too many attempts. Please wait a few minutes and try again.");
    case "BOOKMARK_LIMIT":
      return t("You reached the limit of 1000 bookmarks.");
    default:
      break;
  }
  if (err.status === 429) return t("Too many attempts. Please wait a few minutes and try again.");
  if (err.status === 403) return t("You do not have access to this.");
  if (err.status === 409) return err.message;
  if (err.status === 422 || err.status === 400) return err.message;
  if (err.status >= 500) return t("The server had a problem. Please try again in a moment.");
  return err.message;
}
