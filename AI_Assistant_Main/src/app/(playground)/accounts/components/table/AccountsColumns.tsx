"use client";

import * as React from "react";
import type { Column, SortingFn } from "@tanstack/react-table";
import type { Account, Strategy } from "@prisma/client";
import { createColumnHelper } from "@tanstack/react-table";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ArrowUpDown,
  Edit2,
  EllipsisVertical,
  Eye,
  RefreshCcw,
  Trash2,
} from "lucide-react";

import { getColorForStrategy } from "@/app/utils/account-color-utils";

type BadgeColor = Required<BadgeProps>["color"];
const BOOL_COLOR: Record<"yes" | "no", BadgeColor> = {
  yes: "green",
  no: "red",
};

export type AccountRow = Account & {
  hasKey: boolean;
  hasSecret: boolean;
  effectiveBalance: number | null;
  pairs: { pairName: string; symbol1: string; symbol2: string }[];
};

const helper = createColumnHelper<AccountRow>();

function makeSortHeader<T>(
  column: Column<AccountRow, T>,
  label: string,
): React.ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="flex items-center gap-1 font-medium"
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          {label}
          <ArrowUpDown size={14} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{`Sort by ${label}`}</TooltipContent>
    </Tooltip>
  );
}

const credsScore = (r: AccountRow): number =>
  Number(r.hasKey) + Number(r.hasSecret);
const credsSort: SortingFn<AccountRow> = (a, b) =>
  credsScore(a.original) - credsScore(b.original);
const pairsSort: SortingFn<AccountRow> = (a, b) =>
  a.original.pairs.length - b.original.pairs.length;

export function getAccountColumns(
  onEdit: (a: AccountRow) => void,
  onRequestDelete: (id: string) => void,
  onView: (a: AccountRow) => void,
  onSync: (id: string) => void,
) {
  return [
    helper.display({
      id: "select",
      header: ({ table }) => {
        const all = table.getIsAllPageRowsSelected();
        const some = table.getIsSomePageRowsSelected();
        return (
          <Checkbox
            checked={all ? true : some ? "indeterminate" : false}
            onCheckedChange={(v) => table.toggleAllPageRowsSelected(v === true)}
            aria-label="Select all rows"
          />
        );
      },
      cell: ({ row }) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(v) => row.toggleSelected(v === true)}
            aria-label="Select row"
          />
        </div>
      ),
      enableSorting: false,
      size: 40,
    }),

    helper.accessor("id", {
      header: ({ column }) => makeSortHeader(column, "ID"),
      cell: (info) => (
        <span className="text-muted-foreground max-w-[140px] truncate font-mono text-[11px] leading-tight">
          {info.getValue()}
        </span>
      ),
    }),

    helper.accessor("dbName", {
      header: ({ column }) => makeSortHeader(column, "DB name"),
      cell: (info) => (
        <Badge variant="secondary" className="uppercase">
          {info.getValue() ?? "—"}
        </Badge>
      ),
    }),

    helper.accessor("binanceName", {
      header: ({ column }) => makeSortHeader(column, "Binance"),
      cell: (info) => (
        <Badge color="yellow" className="uppercase">
          {info.getValue() ?? "—"}
        </Badge>
      ),
    }),

    helper.accessor("redisName", {
      header: ({ column }) => makeSortHeader(column, "Redis"),
      cell: (info) => (
        <Badge color="teal" className="uppercase">
          {info.getValue() ?? "—"}
        </Badge>
      ),
    }),

    helper.accessor("strategy", {
      header: ({ column }) => makeSortHeader(column, "Strategy"),
      cell: (info) => (
        <Badge
          color={getColorForStrategy(info.getValue())}
          className="capitalize"
        >
          {info.getValue()}
        </Badge>
      ),
      filterFn: (row, id, val) =>
        !(val as Strategy[]).length ||
        (val as Strategy[]).includes(row.getValue(id)),
    }),

    helper.display({
      id: "creds",
      header: ({ column }) => makeSortHeader(column, "Creds"),
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Badge
            color={BOOL_COLOR[row.original.hasKey ? "yes" : "no"]}
            variant="secondary"
            className="px-2"
          >
            Key
          </Badge>
          <Badge
            color={BOOL_COLOR[row.original.hasSecret ? "yes" : "no"]}
            variant="secondary"
            className="px-2"
          >
            Secret
          </Badge>
        </div>
      ),
      sortingFn: credsSort,
    }),

    helper.accessor("balance", {
      header: ({ column }) => makeSortHeader(column, "Balance"),
      cell: ({ getValue }) => {
        const v = getValue<number | null>();
        return v != null ? (
          Intl.NumberFormat("en-US", {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 2,
          }).format(v)
        ) : (
          <Badge color="red" variant="secondary">
            No balance
          </Badge>
        );
      },
    }),

    helper.accessor("leverage", {
      header: ({ column }) => makeSortHeader(column, "Lev."),
      cell: (info) => (
        <Badge variant="outline" className="font-semibold">
          ×{info.getValue()}
        </Badge>
      ),
    }),

    helper.accessor((r) => r.pairs.length, {
      id: "pairs",
      header: ({ column }) => makeSortHeader(column, "Pairs"),
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onView(row.original)}
          className="bg-muted hover:bg-muted/70 h-6 w-9 rounded-md"
        >
          {row.original.pairs.length}
        </Button>
      ),
      sortingFn: pairsSort,
    }),

    helper.accessor("createdAt", {
      header: ({ column }) => makeSortHeader(column, "Created"),
      cell: (info) => (
        <span className="text-xs">
          {info.getValue<Date>().toLocaleString()}
        </span>
      ),
    }),
    helper.accessor("updatedAt", {
      header: ({ column }) => makeSortHeader(column, "Updated"),
      cell: (info) => (
        <span className="text-xs">
          {info.getValue<Date>().toLocaleString()}
        </span>
      ),
    }),

    helper.display({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const a = row.original;
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon">
                  <EllipsisVertical className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="start" className="w-36">
                <DropdownMenuItem onSelect={() => onView(a)}>
                  <Eye className="mr-2 h-4 w-4" /> View
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onEdit(a)}>
                  <Edit2 className="mr-2 h-4 w-4" /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onSync(a.id)}>
                  <RefreshCcw className="mr-2 h-4 w-4" /> Sync
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive"
                  onSelect={() => onRequestDelete(a.id)}
                >
                  <Trash2 className="mr-2 h-4 w-4" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
      enableSorting: false,
    }),
  ];
}
