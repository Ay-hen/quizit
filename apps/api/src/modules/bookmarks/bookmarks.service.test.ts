import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/prisma.js", () => ({
  prisma: {
    question: { findUnique: vi.fn() },
    bookmark: { findUnique: vi.fn(), count: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  },
}));

import { prisma } from "../../config/prisma.js";
import { MAX_BOOKMARKS, addBookmark, listBookmarks, removeBookmark } from "./bookmarks.service.js";

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;

beforeEach(() => {
  vi.clearAllMocks();
  db.question.findUnique.mockResolvedValue({ id: "q1", isActive: true });
});

describe("addBookmark", () => {
  it("creates the bookmark and resolves a question code", async () => {
    db.bookmark.findUnique.mockResolvedValue(null);
    db.bookmark.count.mockResolvedValue(3);

    const result = await addBookmark("u1", "java-001");

    expect(db.question.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { code: "JAVA-001" } }),
    );
    expect(result).toEqual({ bookmarked: true, questionId: "q1" });
    expect(db.bookmark.upsert).toHaveBeenCalledTimes(1);
  });

  it("is idempotent when the question is already bookmarked", async () => {
    db.bookmark.findUnique.mockResolvedValue({ id: "b1" });
    await expect(addBookmark("u1", "JAVA-001")).resolves.toMatchObject({ bookmarked: true });
    expect(db.bookmark.upsert).not.toHaveBeenCalled();
  });

  it("enforces the per-user limit", async () => {
    db.bookmark.findUnique.mockResolvedValue(null);
    db.bookmark.count.mockResolvedValue(MAX_BOOKMARKS);
    await expect(addBookmark("u1", "JAVA-001")).rejects.toMatchObject({ code: "BOOKMARK_LIMIT" });
  });

  it("returns 404 for an unknown or inactive question", async () => {
    db.question.findUnique.mockResolvedValueOnce(null);
    await expect(addBookmark("u1", "NOPE-999")).rejects.toMatchObject({ status: 404 });

    db.question.findUnique.mockResolvedValueOnce({ id: "q2", isActive: false });
    await expect(addBookmark("u1", "OLD-001")).rejects.toMatchObject({ status: 404 });
  });
});

describe("removeBookmark", () => {
  it("only deletes the caller's own bookmark", async () => {
    await removeBookmark("u1", "JAVA-001");
    expect(db.bookmark.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1", questionId: "q1" } });
  });
});

describe("listBookmarks", () => {
  it("returns questions in the safe public shape, with pagination", async () => {
    db.bookmark.findMany.mockResolvedValue([
      {
        createdAt: new Date("2026-11-01"),
        question: {
          id: "q1",
          code: "JAVA-001",
          difficulty: "EASY",
          tags: ["java"],
          translations: [{ locale: "fr", text: "Texte" }],
          options: [{ id: "o1", position: 0, translations: [{ locale: "fr", text: "A" }] }],
          subcategory: {
            slug: "java",
            translations: [{ locale: "fr", name: "Java" }],
            category: { slug: "dev", translations: [{ locale: "fr", name: "Dév" }] },
          },
        },
      },
    ]);
    db.bookmark.count.mockResolvedValue(21);

    const result = await listBookmarks("u1", { locale: "fr", page: 2, pageSize: 20 });

    expect(result).toMatchObject({ page: 2, pageSize: 20, total: 21, totalPages: 2 });
    expect(result.items[0]).toMatchObject({ code: "JAVA-001", bookmarkedAt: new Date("2026-11-01") });
    expect(JSON.stringify(result)).not.toMatch(/isCorrect|explanation/);
    expect(db.bookmark.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "u1" }), skip: 20, take: 20 }),
    );
  });
});
