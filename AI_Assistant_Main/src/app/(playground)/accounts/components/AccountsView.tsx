"use client";

import {
  ALL_STRATEGIES,
  getColorForStrategy,
} from "@/app/utils/account-color-utils";
import { TablePagination } from "@/components/TablePagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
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
import type { Strategy } from "@prisma/client";
import type {
  ColumnFiltersState,
  PaginationState,
  RowSelectionState,
  SortingState,
} from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table";
import debounce from "lodash.debounce";
import { ChevronDown, Inbox, Plus, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccountRow, getAccountColumns } from "./table/AccountsColumns";
import { Checkbox } from "@/components/ui/checkbox";

export interface AccountViewProps {
  accounts: AccountRow[];
  filteredRows: number;
  loading: boolean;
  serverState: {
    page: PaginationState;
    sorting: SortingState;
    search: string;
    strategies: Strategy[];
  };
  onServerStateChange: (s: Partial<AccountViewProps["serverState"]>) => void;
  onAdd: () => void;
  onEdit: (a: AccountRow) => void;
  onSync: (id: string) => void;
  onSyncAll: () => void;
  onView: (a: AccountRow) => void;
  onRemove: (ids: string[]) => void;

  /** Increment this from the parent after a successful delete to force-clear selection */
  resetSelectionNonce?: number;
}

export default function AccountView(props: AccountViewProps) {
  const {
    accounts,
    filteredRows,
    loading,
    serverState,
    onServerStateChange,
    onAdd,
    onEdit,
    onSync,
    onSyncAll,
    onView,
    onRemove,
    resetSelectionNonce = 0,
  } = props;

  /* ------------- local table state ------------- */
  const [searchInput, setSearchInput] = useState(serverState.search);
  const [globalFilter, setGlobalFilter] = useState(serverState.search);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [sorting, setSorting] = useState<SortingState>(serverState.sorting);
  const [pagination, setPagination] = useState<PaginationState>(
    serverState.page,
  );
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  /* ------------- columns ------------- */
  const columns = useMemo(
    () => getAccountColumns(onEdit, (id) => onRemove([id]), onView, onSync),
    [onEdit, onRemove, onView, onSync],
  );

  /* ------------- react-table ------------- */
  const table = useReactTable({
    data: accounts,
    columns,
    state: { globalFilter, columnFilters, sorting, pagination, rowSelection },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    manualPagination: true,
    pageCount: Math.max(1, Math.ceil(filteredRows / pagination.pageSize)),
    autoResetAll: false,
    getRowId: (row) => row.id, // ← stable ids so selection behaves across refreshes

    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
  });

  /* ------------- force-clear selection when requested or data changes ------------- */
  useEffect(() => {
    setRowSelection({});
  }, [resetSelectionNonce, accounts]);

  /* ------------- push state up ------------- */
  const last = useRef("");
  useEffect(() => {
    const strategies = (
      (table.getColumn("strategy")?.getFilterValue() as Strategy[]) ?? []
    ).sort();

    const payload = JSON.stringify({
      page: pagination,
      sorting,
      search: globalFilter,
      strategies,
    });
    if (payload !== last.current) {
      last.current = payload;
      onServerStateChange(JSON.parse(payload));
    }
  }, [
    pagination,
    sorting,
    globalFilter,
    columnFilters,
    table,
    onServerStateChange,
  ]);

  /* ------------- debounced search ------------- */
  const onSearchChange = useMemo(
    () =>
      debounce((v: string) => {
        setGlobalFilter(v);
        setPagination((p) => ({ ...p, pageIndex: 0 }));
      }, 500),
    [],
  );
  useEffect(() => onSearchChange(searchInput), [searchInput, onSearchChange]);

  /* ------------- skeleton row helpers ------------- */
  const showSkeleton = loading;
  const expectedOnPage = showSkeleton
    ? pagination.pageSize
    : Math.min(
        pagination.pageSize,
        Math.max(0, filteredRows - pagination.pageIndex * pagination.pageSize),
      );
  const SkeletonRows = (n: number) =>
    Array.from({ length: n }).map((_, i) => (
      <TableRow key={`sk-${i}`} className="animate-pulse">
        <TableCell colSpan={columns.length}>
          <Skeleton className="h-12 w-full rounded" />
        </TableCell>
      </TableRow>
    ));

  /* ------------- UI helpers ------------- */
  const selectedIds = table
    .getSelectedRowModel()
    .rows.map((r) => r.original.id);
  const visibleRowCount = table.getRowModel().rows.length;
  const showPagination = !showSkeleton && filteredRows > pagination.pageSize;

  /* ------------- render ------------- */
  return (
    <div className="space-y-4 pt-25">
      {/* top bar */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {selectedIds.length ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => onRemove(selectedIds)}
            >
              {selectedIds.length > 1
                ? `Delete Selected (${selectedIds.length})`
                : "Delete Account"}
            </Button>
          ) : (
            <>
              <Button size="sm" onClick={onAdd} className="cursor-pointer">
                <Plus className="mr-2 h-4 w-4" /> New Account
              </Button>

              <Button size="sm" variant="secondary" onClick={onSyncAll}>
                <RefreshCcw className="mr-2 h-4 w-4" /> Sync All
              </Button>

              {/*  column-visibility toggles */}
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
                <PopoverContent side="bottom" align="end" className="w-48 p-2">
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
                        <span className="text-sm">
                          {col.id
                            .replace(/([A-Z])/g, " $1")
                            .replace(/^./, (w) => w.toUpperCase())}
                        </span>
                      </label>
                    ))}
                </PopoverContent>
              </Popover>

              {/* strategy filters */}
              <div className="flex flex-wrap gap-2">
                {ALL_STRATEGIES.map((strategy) => {
                  const filterVals =
                    (table
                      .getColumn("strategy")
                      ?.getFilterValue() as Strategy[]) || [];
                  const selected = filterVals.includes(strategy);
                  const hint = selected
                    ? `Unfilter ${strategy}`
                    : `Filter by ${strategy}`;

                  return (
                    <Tooltip key={strategy}>
                      <TooltipTrigger asChild>
                        <Badge
                          variant={selected ? "default" : "secondary"}
                          color={getColorForStrategy(strategy)}
                          className="inline-flex cursor-pointer items-center space-x-1 px-3 py-1 capitalize"
                          onClick={() =>
                            table
                              .getColumn("strategy")
                              ?.setFilterValue(
                                selected
                                  ? filterVals.filter((t) => t !== strategy)
                                  : [...filterVals, strategy],
                              )
                          }
                        >
                          <Checkbox
                            checked={selected}
                            onCheckedChange={(v) =>
                              table
                                .getColumn("strategy")
                                ?.setFilterValue(
                                  v
                                    ? [...filterVals, strategy]
                                    : filterVals.filter((t) => t !== strategy),
                                )
                            }
                            className="border-primary h-4 w-4 cursor-pointer transition-colors checked:border-transparent checked:bg-white focus:outline-none"
                          />
                          <span className="select-none">{strategy}</span>
                        </Badge>
                      </TooltipTrigger>
                      <TooltipContent side="top">{hint}</TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* search + page-size */}
        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search accounts…"
                className="w-60"
              />
            </TooltipTrigger>
            <TooltipContent side="top">Filter rows</TooltipContent>
          </Tooltip>

          <Tooltip>
            <Select
              value={`${pagination.pageSize}`}
              onValueChange={(v) =>
                setPagination((p) => ({ ...p, pageSize: +v }))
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
            <p className="text-lg font-medium">No accounts found</p>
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
                  onClick={() => onView(r.original)}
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
      <div className="text-muted-foreground sticky bottom-0 flex items-center justify-between pt-2 text-sm">
        <span>
          {selectedIds.length} selected · {filteredRows} total
        </span>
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
