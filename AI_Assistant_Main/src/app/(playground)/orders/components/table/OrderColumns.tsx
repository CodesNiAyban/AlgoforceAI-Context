/* ------------------------------------------------------------------
   OrderColumns.tsx · TanStack column definitions
   Actions menu: icons + separator + toast on copy
------------------------------------------------------------------- */

"use client";

import * as React from "react";
import Image from "next/image";

import { getColorForPlatform } from "@/app/utils/order-color-utils";
import { getColorForStrategy } from "@/app/utils/account-color-utils";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

import {
  ArrowUpDown,
  EllipsisVertical,
  Copy,
  ExternalLink,
  Loader2,
} from "lucide-react";

import {
  OrderMode,
  OrderStatus,
  Platform,
  Strategy,
  TradingOrder,
} from "@prisma/client";

import { createColumnHelper } from "@tanstack/react-table";
import type { Column } from "@tanstack/react-table";
import { toast } from "sonner";
import { useUser } from "@clerk/nextjs";
import { buildChatUrl } from "@/app/utils/chat-url";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const helper = createColumnHelper<TradingOrder>();

const trimUSDT = (s: string) => s.replace(/USDT$/i, "");
const splitPairLegs = (pair?: string | null) =>
  (pair ?? "")
    .split(/[_\s]/)
    .filter(Boolean)
    .map((x) => trimUSDT(x.toUpperCase()));

function getColorForOrderStatus(status: OrderStatus) {
  switch (status) {
    case "Success":
      return "green";
    case "Failed":
      return "red";
    default:
      return "gray";
  }
}

function getColorForOrderMode(mode: OrderMode) {
  switch (mode) {
    case OrderMode.OPEN:
      return "teal";
    case OrderMode.CLOSE:
      return "red";
    default:
      return "gray";
  }
}

function makeHeader(label: string, column?: Column<TradingOrder, unknown>) {
  if (!column) return <span>{label}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="flex cursor-pointer items-center gap-1"
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          {label}
          <ArrowUpDown size={16} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Sort by {label}</TooltipContent>
    </Tooltip>
  );
}

/* ------------------------------------------------------------------ */
/*  Row-level actions                                                  */
/* ------------------------------------------------------------------ */

type TradingOrderRow = TradingOrder & { conversationId?: string | null };

function RowActions({ order }: { order: TradingOrderRow }) {
  const [loading, setLoading] = React.useState(false);
  const { user } = useUser(); // <-- current user
  const currentUserId = user?.id;

  const copy = (label: string, value?: string | null) => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    toast(`${label} has been copied.`);
  };

  const openChat = async () => {
    if (!order.messageId || loading) return;
    setLoading(true);
    try {
      // inside openChat() in RowActions / MessageIdStat
      const origin = window.location.origin;
      const current = new URLSearchParams(window.location.search);

      // Defaults / carry over
      const model = current.get("model") ?? "gpt-4.1";

      // Ask backend who owns the conversation
      const res = await fetch(`/api/messages/${order.messageId}/conversation`);
      if (!res.ok) throw new Error();
      const { conversationId, ownerId } = (await res.json()) as {
        conversationId?: string;
        ownerId?: string | null;
      };
      if (!conversationId) throw new Error();

      // Only set userId if we are not the owner (impersonation case)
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
        preserve: current, // keep any other flags you already had
      });

      window.open(href, "_blank", "noreferrer");
    } catch {
      toast.error("Unable to open chat", {
        description: "Conversation not found or you don’t have access.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Actions">
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <EllipsisVertical className="h-5 w-5" />
                )}
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Show actions</TooltipContent>
        </Tooltip>

        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuItem onSelect={() => copy("ID", order.id)}>
            <Copy className="mr-2 h-4 w-4" /> Copy ID
          </DropdownMenuItem>

          <DropdownMenuItem
            onSelect={() => copy("Message ID", order.messageId)}
          >
            <Copy className="mr-2 h-4 w-4" /> Copy Message ID
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={() => copy("Order ID", order.orderId)}>
            <Copy className="mr-2 h-4 w-4" /> Copy Order ID
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={() => copy("Username", order.userName)}>
            <Copy className="mr-2 h-4 w-4" /> Copy Username
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={() => copy("E-mail", order.userEmail)}>
            <Copy className="mr-2 h-4 w-4" /> Copy E-mail
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem disabled={!order.messageId} onSelect={openChat}>
            <ExternalLink className="mr-2 h-4 w-4" /> Open in chat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Column factory                                                     */
/* ------------------------------------------------------------------ */

export function getOrderColumns() {
  return [
    /* ================= USER AVATAR & NAME ================= */
    helper.display({
      id: "user",
      header: () => <span>User</span>,
      cell: ({ row }) => {
        const { imageUrl, userName } = row.original;
        return (
          <div className="flex items-center gap-2">
            {imageUrl ? (
              <Image
                src={imageUrl}
                alt={userName ?? "avatar"}
                width={24}
                height={24}
                className="rounded-full"
              />
            ) : (
              <div className="bg-muted h-6 w-6 rounded-full" />
            )}
            <span className="max-w-[140px] truncate text-sm font-medium">
              {userName ?? "—"}
            </span>
          </div>
        );
      },
      enableSorting: false,
    }),

    /* ================= E-MAIL ================= */
    helper.accessor("userEmail", {
      header: (info) => makeHeader("E-mail", info.column),
      cell: (info) => (
        <span className="text-muted-foreground text-xs">
          {info.getValue() ?? "—"}
        </span>
      ),
    }),

    /* ================= PLATFORM ================= */
    helper.accessor("platform", {
      header: (info) => makeHeader("Platform", info.column),
      cell: (info) => {
        const platform = info.getValue<Platform>();
        return (
          <Badge color={getColorForPlatform(platform)} className="uppercase">
            {platform.replace("_", " ")}
          </Badge>
        );
      },
      filterFn: (row, id, filterValue) => {
        const arr = (filterValue as Platform[]) || [];
        return !arr.length || arr.includes(row.getValue(id));
      },
    }),

    /* ================= ACCOUNT NAME ============== */
    helper.accessor("accountName", {
      header: (info) => makeHeader("Account", info.column),
      cell: (info) => info.getValue(),
    }),

    /* ================= STRATEGY =================== */
    helper.accessor("strategy", {
      header: (info) => makeHeader("Strategy", info.column),
      cell: (info) => {
        const strat = info.getValue<Strategy>();
        return (
          <Badge color={getColorForStrategy(strat)} className="capitalize">
            {strat}
          </Badge>
        );
      },
      filterFn: (row, id, filterValue) => {
        const arr = (filterValue as Strategy[]) || [];
        return !arr.length || arr.includes(row.getValue(id));
      },
    }),

    /* ================= PAIR (USDT filtered) ====== */
    helper.accessor("pairName", {
      header: (info) => makeHeader("PairName", info.column),
      cell: (info) => {
        const legs = splitPairLegs(info.getValue() as string);
        const label =
          legs.length > 0 ? `${legs[0]}${legs[1] ? `${legs[1]}` : ""}` : "—";
        return (
          <div className="flex flex-col items-center justify-center text-center">
            <span className="tracking-wide">{label}</span>
          </div>
        );
      },
    }),

    /* ================= SYMBOLS (stacked, nicer UI) =================== */
    helper.accessor("symbols", {
      header: () => <span>Symbols</span>,
      cell: (info) => {
        const symbols = (info.getValue<string[]>() ?? []).map((s) =>
          trimUSDT(s.toUpperCase()),
        );
        return (
          <div className="flex items-center gap-1 text-center">
            {symbols.length === 0 ? (
              <span className="text-muted-foreground text-xs">—</span>
            ) : (
              symbols.map((s) => (
                <Badge
                  key={s}
                  variant="secondary"
                  className="px-2 py-0.5 text-[11px] font-medium tracking-wide"
                >
                  {s}
                </Badge>
              ))
            )}
          </div>
        );
      },
      enableSorting: false,
    }),

    /* ================= MODE ====================== */
    helper.accessor("mode", {
      header: (info) => makeHeader("Mode", info.column),
      cell: (info) => {
        const mode = info.getValue<OrderMode>();
        return (
          <Badge color={getColorForOrderMode(mode)} className="capitalize">
            {mode}
          </Badge>
        );
      },
    }),

    /* ================= STATUS ==================== */
    helper.accessor("status", {
      header: (info) => makeHeader("Status", info.column),
      cell: (info) => {
        const status = info.getValue<OrderStatus>();
        return (
          <Badge color={getColorForOrderStatus(status)} className="capitalize">
            {status}
          </Badge>
        );
      },
    }),

    /* ================= POS SUMMARY (string) ====== */
    helper.accessor("posSummary", {
      header: (info) => makeHeader("Pos Summary", info.column),
      cell: (info) => (
        <span className="text-xs">{info.getValue() ?? "NA"}</span>
      ),
    }),

    /* ================= NET PNL (string) ========= */
    helper.accessor("netPnl", {
      header: (info) => makeHeader("NET PnL", info.column),
      cell: (info) => (
        <span className="text-xs">{info.getValue() ?? "NA"}</span>
      ),
    }),

    /* ================= EXECUTED TIME ============ */
    helper.accessor("createdAt", {
      header: (info) => makeHeader("Executed Time", info.column),
      cell: (info) => (
        <span className="text-xs">
          {info.getValue<Date>().toLocaleString()}
        </span>
      ),
    }),

    /* ================= ACTIONS =================== */
    helper.display({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const o = row.original as TradingOrderRow;
        const required = [
          o.platform,
          o.accountName,
          o.strategy,
          o.pairName,
          o.symbols,
          o.mode,
          o.status,
          o.posSummary,
          o.netPnl,
          o.createdAt,
        ];
        const isRowEmpty = required.some((v) => v === undefined || v === null);
        return isRowEmpty ? null : <RowActions order={o} />;
      },
      enableHiding: true,
      enableSorting: false,
    }),
  ];
}
