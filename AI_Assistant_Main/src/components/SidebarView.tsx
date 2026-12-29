// components/SidebarView.tsx
"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useAuth } from "@clerk/nextjs";
import {
  Brain,
  Edit,
  Eye,
  FileWarning,
  Logs,
  MoreHorizontal,
  SquarePen,
  Trash,
  Users as UsersIcon,
  AlertTriangle,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import React from "react";
import { SiBinance } from "react-icons/si";
import { SearchConversationDialog } from "./SearchConversationDialog";

export interface SidebarViewProps {
  categories: {
    title: string;
    items: {
      id: string;
      title: string;
      firstMessage: string;
      model?: string;
    }[];
  }[];
  currentId: string | null;
  isNewActive: boolean;
  isTrainActive: boolean;
  isAccountActive: boolean;
  isOrderActive: boolean;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onConversationClick: (id: string) => void;
  onOpenEdit: (id: string, title: string) => void;
  onOpenDelete: (id: string) => void;
  loadMoreRef: React.RefObject<HTMLDivElement | null>;
  isLoadingMore: boolean;
}

export default function SidebarView({
  categories,
  currentId,
  isNewActive,
  isOrderActive,
  hoveredId,
  onHover,
  onConversationClick,
  onOpenEdit,
  onOpenDelete,
  loadMoreRef,
  isLoadingMore,
}: SidebarViewProps) {
  const { isLoaded, userId: currentUserId, sessionClaims } = useAuth();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Hydration guard: ensure client & auth have mounted before rendering admin-only branches
  const [hydrated, setHydrated] = React.useState(false);
  React.useEffect(() => setHydrated(true), []);

  // Testing mode (env-stable on server & client)
  const appEnv = (process.env.NEXT_PUBLIC_APP_ENV ?? "").toLowerCase();
  const envLabel = process.env.NEXT_PUBLIC_ENV_LABEL;
  const isTesting = appEnv === "testing" || appEnv === "test";

  const model = searchParams.get("model") ?? undefined;
  const requestedUserId = searchParams.get("userId") ?? undefined;

  const role =
    typeof (sessionClaims as { role?: unknown } | null | undefined)?.role ===
    "string"
      ? ((sessionClaims as { role?: string } | null | undefined)?.role ?? "")
          .toLowerCase()
          .trim()
      : "";

  // Only consider admin after hydration to avoid SSR/CSR mismatch
  const safeIsAdmin = hydrated && isLoaded && role === "admin";

  // impersonation active when admin browsing as someone else (post-hydration)
  const safeImpersonating =
    safeIsAdmin &&
    !!requestedUserId &&
    !!currentUserId &&
    requestedUserId !== currentUserId;

  // Only show admin sections when admin and NOT impersonating
  const showAdminSections = safeIsAdmin && !safeImpersonating;

  const newChatHref = React.useMemo((): string => {
    const qp = new URLSearchParams();
    if (model) qp.set("model", model);
    if (requestedUserId) qp.set("userId", requestedUserId);
    const s = qp.toString();
    return `/new${s ? `?${s}` : ""}`;
  }, [model, requestedUserId]);

  const orderLogsHref = React.useMemo((): string => {
    const qp = new URLSearchParams();
    if (model) qp.set("model", model);
    if (requestedUserId) qp.set("userId", requestedUserId);
    qp.set("from", "sidebar");
    const s = qp.toString();
    return `/orders${s ? `?${s}` : ""}`;
  }, [model, requestedUserId]);

  // Admin-only Users page (hidden while impersonating)
  const usersHref = React.useMemo((): string => {
    const qp = new URLSearchParams();
    if (model) qp.set("model", model);
    qp.set("from", "sidebar");
    const s = qp.toString();
    return `/users${s ? `?${s}` : ""}`;
  }, [model]);

  const errorMonitorHref = React.useMemo((): string => {
    const qp = new URLSearchParams();
    if (model) qp.set("model", model);
    if (requestedUserId) qp.set("userId", requestedUserId);
    qp.set("from", "sidebar");
    const s = qp.toString();
    return `/watchdog${s ? `?${s}` : ""}`;
  }, [model, requestedUserId]);

  const watchdogErrorLogsHref = React.useMemo((): string => {
    const qp = new URLSearchParams();
    if (model) qp.set("model", model);
    qp.set("from", "sidebar");
    const s = qp.toString();
    return `/watchdog-error-logs${s ? `?${s}` : ""}`;
  }, [model]);

  const isInitialLoad =
    isLoadingMore && !categories.some((g) => g.items.length);

  return (
    <Sidebar variant="inset">
      <SidebarHeader>
        {/* Logo + Title row with TEST badge */}
        <SidebarMenu>
          <SidebarMenuItem className="flex items-center gap-2">
            <SidebarMenuButton size="lg" asChild>
              <Link href="/">
                <div className="flex items-center gap-3">
                  <Image
                    src="/algoforce.avif"
                    alt="AlgoForce Logo"
                    width={32}
                    height={32}
                    className="rounded-lg dark:invert"
                    priority
                  />
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span
                      className="flex items-center gap-2 truncate font-bold"
                      // Ensure React doesn't warn if this text flips post-hydration
                      suppressHydrationWarning
                    >
                      {safeIsAdmin ? "AlgoForce Admin" : "AlgoForce"}
                      {isTesting && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md border border-yellow-600 bg-yellow-200 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider text-yellow-900 uppercase dark:border-yellow-500 dark:bg-yellow-700/40 dark:text-yellow-100"
                          aria-label={`Environment: ${envLabel ?? "testing"}`}
                          title={`Environment: ${envLabel ?? "testing"}`}
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {envLabel ?? "Testing"}
                        </span>
                      )}
                    </span>
                    <span className="text-muted-foreground truncate text-xs font-bold">
                      AI Assistant
                    </span>
                  </div>
                </div>
              </Link>
            </SidebarMenuButton>

            <Tooltip>
              <TooltipTrigger className="cursor-pointer" asChild>
                <SidebarTrigger aria-label="Toggle sidebar" />
              </TooltipTrigger>
              <TooltipContent side="bottom">Toggle sidebar</TooltipContent>
            </Tooltip>
          </SidebarMenuItem>
        </SidebarMenu>

        {/* Big, loud banner for testing mode */}
        {isTesting && (
          <div
            role="status"
            aria-live="polite"
            className="mt-2 flex items-center gap-2 rounded-lg border border-yellow-700 bg-yellow-400/80 px-3 py-2 text-yellow-950 shadow-sm dark:border-yellow-600 dark:bg-yellow-600/30 dark:text-yellow-100"
          >
            <AlertTriangle className="h-4 w-4" />
            <span>
              TESTING MODE ACTIVE
            </span>
            {envLabel && (
              <span className="ml-auto rounded bg-yellow-200/70 px-2 py-0.5 font-mono text-[10px] font-bold dark:bg-yellow-800/50">
                {envLabel}
              </span>
            )}
          </div>
        )}

        <SidebarMenuButton asChild isActive={isNewActive}>
          <Link
            href={newChatHref}
            className="flex cursor-pointer items-center gap-2"
          >
            <SquarePen className="h-6 w-6" /> New Chat
          </Link>
        </SidebarMenuButton>

        <SearchConversationDialog />

        {/* Admin-only sections, hidden while impersonating (post-hydration) */}
        {showAdminSections && (
          <>
            <SidebarMenuButton asChild isActive={pathname === "/train"}>
              <Link href="/train" className="flex items-center gap-2">
                <Brain className="h-6 w-6" /> RAG Training Data
              </Link>
            </SidebarMenuButton>

            <SidebarMenuButton
              asChild
              isActive={pathname.startsWith("/accounts")}
            >
              <Link href="/accounts" className="flex items-center gap-2">
                <SiBinance className="h-6 w-6" /> Binance Accounts
              </Link>
            </SidebarMenuButton>

            <SidebarMenuButton asChild isActive={pathname === "/users"}>
              <Link href={usersHref} className="flex items-center gap-2">
                <UsersIcon className="h-6 w-6" /> User Management
              </Link>
            </SidebarMenuButton>

            <SidebarMenuButton
              asChild
              isActive={pathname.startsWith("/watchdog-error-logs")}
            >
              <Link
                href={watchdogErrorLogsHref}
                className="flex items-center gap-2"
              >
                <FileWarning className="h-6 w-6" /> Watchdog Error Logs
              </Link>
            </SidebarMenuButton>
          </>
        )}

        <SidebarMenuButton asChild isActive={isOrderActive}>
          <Link href={orderLogsHref} className="flex items-center gap-2">
            <Logs className="h-6 w-6" /> Chat Order Logs
          </Link>
        </SidebarMenuButton>

        <SidebarMenuButton asChild>
          <Link
            href={errorMonitorHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2"
            aria-label="Open Error Monitor in a new tab"
          >
            <Eye className="h-6 w-6" /> Error Monitoring
          </Link>
        </SidebarMenuButton>
      </SidebarHeader>

      <SidebarContent>
        {categories.map((grp) => (
          <SidebarGroup key={grp.title}>
            <SidebarGroupLabel>{grp.title}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {grp.items.map((item) => (
                  <SidebarMenuItem
                    key={item.id}
                    onMouseEnter={() => onHover(item.id)}
                    onMouseLeave={() => onHover(null)}
                    className="relative flex items-center justify-between"
                  >
                    <SidebarMenuButton asChild isActive={item.id === currentId}>
                      <button
                        className="flex w-full cursor-pointer px-2 py-1 text-left"
                        onClick={(e) => {
                          e.preventDefault();
                          onConversationClick(item.id);
                        }}
                      >
                        <span
                          className={`flex-1 truncate ${
                            hoveredId === item.id ? "pr-8" : "pr-2"
                          }`}
                        >
                          {item.title}
                        </span>
                      </button>
                    </SidebarMenuButton>

                    <div className="absolute top-1/2 right-1 -translate-y-1/2">
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <button
                            onClick={(e) => e.stopPropagation()}
                            className={`cursor-pointer rounded p-1 transition-opacity ${
                              hoveredId === item.id
                                ? "opacity-100"
                                : "opacity-0"
                            }`}
                            aria-label="Conversation options"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuLabel>Actions</DropdownMenuLabel>
                          <DropdownMenuItem
                            onSelect={() => onOpenDelete(item.id)}
                          >
                            <Trash className="text-destructive mr-2 h-4 w-4" />{" "}
                            Delete
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => onOpenEdit(item.id, item.title)}
                          >
                            <Edit className="mr-2 h-4 w-4" /> Edit Title
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}

        {isLoadingMore && (
          <div className={cn("space-y-4 px-3", isInitialLoad ? "py-4" : "")}>
            {isInitialLoad && <Skeleton className="h-4 w-24 rounded" />}
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-full rounded" />
            ))}
          </div>
        )}

        <div ref={loadMoreRef} />
      </SidebarContent>

      <SidebarFooter />
      <SidebarRail />
    </Sidebar>
  );
}
