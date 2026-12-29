// app/(playground)/users/page.tsx
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { checkRole } from "@/lib/role";
import NoAccessAdmin from "@/components/no-access-admin";
import UsersPageClient from "./components/UsersPageClient";

export const metadata: Metadata = {
  title: "Users",
  icons: { icon: "/icon.ico" },
};

export default async function UsersPage() {
  const { userId } = await auth();
  if ((await checkRole("admin")) === false) return <NoAccessAdmin />;
  if (!userId) throw new Error("userId undefined");

  return <UsersPageClient />;
}
