// app/train/page.tsx
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import AccountPageClient from "./components/AccountsPageClient";
import NoAccessAdmin from "@/components/no-access-admin";
import { checkRole } from "@/lib/role";
// import TrainingView from "./components/TrainingView_NEW_BASELINE";
// React Server Components (RSC) don't run in the browser. They run on the server, during the request.

export const metadata: Metadata = {
  title: "Accounts",
  icons: { icon: "/icon.ico" },
};

export default async function TrainingPage() {
  const { userId } = await auth();
  if (await checkRole("admin") === false) return <NoAccessAdmin />;
  if (!userId) throw new Error("userId undefined");

  return (
    <>
      <AccountPageClient />
    </>
  );
}
