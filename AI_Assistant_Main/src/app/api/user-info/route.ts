// app/api/user-info/route.ts
import { NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { rejectIfNotAdmin } from "@/lib/role";

// Minimal shape we actually use (no `any`)
type ClerkUser = {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  primaryEmailAddress?: { emailAddress?: string | null } | null;
  emailAddresses?: Array<{ emailAddress?: string | null }>;
};

type ClerkClientShape = {
  users: {
    getUser(id: string): Promise<ClerkUser>;
  };
};

async function getClerkClient(): Promise<ClerkClientShape> {
  const cc = clerkClient as unknown;
  // Some Clerk versions export a function that returns the client
  if (typeof cc === "function") {
    const resolved = await (cc as () => Promise<unknown>)();
    return resolved as ClerkClientShape;
  }
  // Others export the client instance directly
  return cc as ClerkClientShape;
}

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const url = new URL(req.url);
  const uid = url.searchParams.get("uid");
  if (!uid) {
    return NextResponse.json({ error: "Missing uid" }, { status: 400 });
  }

  // Allow self; otherwise require admin
  if (uid !== userId) {
    const forbidden = await rejectIfNotAdmin();
    if (forbidden) return forbidden;
  }

  try {
    const client = await getClerkClient();
    const user = await client.users.getUser(uid);

    const primaryEmail =
      user.primaryEmailAddress?.emailAddress ??
      user.emailAddresses?.[0]?.emailAddress ??
      null;

    return NextResponse.json({
      id: user.id,
      username: user.username,
      email: primaryEmail,
      firstName: user.firstName,
      lastName: user.lastName,
      imageUrl: user.imageUrl,
    });
  } catch {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
}
