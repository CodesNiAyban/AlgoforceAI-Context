"use client";

import type { Training, TrainingType } from "@prisma/client";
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
import { useEffect, useMemo, useRef, useState } from "react";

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
import { ChevronDown, Inbox, Plus } from "lucide-react";

import {
  ALL_TRAINING_TYPES,
  getColorForType,
} from "@/app/utils/training-color-utils";
import { TablePagination } from "@/components/TablePagination";
import { getTrainingColumns } from "./table/TrainingColumns";

export interface TrainingViewProps {
  trainings: Training[];
  /** Row-count AFTER all active filters (search + type) */
  filteredRows: number;
  loading: boolean;
  serverState: {
    page: PaginationState;
    sorting: SortingState;
    search: string;
    types: TrainingType[];
  };
  onServerStateChange: (s: Partial<TrainingViewProps["serverState"]>) => void;
  onAdd: () => void;
  onEdit: (t: Training) => void;
  onView: (t: Training) => void;
  onRemove: (ids: string[]) => void;
}

export default function TrainingView(props: TrainingViewProps) {
  const {
    trainings,
    filteredRows,
    loading,
    serverState,
    onServerStateChange,
    onAdd,
    onEdit,
    onView,
    onRemove,
  } = props;

  const [searchInput, setSearchInput] = useState(serverState.search);
  const [globalFilter, setGlobalFilter] = useState(serverState.search);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [sorting, setSorting] = useState<SortingState>(serverState.sorting);
  const [pagination, setPagination] = useState<PaginationState>(
    serverState.page,
  );
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [internalLoading, setInternalLoading] = useState(false);

  const stableFilteredRowsRef = useRef(filteredRows);
  useEffect(() => {
    if (!loading && !internalLoading) {
      stableFilteredRowsRef.current = filteredRows;
    }
  }, [filteredRows, loading, internalLoading]);

  const effectiveFilteredRows =
    loading || internalLoading ? stableFilteredRowsRef.current : filteredRows;

  const searchRef = useRef<HTMLInputElement>(null);
  const [isSearchFocused, setSearchFocused] = useState(false);
  const caret = useRef<{ start: number; end: number } | null>(null);

  /* ---------- column definition ---------- */
  const columns = useMemo(
    () => getTrainingColumns(onEdit, (id) => onRemove([id]), onView),
    [onEdit, onRemove, onView],
  );

  /* ---------- table ---------- */
  const table = useReactTable({
    data: trainings,
    columns,
    state: { globalFilter, columnFilters, sorting, pagination, rowSelection },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    manualPagination: true,
    pageCount: Math.max(
      1,
      Math.ceil(effectiveFilteredRows / pagination.pageSize),
    ),
    autoResetAll: false,

    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
  });

  /* ---------- push state up (flip internalLoading early) ---------- */
  const last = useRef("");
  useEffect(() => {
    const types = (
      (table.getColumn("type")?.getFilterValue() as TrainingType[]) ?? []
    ).sort();

    const payload = JSON.stringify({
      page: pagination,
      sorting,
      search: globalFilter,
      types,
    });

    if (payload !== last.current) {
      last.current = payload;
      setInternalLoading(true); // freeze page math before props bounce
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

  /* ---------- debounced search ---------- */
  const onSearchChange = useMemo(
    () =>
      debounce((v: string) => {
        const i = searchRef.current;
        if (i)
          caret.current = {
            start: i.selectionStart ?? 0,
            end: i.selectionEnd ?? 0,
          };

        setGlobalFilter(v);
        setPagination((p) => ({ ...p, pageIndex: 0 })); // reset to page 1
      }, 1000),
    [],
  );
  useEffect(() => onSearchChange(searchInput), [searchInput, onSearchChange]);

  // inside TrainingView.tsx ----------------------------------------------
  const prevPageSize = useRef(pagination.pageSize);

  /* ---------- keep pageIndex valid after any change (guarded during loading) ---------- */
  useEffect(() => {
    if (loading || internalLoading) return;

    const maxPages = Math.max(
      1,
      Math.ceil(effectiveFilteredRows / pagination.pageSize),
    );

    const sizeChanged = prevPageSize.current !== pagination.pageSize;
    prevPageSize.current = pagination.pageSize;

    const requestedIndex =
      sizeChanged || pagination.pageIndex >= maxPages
        ? 0
        : pagination.pageIndex;

    if (requestedIndex !== pagination.pageIndex) {
      setPagination((p) => ({ ...p, pageIndex: requestedIndex }));
    }
  }, [
    effectiveFilteredRows,
    pagination.pageSize,
    pagination.pageIndex,
    loading,
    internalLoading,
  ]);

  /* ---------- reset row selection after data refresh ---------- */
  useEffect(() => {
    setInternalLoading(false); // optimistic skeleton finished
    table.resetRowSelection();
  }, [trainings, table]);

  /* ---------- restore caret after refresh ---------- */
  useEffect(() => {
    if (isSearchFocused && caret.current) {
      const i = searchRef.current!;
      i.focus();
      i.setSelectionRange(caret.current.start, caret.current.end);
    }
  }, [trainings, isSearchFocused]);

  /* ---------- helpers ---------- */
  const selectedIds = table
    .getSelectedRowModel()
    .rows.map((r) => r.original.id);

  const visibleRowCount = table.getRowModel().rows.length;
  const showSkeleton = loading || internalLoading;

  const expectedOnPage = showSkeleton
    ? pagination.pageSize
    : Math.min(
        pagination.pageSize,
        Math.max(
          0,
          effectiveFilteredRows - pagination.pageIndex * pagination.pageSize,
        ),
      );

  const SkeletonRows = (count: number) =>
    Array.from({ length: Math.max(0, count) }).map((_, i) => (
      <TableRow key={`skeleton-${i}`} className="animate-pulse">
        <TableCell colSpan={columns.length}>
          <Skeleton className="h-12 w-full rounded md:h-14 lg:h-16" />
        </TableCell>
      </TableRow>
    ));

  /* Is there more than one page worth of data? */
  const showPagination =
    !showSkeleton && effectiveFilteredRows > pagination.pageSize;

  const titleize = (s: string) =>
    s.replace(/([A-Z])/g, " $1").replace(/^./, (w) => w.toUpperCase());

  /* ---------- render ---------- */
  return (
    <div className="mb-3 space-y-4 pt-25">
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
                : "Delete Training"}
            </Button>
          ) : (
            <>
              <Button size="sm" onClick={onAdd} className="cursor-pointer">
                <Plus className="mr-2 h-4 w-4" /> New Training
              </Button>

              {/* column toggles */}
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
                        <span className="text-sm">{titleize(col.id)}</span>
                      </label>
                    ))}
                </PopoverContent>
              </Popover>

              {/* type filters */}
              <div className="flex flex-wrap gap-2">
                {ALL_TRAINING_TYPES.map((type) => {
                  const filterVals =
                    (table
                      .getColumn("type")
                      ?.getFilterValue() as TrainingType[]) || [];
                  const selected = filterVals.includes(type);
                  const hint = selected
                    ? `Unfilter ${type}`
                    : `Filter by ${type}`;

                  return (
                    <Tooltip key={type}>
                      <TooltipTrigger asChild>
                        <Badge
                          variant={selected ? "default" : "secondary"}
                          color={getColorForType(type)}
                          className="inline-flex cursor-pointer items-center space-x-1 px-3 py-1 capitalize"
                          onClick={() => {
                            table
                              .getColumn("type")
                              ?.setFilterValue(
                                selected
                                  ? filterVals.filter((t) => t !== type)
                                  : [...filterVals, type],
                              );
                          }}
                        >
                          <Checkbox
                            checked={selected}
                            onCheckedChange={(v) =>
                              table
                                .getColumn("type")
                                ?.setFilterValue(
                                  v
                                    ? [...filterVals, type]
                                    : filterVals.filter((t) => t !== type),
                                )
                            }
                            className="border-primary h-4 w-4 cursor-pointer transition-colors checked:border-transparent checked:bg-white focus:outline-none"
                          />
                          <span className="select-none">{type}</span>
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

        {/* search & page size */}
        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Input
                ref={searchRef}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                placeholder="Search trainings…"
                className="w-full max-w-xs"
              />
            </TooltipTrigger>
            <TooltipContent side="top">Filter rows by text</TooltipContent>
          </Tooltip>

          {/* rows-per-page selector */}
          <Tooltip>
            <Select
              value={`${pagination.pageSize}`}
              onValueChange={(v) =>
                setPagination((p) => ({ ...p, pageSize: +v }))
              }
            >
              <TooltipTrigger asChild>
                <SelectTrigger className="w-[80px] cursor-pointer">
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
          <div className="text-muted-foreground flex min-h-[220px] flex-col items-center justify-center gap-3 py-16">
            <Inbox className="h-12 w-12" />
            <p className="text-lg font-medium">No trainings found</p>
            {globalFilter && (
              <p className="text-sm">
                No match for&nbsp;
                <span className="font-semibold">“{globalFilter}”</span>.&nbsp;
                Try another keyword or clear filters.
              </p>
            )}
          </div>
        ) : (
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((g) => (
                <TableRow key={g.id}>
                  {g.headers.map((h) => (
                    <TableHead
                      key={h.id}
                      className="cursor-pointer capitalize select-none"
                      onClick={() =>
                        h.column.toggleSorting(h.column.getIsSorted() === "asc")
                      }
                    >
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

              {/* optimistic skeleton rows for partially filled last page */}
              {loading &&
                trainings.length < expectedOnPage &&
                SkeletonRows(expectedOnPage - trainings.length)}
            </TableBody>
          </Table>
        )}
      </div>

      {/* pagination footer */}
      <div className="text-muted-foreground bg-background sticky bottom-0 flex items-center justify-between pt-2 text-sm">
        <span>
          {selectedIds.length} selected · {effectiveFilteredRows} total
        </span>

        {showPagination && (
          <TablePagination
            table={table}
            totalRows={effectiveFilteredRows}
            loading={loading || internalLoading}
          />
        )}
      </div>
    </div>
  );
}
