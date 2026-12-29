"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { PanelLeftIcon, SquarePen } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import LoginButton from "./LoginButton";
import { PresetSelector } from "./ModelSelector";
import Image from "next/image";

export default function NavBar() {
  const { isMobile, state } = useSidebar();
  const sidebarVisible = !isMobile && state === "expanded";
  const leftOffset = sidebarVisible ? "var(--sidebar-width)" : 0;
  const width = sidebarVisible ? `calc(100% - var(--sidebar-width))` : "100%";

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // --- Query params (canonical) ---
  const model = searchParams.get("model") ?? undefined;
  const userId = searchParams.get("userId") ?? undefined;
  const impersonating = Boolean(userId);

  // --- UI state for impersonation pill ---
  const [displayName, setDisplayName] = useState<string>("");
  const [profileImage, setProfileImage] = useState<string>("");

  useEffect(() => {
    if (!userId) {
      setDisplayName("");
      setProfileImage("");
      return;
    }
    fetch(`/api/user-info?uid=${encodeURIComponent(userId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) {
          setDisplayName(userId);
          return;
        }
        if (data?.username) setDisplayName(data.username);
        else if (data?.email) setDisplayName(data.email);
        else setDisplayName(userId);

        if (data?.imageUrl) setProfileImage(data.imageUrl);
      })
      .catch(() => setDisplayName(userId));
  }, [userId]);

  // --- New chat link: preserve model + userId (carry impersonation/context forward) ---
  const newChatHref = useMemo(() => {
    const sp = new URLSearchParams();
    if (model) sp.set("model", model);
    if (userId) sp.set("userId", userId);
    // if you previously used `initial`, you can add it here if needed:
    // sp.set("initial", "");
    return `/new${sp.toString() ? `?${sp.toString()}` : ""}`;
  }, [model, userId]);

  // --- Exit impersonation: drop only userId, keep everything else (incl. model) ---
  const exitImpersonation = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("userId");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <div
      className="pointer-events-none fixed top-0 z-30 p-2 transition-[left,width] duration-200"
      style={{ left: leftOffset, width }}
    >
      <div className="pointer-events-none flex w-full items-center justify-between p-0 md:h-14">
        {/* Left Section */}
        <div className="pointer-events-auto flex items-center gap-2">
          {!sidebarVisible && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <SidebarTrigger
                    className="hover:bg-accent hover:text-accent-foreground flex size-9 items-center justify-center rounded-md transition-colors"
                    aria-label="Open sidebar"
                  >
                    <PanelLeftIcon className="h-6 w-6" />
                  </SidebarTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="start">
                  Open sidebar
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="hover:bg-accent hover:text-accent-foreground flex size-9 items-center justify-center rounded-md transition-colors"
                    asChild
                    aria-label="New chat"
                  >
                    <Link href={newChatHref}>
                      <SquarePen className="h-6 w-6" />
                    </Link>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="start">
                  New chat
                </TooltipContent>
              </Tooltip>
            </>
          )}

          <PresetSelector />
        </div>

        {/* Right Section */}
        <div className="pointer-events-auto ml-auto flex items-center gap-3">
          {impersonating && (
            <div className="border-destructive/50 bg-destructive/10 flex items-center gap-2 rounded-md border px-2 py-1">
              {profileImage && (
                <Image
                  src={profileImage}
                  alt={displayName || "User"}
                  width={24}
                  height={24}
                  className="border-destructive/50 rounded-full border"
                />
              )}
              <Badge variant="destructive" className="uppercase">
                Impersonating
              </Badge>
              <span className="max-w-[300px] truncate font-mono text-xs sm:text-sm">
                {displayName || userId}
              </span>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={exitImpersonation}
                    className="border-destructive/50 text-destructive hover:bg-destructive/10"
                  >
                    Exit
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="end">
                  Stop impersonating and return to your context
                </TooltipContent>
              </Tooltip>
            </div>
          )}

          <LoginButton />
        </div>
      </div>
    </div>
  );
}
