import { createClient } from "@/lib/supabase/server";
import type { User } from "@supabase/supabase-js";
import { ensurePrismaUser } from "@/lib/ensure-prisma-user";
import { prisma } from "@/lib/prisma";

export type AuthenticatedProfile = {
  name: string;
  email: string;
  avatarUrl?: string;
};

export function isMissingAuthSession(error: unknown) {
  return error instanceof Error && error.name === "AuthSessionMissingError";
}

export function isRetryableAuthError(error: unknown) {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "AuthRetryableFetchError" ||
    /AuthRetryableFetchError|fetch failed|ETIMEDOUT|ECONNRESET|ENOTFOUND/i.test(
      `${error.name} ${error.message}`,
    )
  );
}

function metadataString(user: User, ...keys: string[]) {
  for (const key of keys) {
    const value = user.user_metadata[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

export function getAuthenticatedProfile(user: User): AuthenticatedProfile {
  const email = user.email ?? "";

  return {
    email,
    name: metadataString(user, "full_name", "name") ?? (email || "User"),
    avatarUrl: metadataString(user, "avatar_url", "picture"),
  };
}

export async function getAuthenticatedUser() {
  const supabase = await createClient();

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    return data.user;
  } catch (error) {
    if (isMissingAuthSession(error)) return null;
    throw error;
  }
}

export async function getAuthenticatedPrismaUser() {
  const user = await getAuthenticatedUser();
  if (!user) return null;

  const prismaUser = await ensurePrismaUser(user);
  return prismaUser;
}

export async function getAuthenticatedPrismaUserById() {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) return null;

  return prisma.user.findUnique({
    where: { id: currentUser.id },
  });
}

export async function getAuthenticatedPrismaUserSafe() {
  try {
    const user = await getAuthenticatedPrismaUser();
    return { user, unavailable: false as const };
  } catch (error) {
    if (isRetryableAuthError(error)) {
      console.warn("Supabase auth unavailable:", error instanceof Error ? error.name : "UnknownError");
      return { user: null, unavailable: true as const };
    }
    throw error;
  }
}