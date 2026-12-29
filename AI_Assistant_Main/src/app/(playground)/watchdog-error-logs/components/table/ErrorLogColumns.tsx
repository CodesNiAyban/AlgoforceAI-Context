// app/(playground)/watchdog-errors/components/table/ErrorLogColumns.tsx
"use client";

import * as React from "react";
import { createColumnHelper } from "@tanstack/react-table";
import type { Column } from "@tanstack/react-table";
import type { WatchdogError } from "@prisma/client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowUpDown } from "lucide-react";
import {
  type Category,
  type Severity,
  getColorForCategory,
  getColorForSeverity,
} from "@/app/utils/error-color-utils";

const helper = createColumnHelper<WatchdogError>();

function makeHeader(label: string, column?: Column<WatchdogError, unknown>) {
  if (!column) return <span>{label}</span>;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="flex cursor-pointer items-center gap-1"
      onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
    >
      {label}
      <ArrowUpDown size={16} />
    </Button>
  );
}

const toLocal = (d: unknown): string => {
  try {
    const dd =
      typeof d === "string" || typeof d === "number"
        ? new Date(d)
        : (d as Date);
    return new Date(dd).toLocaleString();
  } catch {
    return String(d ?? "");
  }
};

function statusColor(s: WatchdogError["status"]): "green" | "red" | "gray" {
  return s === "Active" ? "red" : "green";
}

export function getWatchdogErrorColumns() {
  return [
    helper.accessor("status", {
      id: "status",
      header: (info) => makeHeader("Status", info.column),
      cell: (info) => {
        const s = info.getValue();
        return (
          <Badge color={statusColor(s)} className="uppercase">
            {s}
          </Badge>
        );
      },
    }),
    helper.accessor("severity", {
      id: "severity",
      header: (info) => makeHeader("Severity", info.column),
      cell: (info) => {
        const sev = info.getValue() as Severity;
        return (
          <Badge color={getColorForSeverity(sev)} className="uppercase">
            {sev}
          </Badge>
        );
      },
    }),
    helper.accessor("category", {
      id: "category",
      header: (info) => makeHeader("Category", info.column),
      cell: (info) => {
        const cat = (info.getValue() as Category) || "other";
        return (
          <Badge color={getColorForCategory(cat)} className="capitalize">
            {cat}
          </Badge>
        );
      },
    }),
    helper.accessor("type", {
      id: "type",
      header: (info) => makeHeader("Type", info.column),
      cell: (info) => (
        <span className="text-sm font-medium">{info.getValue() || "—"}</span>
      ),
    }),
    helper.accessor("account", {
      id: "account",
      header: (info) => makeHeader("Account", info.column),
      cell: (info) => (
        <span className="text-sm">{info.getValue() || <em>global</em>}</span>
      ),
    }),
    helper.accessor("occurrences", {
      id: "occurrences",
      header: (info) => makeHeader("Seen", info.column),
      cell: (info) => <span className="text-sm">{info.getValue() ?? 1}</span>,
    }),
    helper.accessor("startedAt", {
      id: "startedAt",
      header: (info) => makeHeader("Started", info.column),
      cell: (info) => (
        <span className="text-xs">{toLocal(info.getValue())}</span>
      ),
    }),
    helper.accessor("lastSeenAt", {
      id: "lastSeenAt",
      header: (info) => makeHeader("Last Seen", info.column),
      cell: (info) => (
        <span className="text-xs">{toLocal(info.getValue())}</span>
      ),
    }),
    helper.accessor("resolvedAt", {
      id: "resolvedAt",
      header: (info) => makeHeader("Resolved", info.column),
      cell: (info) => (
        <span className="text-xs">
          {info.getValue() ? toLocal(info.getValue()) : "—"}
        </span>
      ),
    }),
  ];
}
