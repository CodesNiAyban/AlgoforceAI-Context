// app/layout.tsx
import Spinner from "@/components/Spinner";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { auth } from "@clerk/nextjs/server";
import { Metadata } from "next";
import { ReactNode, Suspense } from "react";
import { Toaster } from "sonner";
import { ServiceStatusChecker } from "../../components/StatusIndicator";
import NavBar from "./components/NavBar";
import SidebarClient from "./components/SideBarClient";

interface LayoutProps {
  children: ReactNode;
}

export const metadata: Metadata = {
  title: {
    default: "AlgoForce",
    template: "AlgoForce | %s",
  },
  icons: { icon: "/icon.ico" },
  description: "AI assistant for Algoforce PH Inc.",
};

export default async function Layout({ children }: LayoutProps) {
  // 1. Authenticate the user
  const { userId } = await auth();

  if (!userId) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center">
        <p className="text-gray-500">Please sign in to view conversations.</p>
      </div>
    );
  }

  // 2. We no longer SSR‐fetch the conversations here; AppSidebar will do it via SWR.

  return (
    <>
      <TooltipProvider>
        <Suspense fallback={<Spinner />}>
          <SidebarProvider>
            <div className="flex min-h-screen w-full flex-col">
              <div className="flex min-h-0 w-full flex-1">
                <SidebarClient />
                <div className="bg-background flex min-h-0 flex-1 flex-col">
                  <NavBar />
                  <SidebarInset>
                    <ServiceStatusChecker />
                    <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col px-4 sm:px-6 lg:px-8">
                      {children}
                    </main>
                  </SidebarInset>
                </div>
              </div>
            </div>
          </SidebarProvider>
        </Suspense>
      </TooltipProvider>
      <Toaster position="bottom-right" richColors />
    </>
  );
}
