import type { InsertUser } from "../drizzle/schema";

export async function getDb() {
  return null;
}

export async function upsertUser(_user: InsertUser): Promise<void> {
  // Optional external DB persistence skipped when DATABASE_URL is not configured.
}

export async function getUserByOpenId(_openId: string) {
  return undefined;
}
