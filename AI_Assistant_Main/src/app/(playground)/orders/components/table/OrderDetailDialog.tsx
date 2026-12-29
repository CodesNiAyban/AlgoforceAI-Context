/* app/(playground)/orders/components/OrderDetailDialog.tsx */
"use client";

import Image from "next/image";
import * as React from "react";
import { useUser } from "@clerk/nextjs";

import { getColorForStrategy } from "@/app/utils/account-color-utils";
import { getColorForPlatform } from "@/app/utils/order-color-utils";
import { buildChatUrl } from "@/app/utils/chat-url";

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
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import type { TradingOrder } from "@prisma/client";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Receipt as ReceiptIcon,
  User as UserIcon,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

/* ---------------------------------------------------------------------------
 * Types
 * ------------------------------------------------------------------------- */
type JsonPrimitive = string | number | boolean | null;
type JsonObject = { [k: string]: JsonValue };
type JsonArray = JsonValue[];
type JsonValue = JsonPrimitive | JsonObject | JsonArray;

interface MetaUser {
  id?: string;
  userName?: string;
  email?: string;
  imageUrl?: string;
  firstName?: string;
  lastName?: string;
  role?: string;
}

interface MetaShape {
  user?: MetaUser;
  [k: string]: JsonValue | MetaUser | undefined;
}

/* ---------------------------------------------------------------------------
 * Utils
 * ------------------------------------------------------------------------- */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isMetaUser(v: unknown): v is MetaUser {
  if (!isRecord(v)) return false;
  const isOptStr = (x: unknown) => x === undefined || typeof x === "string";
  const { id, userName, email, imageUrl, firstName, lastName, role } = v;
  return (
    isOptStr(id) &&
    isOptStr(userName) &&
    isOptStr(email) &&
    isOptStr(imageUrl) &&
    isOptStr(firstName) &&
    isOptStr(lastName) &&
    isOptStr(role)
  );
}

function getMeta(order: TradingOrder): MetaShape {
  const raw = order.meta as unknown;
  if (!isRecord(raw)) return {};
  const m: MetaShape = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "user") {
      if (isMetaUser(v)) m.user = v;
      continue;
    }
    m[k] = v as JsonValue | undefined;
  }
  return m;
}

const toLocal = (d: unknown): string => {
  try {
    const date =
      typeof d === "string" || typeof d === "number"
        ? new Date(d)
        : (d as Date);
    return new Date(date).toLocaleString();
  } catch {
    return String(d ?? "");
  }
};

const joinSymbols = (symbols: string | string[] | null): string[] =>
  Array.isArray(symbols)
    ? symbols.map(String)
    : typeof symbols === "string"
      ? [symbols]
      : [];

/* ---------------------------------------------------------------------------
 * UI helpers
 * ------------------------------------------------------------------------- */
function SectionHeader({
  icon,
  title,
}: {
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <div className="mb-3 inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs font-semibold uppercase">
      {icon}
      <span>{title}</span>
    </div>
  );
}

function Chip({
  children,
  tone = "neutral",
  icon,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "danger" | "info";
  icon?: React.ReactNode;
}) {
  const toneClass =
    tone === "success"
      ? "bg-emerald-100 text-emerald-900"
      : tone === "danger"
        ? "bg-rose-100 text-rose-900"
        : tone === "info"
          ? "bg-sky-100 text-sky-900"
          : "bg-muted text-foreground";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${toneClass}`}
    >
      {icon}
      {children}
    </span>
  );
}

function CopyBtn({ value, label }: { value?: string; label: string }) {
  const onCopy = () => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    toast(`${label} copied!`);
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="hover:bg-accent mt-1 shrink-0"
          onClick={onCopy}
          disabled={!value}
          aria-label={`Copy ${label}`}
        >
          <Copy className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy to clipboard</TooltipContent>
    </Tooltip>
  );
}

function Stat({
  label,
  value,
  copyTarget,
}: {
  label: string;
  value: React.ReactNode;
  copyTarget?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-2 rounded-md border p-3">
      <div className="min-w-0">
        <span className="text-muted-foreground mb-1 block text-xs">
          {label}
        </span>
        <span className="text-sm leading-snug font-medium break-words">
          {value}
        </span>
      </div>
      {copyTarget ? <CopyBtn value={copyTarget} label={label} /> : null}
    </div>
  );
}

/* ------------ recursive JSON renderer (with truncation) --------------- */
function RenderValue({ value }: { value: JsonValue | unknown }) {
  const isPrimitive =
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean";

  if (isPrimitive) {
    const strVal = String(value);
    const truncated = strVal.length > 200 ? strVal.slice(0, 200) + "…" : strVal;
    return (
      <span
        className="block max-w-[600px] overflow-hidden break-words text-ellipsis whitespace-pre-wrap"
        title={strVal}
      >
        {truncated}
      </span>
    );
  }

  if (Array.isArray(value)) {
    const arr = value as JsonArray;
    return (
      <div className="max-w-[600px] overflow-x-auto">
        <Table className="min-w-full text-xs">
          <TableBody>
            {arr.map((item, idx) => (
              <TableRow key={idx} className="align-top">
                <TableCell className="text-muted-foreground w-[80px] font-mono">
                  [{idx}]
                </TableCell>
                <TableCell className="max-w-[500px]">
                  <RenderValue value={item} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  if (isRecord(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    return (
      <div className="max-w-[600px] overflow-x-auto">
        <Table className="min-w-full text-xs">
          <TableBody>
            {entries.map(([k, v]) => (
              <TableRow key={k} className="align-top">
                <TableCell className="min-w-[120px] font-mono font-semibold break-words whitespace-pre-wrap">
                  {k}
                </TableCell>
                <TableCell className="max-w-[500px]">
                  <RenderValue value={v} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  return <span>{String(value)}</span>;
}

/* ---------------- Profile card ------------------- */
function ProfileCard({ user }: { user?: MetaUser }) {
  const fullName =
    (user?.firstName || user?.lastName
      ? `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()
      : "") || "Unknown";

  return (
    <section className="mb-6">
      <SectionHeader icon={<UserIcon className="h-4 w-4" />} title="User" />
      <div className="flex items-start gap-4 rounded-md border p-4">
        <div className="bg-muted relative h-12 w-12 shrink-0 overflow-hidden rounded-full border">
          <Image
            src={
              user?.imageUrl ??
              "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>"
            }
            alt={fullName}
            fill
            sizes="48px"
            className="object-cover"
            unoptimized
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold">{fullName}</span>
            {user?.userName ? (
              <span className="text-muted-foreground text-sm">
                @{user.userName}
              </span>
            ) : null}
            {user?.role ? (
              <Badge variant="outline" className="text-[10px] uppercase">
                {user.role}
              </Badge>
            ) : null}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Stat
              label="User ID"
              value={<span className="font-mono">{user?.id ?? "NA"}</span>}
              copyTarget={user?.id}
            />
            <Stat
              label="Email"
              value={user?.email ?? "NA"}
              copyTarget={user?.email}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- main component ------------------- */
export interface OrderDetailDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  order: TradingOrder;
}

export default function OrderDetailDialog({
  open,
  setOpen,
  order,
}: OrderDetailDialogProps) {
  const meta = getMeta(order);
  const metaUser = meta.user;
  const displayPair =
    order.pairName || joinSymbols(order.symbols as string | string[]).join("_");
  const symbolsArr = joinSymbols(order.symbols as string | string[] | null);

  const prettyOrderId = React.useMemo(() => {
    const orderId = order.orderId ?? "";
    if (!orderId) return "NA";
    const idList = orderId.split(/\s*,\s*/).filter(Boolean);
    const symbolList = symbolsArr.length ? symbolsArr : ["???"];
    if (symbolList.length === 1) {
      const id = idList[0] ?? "";
      const shortId = id.replace(/-/g, "");
      return `${symbolList[0]}(${shortId})`;
    }
    return symbolList
      .map((sym, idx) => {
        const id = idList[idx] ?? idList[0] ?? "";
        const shortId = id.replace(/-/g, "");
        return `${sym}(${shortId})`;
      })
      .join("\n");
  }, [order.orderId, symbolsArr]);

  const orderIdCopy = order.orderId ?? "";

  const statusChip =
    order.status === "Success" ? (
      <Chip tone="success" icon={<CheckCircle2 className="h-3.5 w-3.5" />}>
        SUCCESS
      </Chip>
    ) : order.status === "Failed" ? (
      <Chip tone="danger" icon={<XCircle className="h-3.5 w-3.5" />}>
        FAILED
      </Chip>
    ) : (
      <Chip tone="info" icon={<Info className="h-3.5 w-3.5" />}>
        {String(order.status).toUpperCase()}
      </Chip>
    );

  // Footer "Open in chat" action (moved from body)
  const { user } = useUser();
  const [opening, setOpening] = React.useState(false);
  const openChat = async () => {
    if (opening) return;
    setOpening(true);
    try {
      if (!order.messageId) {
        toast.warning("No messageId on this order.");
        return;
      }
      const origin = window.location.origin;
      const current = new URLSearchParams(window.location.search);
      const model = current.get("model") ?? "gpt-4.1";

      // Ask backend for the conversation + owner
      const res = await fetch(`/api/messages/${order.messageId}/conversation`);
      if (!res.ok) throw new Error();
      const { conversationId, ownerId } = (await res.json()) as {
        conversationId?: string;
        ownerId?: string | null;
      };
      if (!conversationId) throw new Error();

      const currentUserId = user?.id;
      const userId =
        ownerId && currentUserId && ownerId !== currentUserId
          ? ownerId
          : undefined;

      const href = buildChatUrl({
        base: origin,
        conversationId,
        model,
        userId,
        msg: String(order.messageId),
        from: "order",
        preserve: current,
      });

      window.open(href, "_blank", "noreferrer");
    } catch {
      toast.error("Unable to open chat", {
        description: "Conversation not found or you don’t have access.",
      });
    } finally {
      setOpening(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <TooltipProvider delayDuration={200}>
        <DialogContent className="grid h-[85vh] max-w-5xl grid-rows-[auto,1fr,auto] p-6 sm:max-w-6xl sm:p-8">
          {/* header */}
          <DialogHeader className="bg-background/60 sticky top-0 z-10 border-b pb-4 backdrop-blur">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  color={getColorForPlatform(order.platform)}
                  className="uppercase"
                >
                  {order.platform}
                </Badge>
                <Badge
                  color={getColorForStrategy(order.strategy)}
                  variant="secondary"
                  className="capitalize"
                >
                  {order.strategy}
                </Badge>
                {statusChip}
              </div>
              <DialogTitle className="flex text-2xl font-bold break-words">
                {order.mode === "OPEN" ? "OPEN " : "CLOSE "}
                {displayPair}
              </DialogTitle>
              <div className="text-muted-foreground mt-1 flex flex-wrap gap-3 truncate text-sm">
                <span className="break-all">DB ID: {order.id}</span>
                <span>• Ordered at {toLocal(order.createdAt)}</span>
              </div>
            </div>
          </DialogHeader>

          {/* body (scrollable) */}
          <ScrollArea className="flex-1 overflow-auto pr-2">
            {metaUser ? <ProfileCard user={metaUser} /> : null}

            <SectionHeader
              icon={<ReceiptIcon className="h-4 w-4" />}
              title="Order Overview"
            />
            <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Stat label="Account" value={order.accountName} />
              <Stat label="Mode" value={order.mode} />
              <Stat
                label="Pair"
                value={
                  displayPair || joinSymbols(order.symbols as string | string[] | null).join("_")
                }
              />
              <Stat
                label="Order IDs"
                value={
                  <span className="whitespace-pre-wrap">{prettyOrderId}</span>
                }
                copyTarget={orderIdCopy}
              />
              <Stat
                label="Message ID"
                value={order.messageId ?? "NA"}
                copyTarget={order.messageId ?? undefined}
              />
              <Stat label="Pos Summary" value={order.posSummary ?? "NA"} />
              <Stat label="PnL" value={order.netPnl ?? "NA"} />
            </section>

            {/* Meta */}
            {Object.keys(meta).filter((k) => k !== "user").length > 0 && (
              <section className="mb-6">
                <h3 className="mb-2 text-lg font-semibold">Meta</h3>
                <div className="rounded-md border">
                  <ScrollArea className="w-full overflow-auto p-2">
                    <Table className="min-w-full text-sm">
                      <TableHeader>
                        <TableRow className="bg-muted/40">
                          <TableHead className="min-w-[120px]">Key</TableHead>
                          <TableHead>Value</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(meta)
                          .filter(([k]) => k !== "user")
                          .map(([k, v]) => (
                            <TableRow key={k} className="align-top">
                              <TableCell className="font-semibold break-words whitespace-pre-wrap">
                                {k}
                              </TableCell>
                              <TableCell className="max-w-[500px] p-2">
                                <RenderValue value={v as JsonValue} />
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </div>
              </section>
            )}
          </ScrollArea>

          {/* footer */}
          <DialogFooter className="mt-4 flex items-center justify-between gap-2">
            {/* Left side: Route to message */}
            <div className="mr-auto">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={openChat}
                      disabled={opening || !order.messageId}
                      aria-label="Open in chat"
                    >
                      {opening ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <ExternalLink className="mr-2 h-4 w-4" />
                      )}
                      Open in chat
                    </Button>
                  </span>
                </TooltipTrigger>
                {!order.messageId ? (
                  <TooltipContent>Order has no messageId</TooltipContent>
                ) : (
                  <TooltipContent>Open the source conversation</TooltipContent>
                )}
              </Tooltip>
            </div>

            {/* Right side: Close */}
            <DialogClose asChild>
              <Button variant="default" size="sm">
                Close
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </TooltipProvider>
    </Dialog>
  );
}
