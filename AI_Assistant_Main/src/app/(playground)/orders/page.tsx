// app/orders/page.tsx
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import OrderPageClient from "./components/OrderPageClient";

export const metadata: Metadata = {
  title: "Orders",
  icons: { icon: "/icon.ico" },
};

type SearchParamsObj = Record<string, string | string[] | undefined>;

function toSearchParams(obj: SearchParamsObj): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const x of v) sp.append(k, x);
    } else {
      sp.set(k, v);
    }
  }
  return sp;
}

function isAdminFromClaims(claims: unknown): boolean {
  const role = (claims as { role?: unknown } | null | undefined)?.role;
  return typeof role === "string" && role.toLowerCase().trim() === "admin";
}

export default async function OrdersPage({
  searchParams,
}: {
  // Next’s async dynamic API: must await this
  searchParams: Promise<SearchParamsObj>;
}) {
  const { userId: currentUserId, sessionClaims } = await auth();
  if (!currentUserId) redirect("/sign-in?redirect_url=/orders");

  const spObj = await searchParams;
  const sp = toSearchParams(spObj);

  const rawRequested = sp.get("userId");
  const requestedUserId =
    rawRequested && rawRequested.trim().length > 0 ? rawRequested.trim() : null;

  const isAdmin = isAdminFromClaims(sessionClaims);

  // Decide what to pass to the client:
  // - admin + no userId   -> undefined  (fetch ALL)
  // - admin + userId=XYZ  -> "XYZ"      (impersonate)
  // - non-admin           -> currentUserId (own orders only)
  let targetUserId: string | undefined;
  if (isAdmin) {
    targetUserId = requestedUserId ?? undefined;
  } else {
    targetUserId = currentUserId;
  }

  // Canonicalize URL for non-admin impersonation attempts
  if (!isAdmin && requestedUserId && requestedUserId !== currentUserId) {
    sp.delete("userId");
    const qs = sp.toString();
    redirect(`/orders${qs ? `?${qs}` : ""}`);
  }

  return <OrderPageClient targetUserId={targetUserId} />;
}
