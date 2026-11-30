import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

/**
 * A tiny in-memory stand-in for the Prisma client, just rich enough for the auth and OTP
 * services: equality / null / gt / lt / in filters, `{ increment }` updates, interactive and
 * array transactions, and the partial unique index that allows one live OTP per user+purpose.
 * Used by tests only (the file is not picked up as a test because it does not end in .test.ts).
 */
type Row = Record<string, any>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key] ?? null;
    if (expected !== null && typeof expected === "object" && !(expected instanceof Date)) {
      if ("gt" in expected && !(actual > expected.gt)) return false;
      if ("gte" in expected && !(actual >= expected.gte)) return false;
      if ("lt" in expected && !(actual < expected.lt)) return false;
      if ("in" in expected && !expected.in.includes(actual)) return false;
      return true;
    }
    return actual === expected;
  });
}

function applyData(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value !== null && typeof value === "object" && !(value instanceof Date) && "increment" in value) {
      row[key] = (row[key] ?? 0) + value.increment;
    } else {
      row[key] = value;
    }
  }
}

class Table {
  rows: Row[] = [];
  private seq = 0;
  constructor(
    private readonly defaults: () => Row,
    private readonly beforeInsert?: (row: Row, rows: Row[]) => void,
    private readonly relations: Record<string, () => Table> = {},
  ) {}

  private withIncludes(row: Row, include?: Row): Row {
    if (!include) return row;
    const out = { ...row };
    for (const key of Object.keys(include)) {
      const target = this.relations[key]?.();
      if (target) out[key] = target.rows.find((r) => r.id === row[`${key}Id`]) ?? null;
    }
    return out;
  }

  async findUnique({ where, include }: { where: Row; include?: Row }) {
    const row = this.rows.find((r) => matches(r, where));
    return row ? this.withIncludes({ ...row }, include) : null;
  }

  async findFirst({ where, orderBy }: { where?: Row; orderBy?: { createdAt: "asc" | "desc" } } = {}) {
    const found = this.rows.filter((r) => matches(r, where));
    if (orderBy?.createdAt) {
      const dir = orderBy.createdAt === "desc" ? -1 : 1;
      found.sort((a, b) => dir * (a.createdAt - b.createdAt || a.__seq - b.__seq));
    }
    return found[0] ? { ...found[0] } : null;
  }

  async count({ where }: { where?: Row } = {}) {
    return this.rows.filter((r) => matches(r, where)).length;
  }

  async create({ data }: { data: Row }) {
    const row: Row = { id: randomUUID(), createdAt: new Date(), ...this.defaults(), ...data, __seq: this.seq++ };
    this.beforeInsert?.(row, this.rows);
    this.rows.push(row);
    return { ...row };
  }

  async update({ where, data }: { where: Row; data: Row }) {
    const row = this.rows.find((r) => matches(r, where));
    if (!row) throw new Error("Record to update not found");
    applyData(row, data);
    return { ...row };
  }

  async updateMany({ where, data }: { where?: Row; data: Row }) {
    const found = this.rows.filter((r) => matches(r, where));
    for (const row of found) applyData(row, data);
    return { count: found.length };
  }

  async deleteMany({ where }: { where?: Row } = {}) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !matches(r, where));
    return { count: before - this.rows.length };
  }
}

export function createFakePrisma() {
  const user: Table = new Table(() => ({
    emailVerifiedAt: null, isDemo: false, role: "USER", preferredLocale: "fr", theme: "SYSTEM",
    dailyGoal: 10, avatarUrl: null, updatedAt: new Date(),
  }), (row, rows) => {
    if (rows.some((r) => r.email === row.email)) {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
    }
  });
  const users = () => user;

  const otpCode = new Table(
    () => ({ attempts: 0, consumedAt: null, invalidatedAt: null }),
    (row, rows) => {
      const live = rows.some(
        (r) => r.userId === row.userId && r.purpose === row.purpose && !r.consumedAt && !r.invalidatedAt,
      );
      if (live) {
        throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
      }
    },
  );
  const refreshToken = new Table(() => ({ revokedAt: null }), undefined, { user: users });
  const passwordResetToken = new Table(() => ({ usedAt: null }), undefined, { user: users });

  const prisma = {
    user, otpCode, refreshToken, passwordResetToken,
    async $transaction(arg: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[]) {
      return typeof arg === "function" ? arg(prisma) : Promise.all(arg);
    },
    reset() {
      for (const table of [user, otpCode, refreshToken, passwordResetToken]) table.rows = [];
    },
  };
  return prisma;
}

export type FakePrisma = ReturnType<typeof createFakePrisma>;
