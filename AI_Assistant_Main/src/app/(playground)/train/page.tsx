// app/train/page.tsx
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
// import TrainingView from "./components/TrainingView_NEW_BASELINE";
import TrainingPageClient from "./components/TrainingPageClient";
import { checkRole } from "@/lib/role";
import NoAccessAdmin from "@/components/no-access-admin";
// React Server Components (RSC) don't run in the browser. They run on the server, during the request.

export const metadata: Metadata = {
  title: "RAG Training",
  icons: { icon: "/icon.ico" },
};

export default async function TrainingPage() {
  const { userId } = await auth();
  if (!userId) throw new Error("userId undefined");

  if (await checkRole("admin") === false) return <NoAccessAdmin />;
  else return <TrainingPageClient />;
}
