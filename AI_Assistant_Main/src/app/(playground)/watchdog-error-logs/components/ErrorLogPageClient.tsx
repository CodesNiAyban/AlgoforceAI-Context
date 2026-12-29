// app/(playground)/watchdog-errors/components/ErrorLogPageClient.tsx
"use client";

import useSWR from "swr";
import * as React from "react";
import type { SortingState, PaginationState } from "@tanstack/react-table";
import type { WatchdogError } from "@prisma/client";
import WatchdogErrorView from "./ErrorLogView";
import type { Category, Severity } from "@/app/utils/error-color-utils";

export interface Query {
  page: PaginationState;
  sorting: SortingState;
  search: string;
  status: "Active" | "Resolved" | "All";
  severities: Severity[]; // ← added
  categories: Category[]; // ← added
}

type APIResponse = {
  rows: WatchdogErrorJSON[];
  total: number;
};

type WatchdogErrorJSON = Omit<
  WatchdogError,
  "startedAt" | "lastSeenAt" | "resolvedAt" | "createdAt" | "updatedAt"
> & {
  startedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

const revive = (o: WatchdogErrorJSON): WatchdogError =>
  ({
    ...o,
    startedAt: new Date(o.startedAt),
    lastSeenAt: new Date(o.lastSeenAt),
    resolvedAt: o.resolvedAt ? new Date(o.resolvedAt) : null,
    createdAt: new Date(o.createdAt),
    updatedAt: new Date(o.updatedAt),
  }) as WatchdogError;

const DEFAULT_Q: Query = {
  page: { pageIndex: 0, pageSize: 10 },
  sorting: [{ id: "lastSeenAt", desc: true }],
  search: "",
  status: "All",
  severities: [],
  categories: [],
};

function buildKey(q: Query): string {
  const p = new URLSearchParams();
  p.set("take", `${q.page.pageSize}`);
  p.set("skip", `${q.page.pageIndex * q.page.pageSize}`);
  if (q.sorting[0]) {
    const id = q.sorting[0].id;
    const allowed = new Set(["startedAt", "lastSeenAt", "resolvedAt"]);
    p.set("sort", typeof id === "string" && allowed.has(id) ? id : "lastSeenAt");
    p.set("dir", q.sorting[0].desc ? "desc" : "asc");
  }
  if (q.search) p.set("q", q.search);
  if (q.status !== "All") p.set("status", q.status);
  if (q.severities.length) p.set("severities", q.severities.join(","));
  if (q.categories.length) p.set("categories", q.categories.join(","));
  return `/api/watchdog/watchdog-errors?${p.toString()}`;
}

const fetcher = async (
  url: string,
): Promise<{ rows: WatchdogError[]; total: number }> => {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw new Error(`GET ${url} → ${r.status} ${r.statusText} ${text}`);
  }
  const { rows, total } = (await r.json()) as APIResponse;
  return { rows: rows.map(revive), total };
};

export default function WatchdogErrorsPageClient() {
  const [query, setQuery] = React.useState<Query>(DEFAULT_Q);

  const { data, isValidating } = useSWR(buildKey(query), fetcher, {
    revalidateOnFocus: false,
    // keep last good data during revalidation to avoid a temporary 0 `total`
    keepPreviousData: true,
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;

  return (
    <WatchdogErrorView
      rows={rows}
      filteredRows={total}
      loading={isValidating}
      serverState={query}
      onServerStateChange={(partial) => setQuery((q) => ({ ...q, ...partial }))}
    />
  );
}
