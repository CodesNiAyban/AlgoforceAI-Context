import { ThemeProvider } from "@/components/theme-provider";
import { ClerkProvider } from "@clerk/nextjs";
import { dark } from "@clerk/themes";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "quill/dist/quill.snow.css";
import "react-photo-view/dist/react-photo-view.css";
import { PhotoProviderWrapper } from "@/components/PhotoProviderWrapper";
import { TooltipProvider } from "@/components/ui/tooltip";
// import AIWakeRedirect from "../components/AIAssistantWakeRedirect";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "AlgoForce",
    template: "AlgoForce | %s",
  },
  icons: { icon: "/icon.ico" },
  description: "AI assistant for Algoforce PH Inc.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ClerkProvider
      appearance={{
        baseTheme: dark,
      }}
    >
      <TooltipProvider>
        <html lang="en" suppressHydrationWarning>
          <head />
          <link rel="icon" href="/icon.ico" type="image/x-icon" />
          <body className={`${geistSans.variable} ${geistMono.variable}`}>
            {/* <AIWakeRedirect/> */}
            <ThemeProvider
              attribute="class"
              defaultTheme="system"
              enableSystem
              disableTransitionOnChange
            >
              <PhotoProviderWrapper>
                <div className="flex h-screen">
                  <main className="flex-1">{children}</main>
                </div>
              </PhotoProviderWrapper>
            </ThemeProvider>
          </body>
        </html>
      </TooltipProvider>
    </ClerkProvider>
  );
}
