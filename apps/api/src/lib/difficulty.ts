import type { Difficulty } from "@prisma/client";

export const difficultyQuerySchemaValues = ["easy", "medium", "hard"] as const;
export type ApiDifficulty = (typeof difficultyQuerySchemaValues)[number];

const TO_DB: Record<ApiDifficulty, Difficulty> = {
  easy: "EASY",
  medium: "MEDIUM",
  hard: "HARD",
};

export function toDbDifficulty(value: ApiDifficulty): Difficulty {
  return TO_DB[value];
}

export function fromDbDifficulty(value: Difficulty): ApiDifficulty {
  return value.toLowerCase() as ApiDifficulty;
}
