/**
 * Three knowledge levels: category > subcategory > topic.
 * A topic is a question tag inside a subcategory (the question bank has no other
 * fine-grained label). Tags that are not concepts are ignored.
 */

/** Tags describing the question format or generic level, not a concept. */
export const NON_TOPIC_TAGS: ReadonlySet<string> = new Set([
  "code-output",
  "basics",
  "fundamentals",
  "general",
]);

export type ScopeLevel = "CATEGORY" | "SUBCATEGORY" | "TOPIC";

export type ScopeRef = {
  level: ScopeLevel;
  key: string;
  categoryId: string;
  subcategoryId: string | null;
  topic: string | null;
};

export const categoryKey = (categoryId: string) => `category:${categoryId}`;
export const subcategoryKey = (subcategoryId: string) => `subcategory:${subcategoryId}`;
export const topicKey = (subcategoryId: string, topic: string) => `topic:${subcategoryId}:${topic}`;

/**
 * Topics of a question: its tags minus format tags and minus tags that merely repeat the
 * subcategory or category name (those are already tracked at their own level).
 */
export function deriveTopics(
  tags: readonly string[],
  subcategorySlug?: string,
  categorySlug?: string,
): string[] {
  const parts = new Set<string>();
  for (const slug of [subcategorySlug, categorySlug]) {
    if (!slug) continue;
    parts.add(slug);
    for (const part of slug.split("-")) parts.add(part);
  }
  return [...new Set(tags)].filter((tag) => !NON_TOPIC_TAGS.has(tag) && !parts.has(tag)).sort();
}

/** Every scope an answer to this question contributes to. */
export function scopesForQuestion(input: {
  categoryId: string;
  subcategoryId: string;
  topics: readonly string[];
}): ScopeRef[] {
  return [
    {
      level: "CATEGORY",
      key: categoryKey(input.categoryId),
      categoryId: input.categoryId,
      subcategoryId: null,
      topic: null,
    },
    {
      level: "SUBCATEGORY",
      key: subcategoryKey(input.subcategoryId),
      categoryId: input.categoryId,
      subcategoryId: input.subcategoryId,
      topic: null,
    },
    ...input.topics.map((topic) => ({
      level: "TOPIC" as const,
      key: topicKey(input.subcategoryId, topic),
      categoryId: input.categoryId,
      subcategoryId: input.subcategoryId,
      topic,
    })),
  ];
}

/** "group-by" -> "group by". */
export function topicLabel(topic: string): string {
  return topic.replace(/-/g, " ");
}
