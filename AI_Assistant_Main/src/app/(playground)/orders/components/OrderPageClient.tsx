// app/orders/components/OrderPageClient.tsx
"use client";

import { useState } from "react";
import useSWR from "swr";
import type { PaginationState, SortingState } from "@tanstack/react-table";

import OrderView from "./OrderView";
import OrderDetailDialog from "./table/OrderDetailDialog";
import type { TradingOrder, Platform } from "@prisma/client";

/* ---------- Helpers ---------- */
interface OrderJSON extends Omit<TradingOrder, "createdAt" | "updatedAt"> {
  createdAt: string;
  updatedAt: string;
}

const revive = (o: OrderJSON): TradingOrder =>
  ({
    ...o,
    createdAt: new Date(o.createdAt),
    // If you actually use updatedAt on the client, uncomment next line:
    // updatedAt: new Date(o.updatedAt),
  }) as TradingOrder;

export interface Query {
  page: PaginationState;
  sorting: SortingState;
  search: string;
  platforms: Platform[];
}

const DEFAULT_Q: Query = {
  page: { pageIndex: 0, pageSize: 10 },
  sorting: [],
  search: "",
  platforms: [],
};

const buildKey = (q: Query, targetUserId?: string) => {
  const p = new URLSearchParams();
  p.set("take", `${q.page.pageSize}`);
  p.set("skip", `${q.page.pageIndex * q.page.pageSize}`);
  if (q.sorting[0]) {
    p.set("sort", q.sorting[0].id);
    p.set("dir", q.sorting[0].desc ? "desc" : "asc");
  }
  if (q.search) p.set("q", q.search);
  if (q.platforms.length) p.set("platforms", q.platforms.join(","));
  if (targetUserId) p.set("userId", targetUserId); // ← carry impersonation
  return `/api/orders?${p.toString()}`;
};

const fetcher = async (url: string) => {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(await r.text());
  const { rows, total } = (await r.json()) as {
    rows: OrderJSON[];
    total: number;
  };
  return { rows: rows.map(revive), total };
};

/* ---------- Component ---------- */
export default function OrderPageClient({
  targetUserId,
}: {
  targetUserId?: string;
}) {
  const [query, setQuery] = useState<Query>(DEFAULT_Q);

  const { data, isValidating } = useSWR(
    buildKey(query, targetUserId),
    fetcher,
    { revalidateOnFocus: false },
  );

  const orders = data?.rows ?? [];
  const total = data?.total ?? 0;

  /* Detail dialog state */
  const [detailOpen, setDetailOpen] = useState(false);
  const [current, setCurrent] = useState<TradingOrder | null>(null);

  return (
    <>
      <OrderView
        orders={orders}
        filteredRows={total}
        loading={isValidating}
        serverState={query}
        onServerStateChange={(partial) =>
          setQuery((q) => ({ ...q, ...partial }))
        }
        onView={(o: TradingOrder) => {
          setCurrent(o);
          setDetailOpen(true);
        }}
      />

      {current && (
        <OrderDetailDialog
          open={detailOpen}
          setOpen={setDetailOpen}
          order={current}
        />
      )}
    </>
  );
}
