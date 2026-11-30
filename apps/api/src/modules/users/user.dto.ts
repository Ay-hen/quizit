import type { User } from "@prisma/client";

/** The only shape in which a user ever leaves the API. passwordHash is never included. */
export function toPublicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    role: user.role,
    isDemo: user.isDemo,
    emailVerified: user.emailVerifiedAt !== null,
    preferredLocale: user.preferredLocale,
    theme: user.theme,
    dailyGoal: user.dailyGoal,
    createdAt: user.createdAt,
  };
}

export type PublicUser = ReturnType<typeof toPublicUser>;
