"use client";

import * as React from "react";
import { TradingOrder, Platform } from "@prisma/client";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  type ColumnFiltersState,
  type PaginationState,
  type SortingState,
  flexRender,
} from "@tanstack/react-table";
import debounce from "lodash.debounce";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronDown, Inbox } from "lucide-react";
import { TablePagination } from "@/components/TablePagination";
import { getOrderColumns } from "./table/OrderColumns";

/* -------------------------------------------------------------
   Server-state contract for Orders (NOT WatchdogError view)
------------------------------------------------------------- */
export type OrderServerState = {
  page: PaginationState;
  sorting: SortingState;
  search: string;
  platforms: Platform[];
};

export interface OrderViewProps {
  orders: TradingOrder[];
  filteredRows: number;
  loading: boolean;
  serverState: OrderServerState;
  onServerStateChange: (partial: Partial<OrderServerState>) => void;
  onView: (order: TradingOrder) => void;
}

/* ------------------------------------------------------------- */

const ALL_PLATFORMS: Platform[] = Object.values(Platform);

/* Simple multi-select popover used for Platform filtering */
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
            const checked = values.includes(opt);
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
                <span className="text-sm">{opt.replace("_", " ")}</span>
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default function OrderView({
  orders,
  filteredRows,
  loading,
  serverState,
  onServerStateChange,
  onView,
}: OrderViewProps) {
  /* ---------- local UI state ---------- */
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

  /* ---------- columns ---------- */
  const columns = React.useMemo(() => getOrderColumns(), []);

  /* ---------- table ---------- */
  const table = useReactTable({
    data: orders,
    columns,
    state: {
      globalFilter,
      columnFilters,
      sorting,
      pagination,
    },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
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
  });

  /* ---------- initialize/sync platform filter from serverState ---------- */
  React.useEffect(() => {
    table.getColumn("platform")?.setFilterValue(serverState.platforms ?? []);
  }, [serverState.platforms, table]);

  /* ---------- push state up (dedup payload) ---------- */
  const last = React.useRef<string>("");
  React.useEffect(() => {
    const platforms = (
      (table.getColumn("platform")?.getFilterValue() as Platform[]) ?? []
    )
      .slice()
      .sort();

    const payload = JSON.stringify({
      page: pagination,
      sorting,
      search: globalFilter,
      platforms,
    });

    if (payload !== last.current) {
      last.current = payload;
      onServerStateChange(JSON.parse(payload) as Partial<OrderServerState>);
    }
  }, [pagination, sorting, globalFilter, table, onServerStateChange]);

  /* ---------- clamp page index when total shrinks ---------- */
  React.useEffect(() => {
    const maxPageIndex = Math.max(
      0,
      Math.ceil(filteredRows / Math.max(1, pagination.pageSize)) - 1,
    );
    if (pagination.pageIndex > maxPageIndex) {
      setPagination((p) => ({ ...p, pageIndex: maxPageIndex }));
    }
  }, [filteredRows, pagination.pageIndex, pagination.pageSize]);

  /* ---------- debounced search ---------- */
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

  /* ---------- skeleton + counts ---------- */
  const showSkeleton = loading;
  const expectedOnPage = showSkeleton
    ? pagination.pageSize
    : Math.min(
        pagination.pageSize,
        Math.max(0, filteredRows - pagination.pageIndex * pagination.pageSize),
      );

  const visibleRowCount = table.getRowModel().rows?.length ?? 0; // guard against SSR mismatches
  const showPagination = !showSkeleton && filteredRows > pagination.pageSize;

  const SkeletonRows = (n: number) =>
    Array.from({ length: n }).map((_, i) => (
      <TableRow key={`sk-${i}`} className="animate-pulse">
        <TableCell colSpan={columns.length}>
          <Skeleton className="h-12 w-full rounded" />
        </TableCell>
      </TableRow>
    ));

  /* ---------- current platform filter values ---------- */
  const platformVals: Platform[] =
    (table.getColumn("platform")?.getFilterValue() as Platform[]) ?? [];

  /* ---------- render ---------- */
  return (
    <div className="space-y-4">
      {/* top bar */}
      <div className="flex items-center justify-between">
        {/* left controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Filter Columns */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="flex items-center gap-1"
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

          {/* Platform filter (drives column filter; echoed to serverState) */}
          <DropdownMulti
            label="Platform"
            values={platformVals}
            all={ALL_PLATFORMS}
            onToggle={(opt, checked) => {
              const cur = new Set(platformVals);
              if (checked) cur.add(opt as Platform);
              else cur.delete(opt as Platform);
              table.getColumn("platform")?.setFilterValue(Array.from(cur));
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
            onClear={() => {
              table.getColumn("platform")?.setFilterValue([]);
              setPagination((p) => ({ ...p, pageIndex: 0 }));
            }}
          />
        </div>

        {/* right controls */}
        <div className="flex items-center gap-2">
          {/* Search */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search orders…"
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
                setPagination((p) => ({ ...p, pageSize: Number(v) }))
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
            <p className="text-lg font-medium">No orders found</p>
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
                  onClick={() => onView(r.original as TradingOrder)}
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
        <span>{filteredRows} Total orders</span>
        {showPagination && (
          <TablePagination
            table={table}
            totalRows={filteredRows}
            loading={loading}
          />
        )}
      </div>
    </div>
  );
}
