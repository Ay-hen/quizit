import type { QuestionImport } from "@qcm/shared";
import { describe, expect, it } from "vitest";
import {
  checkQuestionQuality,
  codeSpans,
  correctIsLongestShare,
  digitTokens,
  findNearDuplicates,
  positionShares,
} from "./content-quality.js";

function question(overrides: Partial<QuestionImport> = {}): QuestionImport {
  return {
    code: "TEST-001",
    difficulty: "easy",
    tags: [],
    source: { type: "original" },
    text: {
      fr: "Quel est le résultat de `print(10 // 4)` en Python ?",
      en: "What is the result of `print(10 // 4)` in Python?",
    },
    options: [
      { fr: "2", en: "2" },
      { fr: "2.5", en: "2.5" },
      { fr: "3", en: "3" },
      { fr: "Erreur de syntaxe", en: "Syntax error" },
    ],
    correct: 0,
    explanation: {
      fr: "L'opérateur `//` effectue une division entière : 10 divisé par 4 donne 2, le reste est ignoré.",
      en: "The `//` operator performs floor division: 10 divided by 4 gives 2 and the remainder is dropped.",
    },
    ...overrides,
  };
}

describe("helpers", () => {
  it("extracts code spans and numbers outside code", () => {
    expect(codeSpans("a `x + 1` b `y`")).toEqual(["x + 1", "y"]);
    expect(digitTokens("Le résultat de `10/4` est 2,5")).toEqual(["2", "5"]);
    expect(digitTokens("The result of `10/4` is 2.5")).toEqual(["2", "5"]);
  });
});

describe("checkQuestionQuality", () => {
  it("accepts a well-formed bilingual question", () => {
    const result = checkQuestionQuality(question());
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("flags code that differs between languages", () => {
    const q = question({
      text: { fr: "Que donne `print(10 // 4)` ?", en: "What does `print(10 // 3)` give?" },
    });
    expect(checkQuestionQuality(q).errors).toContain("code in the question differs between French and English");
  });

  it("flags numbers that differ between languages, in questions, options and explanations", () => {
    const q = question({
      text: { fr: "Quelle est la taille d'un int Java : 32 bits ?", en: "What is the size of a Java int: 64 bits?" },
      options: [
        { fr: "32 bits", en: "16 bits" },
        { fr: "8 bits", en: "8 bits" },
        { fr: "64 bits", en: "64 bits" },
        { fr: "128 bits", en: "128 bits" },
      ],
    });
    const errors = checkQuestionQuality(q).errors.join("|");
    expect(errors).toContain("numbers in the question differ");
    expect(errors).toContain("numbers in option 1 differ");
  });

  it("treats the French decimal comma and the English decimal point as equal", () => {
    const q = question({
      options: [
        { fr: "2,5", en: "2.5" },
        { fr: "2", en: "2" },
        { fr: "3", en: "3" },
        { fr: "4", en: "4" },
      ],
    });
    expect(checkQuestionQuality(q).errors).toEqual([]);
  });

  it("warns when a translation looks like the wrong language", () => {
    const q = question({
      text: {
        fr: "What is the result of the division of this number in the program?",
        en: "What is the result of the division of this number in the program?",
      },
    });
    expect(checkQuestionQuality(q).warnings.join("|")).toContain("French question looks like English");
  });

  it("does not mistake acronyms for words of the other language", () => {
    const q = question({
      text: {
        fr: "La table contient : (Amine, IT), (Sara, IT), (Omar, RH). Combien de départements retournent les employés ?",
        en: "The table contains: (Amine, IT), (Sara, IT), (Omar, RH). How many departments do the employees return?",
      },
    });
    expect(checkQuestionQuality(q).warnings).toEqual([]);
  });

  it('warns about "all of the above" options and very short explanations', () => {
    const q = question({
      options: [
        { fr: "2", en: "2" },
        { fr: "3", en: "3" },
        { fr: "4", en: "4" },
        { fr: "Toutes les réponses", en: "All of the above" },
      ],
      explanation: { fr: "Division entière : le reste est ignoré ici.", en: "Floor division: the remainder is dropped here." },
    });
    const warnings = checkQuestionQuality(q).warnings.join("|");
    expect(warnings).toContain("all/none of the above");
    expect(warnings).toContain("explanation is very short");
  });
});

describe("findNearDuplicates", () => {
  it("finds questions with almost the same wording", () => {
    const pairs = findNearDuplicates([
      { id: "A", text: "Quel mot-clé Java empêche une classe d'être héritée ?" },
      { id: "B", text: "Quel mot-clé Java empêche une classe d'être héritée ?!" },
      { id: "C", text: "Quelle est la complexité du tri fusion dans le pire cas ?" },
    ]);
    expect(pairs.map((p) => [p.a, p.b])).toEqual([["A", "B"]]);
  });

  it("does not confuse questions that only differ by their code", () => {
    const pairs = findNearDuplicates([
      { id: "A", text: "Que affiche le programme `print(10 // 4)` en Python ?" },
      { id: "B", text: "Que affiche le programme `print(10 % 4)` en Python ?" },
    ]);
    expect(pairs).toEqual([]);
  });
});

describe("bias helpers", () => {
  it("measures how often the correct option is the longest", () => {
    const long = question({
      options: [
        { fr: "une réponse bien plus longue que les autres", en: "an answer much longer than the others" },
        { fr: "a", en: "a" },
        { fr: "b", en: "b" },
        { fr: "c", en: "c" },
      ],
      correct: 0,
    });
    expect(correctIsLongestShare([long, long, question()])).toBeCloseTo(2 / 3);
  });

  it("measures the position of the correct answer", () => {
    expect(positionShares([question({ correct: 0 }), question({ correct: 0 }), question({ correct: 3 })])).toEqual([
      2 / 3,
      0,
      0,
      1 / 3,
    ]);
  });
});
