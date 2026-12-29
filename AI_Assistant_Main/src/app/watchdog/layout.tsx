// app/watchdog/layout.tsx
// This file sets up the layout for the Watchdog application, providing a WebSocket context for

import { Metadata } from "next";
import { ReactNode } from "react";
import { WatchdogWSProvider } from "./components/WatchdogWS";

export const metadata: Metadata = {
  title: "Watchdog",
  icons: { icon: "/icon.ico" },
};

interface VoiceLayoutProps {
  children: ReactNode;
}

export default function VoiceLayout({ children }: VoiceLayoutProps) {
  // This is now a pure server component—no client logic here.
  return (
    <>
      <WatchdogWSProvider>{children}</WatchdogWSProvider>
    </>
  );
}
