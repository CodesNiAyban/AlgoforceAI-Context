// app/(playground)/watchdog-errors/components/ErrorLogView.tsx
"use client";

import * as React from "react";
import type { WatchdogError } from "@prisma/client";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  getFacetedRowModel,
  useReactTable,
  type SortingState,
  type PaginationState,
  type RowSelectionState,
  type ColumnFiltersState,
  type Updater,
} from "@tanstack/react-table";
import debounce from "lodash.debounce";

import { TablePagination } from "@/components/TablePagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronDown, Inbox, Download } from "lucide-react";

import {
  ALL_CATEGORIES,
  ALL_SEVERITIES,
  type Category,
  type Severity,
} from "@/app/utils/error-color-utils";
import { getWatchdogErrorColumns } from "./table/ErrorLogColumns";
import { WatchdogErrorDetailDialog } from "./table/ErrorLogDetailDialog";

/* ------------------------------------------------------------------ */
/* Props                                                              */
/* ------------------------------------------------------------------ */
export interface WatchdogErrorViewProps {
  rows: WatchdogError[];
  filteredRows: number;
  loading: boolean;
  serverState: {
    page: PaginationState;
    sorting: SortingState;
    search: string;
    severities: Severity[];
    categories: Category[];
    status: "Active" | "Resolved" | "All";
  };
  onServerStateChange: (
    s: Partial<WatchdogErrorViewProps["serverState"]>,
  ) => void;
}

/* ------------------------------------------------------------------ */
/* CSV utils                                                          */
/* ------------------------------------------------------------------ */
function toCsvValue(val: unknown): string {
  if (val == null) return "";
  const s =
    val instanceof Date
      ? val.toISOString()
      : typeof val === "string"
        ? val
        : String(val);
  const needQuote = /[",\n]/.test(s);
  return needQuote ? `"${s.replace(/"/g, '""')}"` : s;
}

async function exportCurrentPage(
  rows: WatchdogError[],
  fileName: string,
): Promise<void> {
  const headers = [
    "status",
    "severity",
    "category",
    "type",
    "account",
    "occurrences",
    "startedAt",
    "lastSeenAt",
    "resolvedAt",
    "id",
  ];
  const body = rows.map((r) =>
    [
      r.status,
      r.severity,
      r.category,
      r.type,
      r.account || "global",
      r.occurrences,
      r.startedAt ? new Date(r.startedAt).toISOString() : "",
      r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : "",
      r.resolvedAt ? new Date(r.resolvedAt).toISOString() : "",
      r.id,
    ]
      .map(toCsvValue)
      .join(","),
  );
  const csv = [headers.join(","), ...body].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function exportAllMatching(
  buildKey: (
    pageIndex: number,
    pageSize: number,
    sorting: SortingState,
    search: string,
    status: string,
    severities: Severity[],
    categories: Category[],
  ) => string,
  current: {
    sorting: SortingState;
    search: string;
    status: string;
    severities: Severity[];
    categories: Category[];
  },
  pageSize = 500,
): Promise<void> {
  const headers = [
    "status",
    "severity",
    "category",
    "type",
    "account",
    "occurrences",
    "startedAt",
    "lastSeenAt",
    "resolvedAt",
    "id",
  ];
  const lines: string[] = [headers.join(",")];

  let pageIndex = 0;
  while (true) {
    const url = buildKey(
      pageIndex,
      pageSize,
      current.sorting,
      current.search,
      current.status,
      current.severities,
      current.categories,
    );
    const r = await fetch(url, { credentials: "include" });
    if (!r.ok) break;
    const j = (await r.json()) as {
      rows: Array<{
        status: string;
        severity: string;
        category: string;
        type: string;
        account: string | null;
        occurrences: number;
        startedAt: string;
        lastSeenAt: string;
        resolvedAt: string | null;
        id: string;
      }>;
    };
    const batch = j.rows.map((x) =>
      [
        x.status,
        x.severity,
        x.category,
        x.type,
        x.account || "global",
        x.occurrences,
        x.startedAt,
        x.lastSeenAt,
        x.resolvedAt ?? "",
        x.id,
      ]
        .map(toCsvValue)
        .join(","),
    );
    lines.push(...batch);
    if (j.rows.length < pageSize) break;
    pageIndex += 1;
    if (pageIndex > 10_000) break;
  }

  const csv = lines.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "watchdog-errors_all.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ------------------------------------------------------------------ */
/* Component                                                          */
/* ------------------------------------------------------------------ */
export default function WatchdogErrorView({
  rows,
  filteredRows,
  loading,
  serverState,
  onServerStateChange,
}: WatchdogErrorViewProps) {
  // local table state (seeded from serverState)
  const [searchInput, setSearchInput] = React.useState(serverState.search);
  const [globalFilter, setGlobalFilter] = React.useState(serverState.search);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );
  const [sorting, setSorting] = React.useState<SortingState>(
    serverState.sorting,
  );
  const [pagination, setPagination] = React.useState<PaginationState>(
    serverState.page,
  );
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});

  const [openDetail, setOpenDetail] = React.useState(false);
  const [detailRow, setDetailRow] = React.useState<WatchdogError | null>(null);

  // keep local pagination in sync if parent changes (prevents drift)
  React.useEffect(() => {
    setPagination(serverState.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverState.page.pageIndex, serverState.page.pageSize]);

  const columns = React.useMemo(() => getWatchdogErrorColumns(), []);

  const table = useReactTable({
    data: rows,
    columns,
    state: {
      globalFilter,
      columnFilters,
      sorting,
      pagination,
      rowSelection,
    },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange: (up: Updater<SortingState>) => {
      const next =
        typeof up === "function" ? up(sorting) : (up as SortingState);
      setSorting(next);
    },
    onPaginationChange: (up: Updater<PaginationState>) => {
      const next =
        typeof up === "function" ? up(pagination) : (up as PaginationState);
      setPagination(next);
    },
    onRowSelectionChange: setRowSelection,
    manualPagination: true,
    pageCount: Math.max(
      1,
      Math.ceil(filteredRows / Math.max(1, pagination.pageSize)),
    ),
    autoResetAll: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
  });

  /* ----------- Push local state up to SWR query (memoized diff) ----------- */
  const last = React.useRef<string>("");
  React.useEffect(() => {
    const next = {
      page: pagination,
      sorting,
      search: globalFilter,
      severities: serverState.severities ?? [],
      categories: serverState.categories ?? [],
      status: serverState.status,
    };
    const payload = JSON.stringify(next);
    if (payload !== last.current) {
      last.current = payload;
      onServerStateChange(next);
    }
  }, [
    pagination,
    sorting,
    globalFilter,
    serverState.severities,
    serverState.categories,
    serverState.status,
    onServerStateChange,
  ]);

  /* ---- Clamp pageIndex ONLY when not loading and we have a real count ---- */
  React.useEffect(() => {
    if (loading) return;          // avoid snap-to-0 during revalidation
    if (filteredRows <= 0) return; // nothing to clamp against
    const maxPageIndex = Math.max(
      0,
      Math.ceil(filteredRows / Math.max(1, pagination.pageSize)) - 1,
    );
    if (pagination.pageIndex > maxPageIndex) {
      setPagination((p) => ({ ...p, pageIndex: maxPageIndex }));
    }
  }, [loading, filteredRows, pagination.pageIndex, pagination.pageSize]);

  /* ------------------------ Debounced search ------------------------ */
  const onSearchChange = React.useMemo(
    () =>
      debounce((v: string) => {
        setGlobalFilter(v);
        setPagination((p) => ({ ...p, pageIndex: 0 }));
      }, 500),
    [],
  );
  React.useEffect(
    () => onSearchChange(searchInput),
    [searchInput, onSearchChange],
  );

  const showSkeleton = loading;
  const expectedOnPage = showSkeleton
    ? pagination.pageSize
    : Math.min(
        pagination.pageSize,
        Math.max(0, filteredRows - pagination.pageIndex * pagination.pageSize),
      );
  const visibleRowCount = table.getRowModel().rows.length;
  const showPagination = !showSkeleton && filteredRows > pagination.pageSize;

  const SkeletonRows = (n: number) =>
    Array.from({ length: n }).map((_, i) => (
      <TableRow key={`sk-${i}`} className="animate-pulse">
        <TableCell colSpan={columns.length}>
          <Skeleton className="h-12 w-full rounded" />
        </TableCell>
      </TableRow>
    ));

  /* ------------- Multi-select dropdown component (reused) ----------- */
  const DropdownMulti: React.FC<{
    label: string;
    values: string[];
    all: string[];
    onToggle: (val: string, checked: boolean) => void;
    onClear: () => void;
    className?: string;
  }> = ({ label, values = [], all, onToggle, onClear, className }) => {
    const count = values.length;
    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className={`flex cursor-pointer items-center gap-1 ${className ?? ""}`}
          >
            {label} {count ? <Badge variant="secondary">{count}</Badge> : null}
            <ChevronDown className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent side="bottom" align="start" className="w-56 p-2">
          <div className="mb-1 flex items-center justify-between px-1">
            <span className="text-xs font-medium text-zinc-500">
              {label} ({count})
            </span>
            <Button variant="ghost" onClick={onClear} className="text-xs">
              Clear
            </Button>
          </div>
          <div className="max-h-64 overflow-auto pr-1">
            {all.map((opt) => {
              const checked = values.includes(opt as never);
              return (
                <label
                  key={opt}
                  onClick={(e) => e.stopPropagation()}
                  className="hover:bg-accent flex cursor-pointer items-center space-x-2 rounded px-2 py-1"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(v) => onToggle(opt, Boolean(v))}
                    className="cursor-pointer border-none focus:ring-0"
                  />
                  <span className="text-sm capitalize">{opt}</span>
                </label>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    );
  };

  /* ---------------- Query-string builder used by CSV ---------------- */
  const buildCsvKey = React.useCallback(
    (
      pageIndex: number,
      pageSize: number,
      srt: SortingState,
      q: string,
      status: string,
      severities: Severity[],
      categories: Category[],
    ) => {
      const p = new URLSearchParams();
      p.set("take", `${pageSize}`);
      p.set("skip", `${pageIndex * pageSize}`);
      if (srt[0]) {
        const id = srt[0].id;
        const allowed = new Set(["startedAt", "lastSeenAt", "resolvedAt"]);
        p.set(
          "sort",
          typeof id === "string" && allowed.has(id) ? id : "lastSeenAt",
        );
        p.set("dir", srt[0].desc ? "desc" : "asc");
      }
      if (q) p.set("q", q);
      if (status !== "All") p.set("status", status);
      if (severities.length) p.set("severities", severities.join(","));
      if (categories.length) p.set("categories", categories.join(","));
      return `/api/watchdog/watchdog-errors?${p.toString()}`;
    },
    [],
  );

  const onRowClick = (row: WatchdogError): void => {
    setDetailRow(row);
    setOpenDetail(true);
  };

  return (
    <div className="space-y-4 pt-25">
      {/* top bar */}
      <div className="flex items-center justify-between">
        {/* left controls */}
        <div className="flex flex-wrap items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  exportCurrentPage(rows, "watchdog-errors_page.csv")
                }
                disabled={!rows.length}
              >
                <Download className="mr-2 h-4 w-4" />
                Export page
              </Button>
            </TooltipTrigger>
            <TooltipContent>Download current page as CSV</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="default"
                size="sm"
                onClick={() =>
                  exportAllMatching(buildCsvKey, {
                    sorting,
                    search: globalFilter,
                    status: serverState.status,
                    severities: serverState.severities ?? [],
                    categories: serverState.categories ?? [],
                  })
                }
                disabled={filteredRows === 0}
              >
                <Download className="mr-2 h-4 w-4" />
                Export all (filters)
              </Button>
            </TooltipTrigger>
            <TooltipContent>Download all rows matching filters</TooltipContent>
          </Tooltip>

          {/* Filter Columns */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="flex cursor-pointer items-center gap-1"
              >
                Filter Columns <ChevronDown className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="bottom" align="start" className="w-48 p-2">
              {table
                .getAllLeafColumns()
                .filter((c) => c.getCanHide())
                .map((col) => (
                  <label
                    key={col.id}
                    onClick={(e) => e.stopPropagation()}
                    className="hover:bg-accent flex cursor-pointer items-center space-x-2 rounded px-2 py-1"
                  >
                    <Checkbox
                      checked={col.getIsVisible()}
                      onCheckedChange={() => col.toggleVisibility()}
                      className="cursor-pointer border-none focus:ring-0"
                    />
                    <span className="text-sm capitalize">
                      {col.id
                        .replace(/([A-Z])/g, " $1")
                        .replace(/^./, (w) => w.toUpperCase())}
                    </span>
                  </label>
                ))}
            </PopoverContent>
          </Popover>

          {/* Category */}
          <DropdownMulti
            label="Category"
            values={serverState.categories ?? []}
            all={ALL_CATEGORIES}
            onToggle={(opt, checked) => {
              const cur = new Set(serverState.categories ?? []);
              if (checked) cur.add(opt as Category);
              else cur.delete(opt as Category);
              onServerStateChange({
                categories: Array.from(cur) as Category[],
              });
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
            onClear={() => {
              onServerStateChange({ categories: [] });
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
          />

          {/* Severity */}
          <DropdownMulti
            label="Severity"
            values={serverState.severities ?? []}
            all={ALL_SEVERITIES}
            onToggle={(opt, checked) => {
              const cur = new Set(serverState.severities ?? []);
              if (checked) cur.add(opt as Severity);
              else cur.delete(opt as Severity);
              onServerStateChange({
                severities: Array.from(cur) as Severity[],
              });
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
            onClear={() => {
              onServerStateChange({ severities: [] });
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
          />
        </div>

        {/* right controls */}
        <div className="flex items-center gap-2">
          {/* Status */}
          <Select
            value={serverState.status}
            onValueChange={(v) => {
              onServerStateChange({
                status: v as "Active" | "Resolved" | "All",
              });
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
          >
            <SelectTrigger className="w-[120px]">
              {serverState.status}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Active">Active</SelectItem>
              <SelectItem value="Resolved">Resolved</SelectItem>
              <SelectItem value="All">All</SelectItem>
            </SelectContent>
          </Select>

          {/* Search */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search errors…"
                className="w-60"
              />
            </TooltipTrigger>
            <TooltipContent side="top">Filter rows</TooltipContent>
          </Tooltip>

          {/* Page size */}
          <Tooltip>
            <Select
              value={`${pagination.pageSize}`}
              onValueChange={(v) =>
                setPagination(() => ({ pageIndex: 0, pageSize: Number(v) }))
              }
            >
              <TooltipTrigger asChild>
                <SelectTrigger className="w-[80px]">
                  {pagination.pageSize}
                </SelectTrigger>
              </TooltipTrigger>
              <SelectContent>
                {[10, 20, 50].map((s) => (
                  <SelectItem key={s} value={`${s}`}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <TooltipContent side="top">Rows per page</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* table */}
      <div className="overflow-auto rounded-md border">
        {showSkeleton ? (
          <Table>
            <TableBody>{SkeletonRows(expectedOnPage)}</TableBody>
          </Table>
        ) : visibleRowCount === 0 ? (
          <div className="text-muted-foreground flex min-h-[200px] flex-col items-center justify-center gap-3 py-12">
            <Inbox className="h-12 w-12" />
            <p className="text-lg font-medium">No watchdog errors found</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((g) => (
                <TableRow key={g.id}>
                  {g.headers.map((h) => (
                    <TableHead key={h.id} className="capitalize select-none">
                      {flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((r) => (
                <TableRow
                  key={r.id}
                  className="hover:bg-muted/50 cursor-pointer"
                  onClick={() => onRowClick(r.original)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ")
                      onRowClick(r.original);
                  }}
                >
                  {r.getVisibleCells().map((c) => (
                    <TableCell key={c.id}>
                      {flexRender(c.column.columnDef.cell, c.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* footer */}
      <div className="text-muted-foreground sticky bottom-0 items-center justify-between pt-2 text-sm">
        <span>{filteredRows} Total watchdog errors</span>
        {showPagination && (
          <TablePagination
            table={table}
            totalRows={filteredRows}
            loading={loading}
          />
        )}
      </div>

      {/* detail dialog */}
      <WatchdogErrorDetailDialog
        open={openDetail}
        onOpenChange={setOpenDetail}
        row={detailRow}
      />
    </div>
  );
}
