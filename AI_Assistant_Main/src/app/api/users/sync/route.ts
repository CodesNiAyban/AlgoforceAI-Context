import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db/prisma";
import { computeUserStats } from "@/app/utils/user-stats";
import { rejectIfNotAdmin } from "@/lib/role";

type ClerkEmailAddress = { id: string; emailAddress: string };
type ClerkUserLite = {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  primaryEmailAddressId: string | null;
  emailAddresses: ClerkEmailAddress[];
  createdAt?: number | string | Date;
  lastSignInAt?: number | string | Date | null;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isDate = (v: unknown): v is Date =>
  v instanceof Date && !Number.isNaN(v.getTime());

function parseDate(v: unknown): Date | null {
  if (isDate(v)) return v;
  if (isNumber(v)) return new Date(v);
  if (isString(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toEmailArray(v: unknown): ClerkEmailAddress[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((e): ClerkEmailAddress | null => {
      if (!isObject(e)) return null;
      const id = e.id;
      const emailAddress = e.emailAddress;
      return isString(id) && isString(emailAddress)
        ? { id, emailAddress }
        : null;
    })
    .filter((x): x is ClerkEmailAddress => x !== null);
}

function toLite(v: unknown): ClerkUserLite | null {
  if (!isObject(v)) return null;
  const id = v.id;
  if (!isString(id)) return null;

  const username = isString(v.username) ? v.username : null;
  const firstName = isString(v.firstName) ? v.firstName : null;
  const lastName = isString(v.lastName) ? v.lastName : null;
  const imageUrl = isString(v.imageUrl) ? v.imageUrl : null;

  const primaryEmailAddressId = isString(v.primaryEmailAddressId)
    ? v.primaryEmailAddressId
    : null;

  const emailAddresses = toEmailArray(v.emailAddresses);

  const createdAt = parseDate(v.createdAt);
  const lastSignInAt = parseDate(v.lastSignInAt);

  return {
    id,
    username,
    firstName,
    lastName,
    imageUrl,
    primaryEmailAddressId,
    emailAddresses,
    createdAt: createdAt ?? undefined,
    lastSignInAt: lastSignInAt ?? null,
  };
}

function getPrimaryEmail(u: ClerkUserLite): string | null {
  const primary = u.emailAddresses.find(
    (e) => e.id === u.primaryEmailAddressId,
  );
  return primary?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? null;
}

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = await rejectIfNotAdmin();
  if (forbidden) return forbidden;

  const url = new URL(req.url);
  const batchRaw = url.searchParams.get("limit");
  const batch = Math.min(Math.max(Number(batchRaw ?? 100), 1), 500);

  let synced = 0;
  let offset = 0;

  const clerk = await clerkClient(); // call it for this Clerk version

  while (true) {
    const list = await clerk.users.getUserList({ limit: batch, offset });

    const rawData: unknown[] = Array.isArray(list?.data)
      ? (list.data as unknown[])
      : [];
    const users: ClerkUserLite[] = rawData
      .map(toLite)
      .filter((u): u is ClerkUserLite => u !== null);

    for (const u of users) {
      const email = getPrimaryEmail(u);

      // Upsert identity
      await prisma.userProfile.upsert({
        where: { clerkId: u.id },
        create: {
          clerkId: u.id,
          username: u.username,
          email,
          firstName: u.firstName,
          lastName: u.lastName,
          imageUrl: u.imageUrl,
          role: "user",
          firstSeenAt: parseDate(u.createdAt ?? null),
          lastSignInAt: parseDate(u.lastSignInAt ?? null),
          syncedAt: new Date(),
        },
        update: {
          username: u.username,
          email,
          firstName: u.firstName,
          lastName: u.lastName,
          imageUrl: u.imageUrl,
          firstSeenAt: parseDate(u.createdAt ?? null) ?? undefined,
          lastSignInAt: parseDate(u.lastSignInAt ?? null) ?? undefined,
          syncedAt: new Date(),
        },
      });

      // Materialize stats
      const stats = await computeUserStats(u.id);
      await prisma.userProfile.update({
        where: { clerkId: u.id },
        data: stats,
      });

      synced++;
    }

    if (users.length < batch) break;
    offset += batch;
  }

  return NextResponse.json({ synced });
}
