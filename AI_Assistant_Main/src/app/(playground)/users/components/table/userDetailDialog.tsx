/* app/(playground)/users/components/UserDetailDialog.tsx */
"use client";

import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Activity,
  AtSign,
  Copy,
  ExternalLink,
  LogIn,
  Mail,
  MessageSquare,
  Shield,
  Trash,
  User,
  User as UserIcon,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

import { buildChatUrl } from "@/app/utils/chat-url";
import type { AdminUser } from "../UsersPageClient";

/* ── helpers ─────────────────────────────────────────────────────────────── */
const fmtNum = (n: number | null | undefined) =>
  typeof n === "number" && Number.isFinite(n)
    ? new Intl.NumberFormat().format(n)
    : "0";

const toLocal = (d?: string | Date | null): string => {
  if (!d) return "—";
  try {
    const date = typeof d === "string" ? new Date(d) : d;
    return new Date(date).toLocaleString();
  } catch {
    return "—";
  }
};

/** Bucketed relative label like "last 1 day / last 3 days / last 12 hours / last 37 minutes" + exact datetime */
const relativeBucketWithExact = (d?: string | Date | null): string => {
  if (!d) return "—";
  const ts =
    typeof d === "string" ? new Date(d).getTime() : (d as Date).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return `just now — ${toLocal(d)}`;
  if (mins < 60)
    return `last ${mins} minute${mins === 1 ? "" : "s"} — ${toLocal(d)}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24)
    return `last ${hours} hour${hours === 1 ? "" : "s"} — ${toLocal(d)}`;
  const days = Math.floor(hours / 24);
  return `last ${days} day${days === 1 ? "" : "s"} — ${toLocal(d)}`;
};

/* ── tiny UI atoms ───────────────────────────────────────────────────────── */
const MetaChip = ({ children }: { children: React.ReactNode }) => (
  <span className="text-muted-foreground inline-flex h-6 items-center rounded-md border px-2 text-[11px] leading-none">
    {children}
  </span>
);

const RoleBadge = ({ role }: { role?: string | null }) =>
  role ? (
    <Badge
      variant="outline"
      className="inline-flex h-6 items-center px-2 text-[11px] leading-none font-semibold tracking-wider uppercase"
    >
      {role}
    </Badge>
  ) : null;

const SectionHeader = ({
  icon,
  title,
}: {
  icon: React.ReactNode;
  title: string;
}) => (
  <div className="mt-6 mb-3 inline-flex items-center">
    {icon}
    <span className="ml-2 text-[11px] font-semibold tracking-wider uppercase">
      {title}
    </span>
  </div>
);

/** Tile copy button (aligned with baseline) */
const CopyBtn = ({ value, label }: { value?: string | null; label: string }) =>
  value ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(String(value));
            toast(`${label} copied`);
          }}
          className="hover:bg-accent inline-flex h-5 w-5 items-center justify-center rounded focus:outline-none"
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy {label}</TooltipContent>
    </Tooltip>
  ) : null;

/** Chip-sized copy button (perfectly centered inside chip) */
const ChipCopyBtn = ({
  value,
  label,
}: {
  value?: string | null;
  label: string;
}) =>
  value ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(String(value));
            toast(`${label} copied`);
          }}
          className="hover:bg-accent/60 ml-1 inline-flex h-4 w-4 items-center justify-center rounded"
        >
          <Copy className="h-3 w-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy {label}</TooltipContent>
    </Tooltip>
  ) : null;

const Tile = ({
  label,
  value,
  copy,
  className,
}: {
  label: string;
  value: React.ReactNode;
  copy?: string | null;
  className?: string;
}) => (
  <div
    className={`flex h-full flex-col gap-1 rounded-md border p-4 ${className ?? ""}`}
  >
    <span className="text-muted-foreground text-xs tracking-wide uppercase">
      {label}
    </span>
    <span className="flex items-center gap-2 text-sm">
      <span className="min-w-0 break-words">{value}</span>
      {copy ? <CopyBtn value={copy} label={label} /> : null}
    </span>
  </div>
);

/* Progress bar for order success ratio */
function SuccessBar({ success, total }: { success: number; total: number }) {
  const pct = total > 0 ? Math.round((success / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="bg-muted relative h-2 w-32 overflow-hidden rounded">
        <div
          className="absolute top-0 left-0 h-2 bg-emerald-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-muted-foreground text-xs">{pct}%</span>
    </div>
  );
}

/* ── dialog component ───────────────────────────────────────────────────── */
export interface UserDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AdminUser | null;
}

export default function UserDetailDialog({
  open,
  onOpenChange,
  user,
}: UserDetailDialogProps) {
  // Hooks first
  const router = useRouter();
  const params = useSearchParams();
  const model = params.get("model") ?? "gpt-4.1";
  const [busy, setBusy] = React.useState<"delete" | "sync" | null>(null);

  // Derived (safe)
  const name =
    user?.username ||
    [user?.firstName ?? "", user?.lastName ?? ""].join(" ").trim() ||
    user?.email ||
    user?.id ||
    "—";
  const canDeleteTarget = (user?.role ?? "user").toLowerCase() !== "admin";
  const success = user?.totalOrdersSuccess ?? 0;
  const failed = user?.totalOrdersFailed ?? 0;
  const totalOrders = user?.totalOrders ?? 0;

  /* actions */
  const impersonate = () => {
    if (!user) return;
    const qp = new URLSearchParams({ userId: user.id, model, from: "users" });
    router.push("/?" + qp.toString());
  };

  const viewOrders = () => {
    if (!user) return;
    const qp = new URLSearchParams({ userId: user.id, model, from: "users" });
    router.push("/orders?" + qp.toString());
  };

  const startChat = () => {
    if (!user) return;
    window.open(
      buildChatUrl({
        base: window.location.origin,
        conversationId: "new",
        model,
        userId: user.id,
        from: "users",
      }),
      "_blank",
      "noreferrer",
    );
  };

  const recomputeStats = async () => {
    if (busy || !user) return;
    setBusy("sync");
    const op = (async () => {
      const res = await fetch(`/api/users/${user.clerkId ?? user.id}`, {
        method: "PATCH",
      });
      if (!res.ok) throw new Error(await res.text());
      await res.json();
      await router.refresh();
    })();

    toast.promise(op, {
      loading: "Recomputing stats…",
      success: "Stats refreshed.",
      error: "Failed to recompute stats",
    });

    try {
      await op;
    } finally {
      setBusy(null);
    }
  };

  const removeUser = async () => {
    if (busy || !user) return;
    setBusy("delete");
    const op = (async () => {
      const res = await fetch(`/api/users/${user.clerkId ?? user.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await res.text());
      await res.json();
      onOpenChange(false);
      await router.refresh();
    })();

    toast.promise(op, {
      loading: "Deleting user…",
      success: "User deleted",
      error: "Delete failed",
    });

    try {
      await op;
    } finally {
      setBusy(null);
      router.refresh();
    }
  };

  /* ── JSX ──────────────────────────────────────────────────────────────── */
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Grid rows ensure the middle is scrollable */}
      <DialogContent className="h:[85vh] grid max-w-5xl grid-rows-[auto,1fr,auto] p-0 sm:h-[85vh] sm:max-w-6xl">
        {/* HEADER */}
        <DialogHeader className="px-6 pt-4 pb-4 sm:px-8">
          <div className="flex items-center gap-4">
            {/* avatar */}
            <div className="bg-muted relative h-14 w-14 shrink-0 overflow-hidden rounded-full border">
              {user?.imageUrl ? (
                <Image
                  alt={name}
                  src={user.imageUrl}
                  fill
                  sizes="56px"
                  className="object-cover"
                />
              ) : (
                <UserIcon className="text-muted-foreground h-full w-full p-3" />
              )}
            </div>

            {/* identity basics */}
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-xl leading-tight font-bold">
                {name}
              </DialogTitle>

              {/* Ordered: username → email → role */}
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {user?.username && (
                  <MetaChip>
                    <AtSign className="mr-1 h-3.5 w-3.5" />
                    {user.username}
                  </MetaChip>
                )}
                {user?.email && (
                  <MetaChip>
                    <Mail className="mr-1 h-3.5 w-3.5" />
                    <span className="max-w-[240px] truncate sm:max-w-[360px]">
                      {user.email}
                    </span>
                    <ChipCopyBtn value={user.email} label="Email" />
                  </MetaChip>
                )}
                <RoleBadge role={user?.role} />
              </div>

              {/* IDs row */}
              <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-2">
                  ID: <code className="truncate">{user?.id ?? "—"}</code>
                  <CopyBtn value={user?.id} label="User ID" />
                </span>
                {user?.clerkId ? (
                  <span className="inline-flex items-center gap-2">
                    Clerk: <code className="truncate">{user.clerkId}</code>
                    <CopyBtn value={user.clerkId} label="Clerk ID" />
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </DialogHeader>

        {/* BODY (scrolls) */}
        <ScrollArea className="row-start-2 row-end-3 h-full overflow-y-auto">
          <div className="px-6 pt-2 pb-6 sm:px-8">
            {!user ? (
              <div className="text-muted-foreground grid h-[50vh] place-items-center text-sm">
                No user selected.
              </div>
            ) : (
              <>
                {/* Identity */}
                <SectionHeader
                  icon={<User className="h-4 w-4" />}
                  title="Identity"
                />
                <div className="grid auto-rows-[1fr] gap-4 sm:grid-cols-2 md:grid-cols-3">
                  <Tile label="First Name" value={user.firstName ?? "—"} />
                  <Tile label="Last Name" value={user.lastName ?? "—"} />
                  <Tile
                    label="Email"
                    value={
                      <span className="inline-flex items-center gap-1">
                        <Mail className="h-3.5 w-3.5" />
                        {user.email ?? "—"}
                      </span>
                    }
                    copy={user.email ?? null}
                  />
                  {/* Removed Created / Updated as requested */}
                  <Tile
                    label="Last Sign-in"
                    value={relativeBucketWithExact(user.lastSignInAt)}
                  />
                  {/* Added Synced At here too */}
                  <Tile label="Synced At" value={toLocal(user.syncedAt)} />
                </div>

                {/* Activity Snapshot (bucketed phrasing + exact time) */}
                <SectionHeader
                  icon={<Activity className="h-4 w-4" />}
                  title="Activity"
                />
                <div className="grid auto-rows-[1fr] gap-4 sm:grid-cols-2 md:grid-cols-3">
                  <Tile
                    label="Last Active"
                    value={relativeBucketWithExact(user.lastActiveAt)}
                  />
                  <Tile
                    label="Last Conversation"
                    value={relativeBucketWithExact(user.lastConversationAt)}
                  />
                  <Tile
                    label="Last Message"
                    value={relativeBucketWithExact(user.lastMessageAt)}
                  />
                  {/* Renamed First Seen → Account Created */}
                  <Tile
                    label="Account Created"
                    value={toLocal(user.firstSeenAt)}
                  />
                </div>

                {/* KPIs (emoji labels, no colored numbers) */}
                <SectionHeader
                  icon={<ExternalLink className="h-4 w-4" />}
                  title="Stats"
                />
                <div className="grid auto-rows-[1fr] gap-4 sm:grid-cols-2 md:grid-cols-4">
                  <Tile
                    label="Conversations"
                    value={fmtNum(user.totalConversations)}
                  />
                  <Tile
                    label="Messages (All)"
                    value={fmtNum(user.totalMessages)}
                  />
                  <Tile
                    label="User Messages"
                    value={fmtNum(user.totalUserMessages)}
                  />
                  <Tile
                    label="AI Messages"
                    value={fmtNum(user.totalAssistantMsgs)}
                  />
                  <Tile label="Orders (Total)" value={fmtNum(totalOrders)} />
                  <Tile label="Orders ✅" value={fmtNum(success)} />
                  <Tile label="Orders ❌" value={fmtNum(failed)} />
                  <Tile
                    label="Success Rate"
                    value={<SuccessBar success={success} total={totalOrders} />}
                  />
                </div>

                {/* Recency windows */}
                <SectionHeader
                  icon={<Shield className="h-4 w-4" />}
                  title="Last 30 Days"
                />
                <div className="flex flex-wrap gap-2">
                  <MetaChip>Msgs: {fmtNum(user.messagesLast30d)}</MetaChip>
                  <MetaChip>Orders: {fmtNum(user.ordersLast30d)}</MetaChip>
                </div>
              </>
            )}
          </div>
        </ScrollArea>

        {/* FOOTER */}
        <DialogFooter className="row-start-3 row-end-4 flex items-center justify-between border-t px-6 py-3 sm:px-8">
          <div className="mr-auto flex flex-wrap items-center gap-2">
            {/* ⬇️ Hide delete for admin targets */}
            {canDeleteTarget && (
              <>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={removeUser}
                  disabled={busy !== null || !user}
                >
                  <Trash className="mr-2 h-4 w-4" />
                  Delete
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={impersonate}
                  disabled={busy !== null || !user}
                >
                  <LogIn className="mr-2 h-4 w-4" />
                  Impersonate
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={viewOrders}
                  disabled={busy !== null || !user}
                >
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Orders
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={startChat}
                  disabled={busy !== null || !user}
                >
                  <MessageSquare className="mr-2 h-4 w-4" />
                  Create Chat
                </Button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={recomputeStats}
              disabled={busy !== null || !user}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Recompute Stats
            </Button>
            <DialogClose asChild>
              <Button size="sm">Close</Button>
            </DialogClose>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
