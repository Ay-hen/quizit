import { describe, expect, it } from "vitest";
import { publicQuestionSelect, toPublicQuestion, type PublicQuestionRow } from "./public-question.js";

const row: PublicQuestionRow = {
  id: "q1",
  code: "JAVA-001",
  difficulty: "EASY",
  tags: ["java"],
  translations: [
    { locale: "fr", text: "Texte FR" },
    { locale: "en", text: "Text EN" },
  ],
  options: [
    { id: "o1", position: 0, translations: [{ locale: "fr", text: "A-fr" }, { locale: "en", text: "A-en" }] },
    { id: "o2", position: 1, translations: [{ locale: "fr", text: "B-fr" }] },
  ],
  subcategory: {
    slug: "java",
    translations: [{ locale: "fr", name: "Java" }],
    category: { slug: "dev", translations: [{ locale: "fr", name: "Développement" }] },
  },
};

describe("toPublicQuestion", () => {
  it("never exposes correctness or explanations, even if the row carried them", () => {
    const leaky = {
      ...row,
      explanation: "secret",
      options: row.options.map((o) => ({ ...o, isCorrect: true })),
    } as unknown as PublicQuestionRow;

    const json = JSON.stringify(toPublicQuestion(leaky, "en"));
    expect(json).not.toContain("isCorrect");
    expect(json).not.toContain("explanation");
    expect(json).not.toContain("secret");
  });

  it("returns the requested language and falls back to French", () => {
    const en = toPublicQuestion(row, "en");
    expect(en.text).toBe("Text EN");
    expect(en.options[0].text).toBe("A-en");
    expect(en.options[1].text).toBe("B-fr"); // no EN translation: falls back to FR
    expect(en.difficulty).toBe("easy");
    expect(en.category).toEqual({ slug: "dev", name: "Développement" });
  });
});

describe("publicQuestionSelect", () => {
  it("never selects isCorrect or explanation", () => {
    const serialized = JSON.stringify(publicQuestionSelect("fr"));
    expect(serialized).not.toContain("isCorrect");
    expect(serialized).not.toContain("explanation");
  });
});
