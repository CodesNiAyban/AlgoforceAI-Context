// app/watchdog-errors/page.tsx
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import WatchdogErrorsPageClient from "./components/ErrorLogPageClient";

export const metadata: Metadata = {
  title: "Watchdog Errors (Lifecycle)",
  icons: { icon: "/icon.ico" },
};

function isAdminFromClaims(claims: unknown): boolean {
  const role = (claims as { role?: unknown } | null | undefined)?.role;
  return typeof role === "string" && role.toLowerCase().trim() === "admin";
}

export default async function WatchdogErrorsPage() {
  const { userId, sessionClaims } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/watchdog-errors");
  if (!isAdminFromClaims(sessionClaims)) redirect("/");
  return <WatchdogErrorsPageClient />;
}
