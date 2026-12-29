"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type OnChangeFn,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import debounce from "lodash.debounce";

import { TablePagination } from "@/components/TablePagination";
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
  SelectValue,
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
import { ChevronDown, RefreshCcw } from "lucide-react";
import type { AdminUser } from "./UsersPageClient";
import UserDetailDialog from "./table/UserDetailDialog";

export type UsersViewProps<T extends { id: string }> = {
  title: string;

  /* search */
  query: string;
  onQueryChange: (v: string) => void;

  /* paging & sorting */
  page: PaginationState;
  onPageChange: OnChangeFn<PaginationState>;
  sorting: SortingState;
  onSortingChange: OnChangeFn<SortingState>;

  /* data */
  total: number;
  data: T[];
  isLoading: boolean;
  error: boolean;

  /* actions */
  onRefresh: () => void;
  onRemove: (ids: string[]) => void;

  /* columns */
  columns: ReadonlyArray<ColumnDef<T, unknown>>;
};

export default function UsersView<T extends { id: string }>({
  query,
  onQueryChange,
  page,
  onPageChange,
  sorting,
  onSortingChange,
  total,
  data,
  isLoading,
  onRefresh,
  onRemove,
  columns,
}: UsersViewProps<T>) {
  /* local state */
  const [searchInput, setSearchInput] = React.useState(query);
  const [globalFilter, setGlobalFilter] = React.useState(query);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  const [detail, setDetail] = React.useState<{
    open: boolean;
    user: AdminUser | null;
  }>({ open: false, user: null });

  /* debounced search */
  const debounced = React.useMemo(
    () =>
      debounce((v: string) => {
        setGlobalFilter(v);
        onQueryChange(v);
        onPageChange({ ...page, pageIndex: 0 });
      }, 500),
    [onQueryChange, onPageChange, page],
  );
  React.useEffect(() => {
    debounced(searchInput);
    return () => debounced.cancel();
  }, [searchInput, debounced]);

  /* react-table */
  const table = useReactTable({
    data,
    columns: columns as ColumnDef<T, unknown>[],
    state: {
      globalFilter,
      columnFilters,
      sorting,
      pagination: page,
      rowSelection,
    },
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    onSortingChange,
    onPaginationChange: onPageChange,
    onRowSelectionChange: setRowSelection,

    enableRowSelection: true,
    manualPagination: true,
    pageCount: Math.max(1, Math.ceil(total / page.pageSize)),

    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  /* skeleton helpers */
  const showSkeleton = isLoading;
  const expectedOnPage = showSkeleton
    ? page.pageSize
    : Math.min(
        page.pageSize,
        Math.max(0, total - page.pageIndex * page.pageSize),
      );
  const SkeletonRows = (n: number) =>
    Array.from({ length: n }).map((_, i) => (
      <TableRow key={`sk-${i}`} className="animate-pulse">
        <TableCell colSpan={table.getAllLeafColumns().length}>
          <Skeleton className="h-12 w-full rounded" />
        </TableCell>
      </TableRow>
    ));

  const selectedIds = table
    .getSelectedRowModel()
    .rows.map((r) => (r.original as { id: string }).id);
  const showPagination = !showSkeleton && total > page.pageSize;

  /* UI */
  return (
    <>
      <div className="space-y-4 pt-25">
        {/* Toolbar */}
        <div className="flex items-center gap-2">
          {selectedIds.length ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => onRemove(selectedIds)}
            >
              {selectedIds.length > 1
                ? `Delete Selected (${selectedIds.length})`
                : "Delete User"}
            </Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={onRefresh}>
              <RefreshCcw className="mr-2 h-4 w-4" />
              Sync User Data
            </Button>
          )}

          {/* column visibility */}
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
                    onClick={(evt) => evt.stopPropagation()}
                    className="hover:bg-accent flex cursor-pointer items-center space-x-2 rounded px-2 py-1"
                  >
                    <Checkbox
                      checked={col.getIsVisible()}
                      onCheckedChange={() => col.toggleVisibility()}
                      className="cursor-pointer border-none focus:ring-0"
                    />
                    <span className="text-sm capitalize">
                      {col.id.replace(/([A-Z])/g, " $1")}
                    </span>
                  </label>
                ))}
            </PopoverContent>
          </Popover>

          <div className="flex-1" />

          {/* search & page size */}
          <Input
            value={searchInput}
            onChange={(evt) => setSearchInput(evt.target.value)}
            placeholder="Search users…"
            className="w-60"
          />
          <Select
            value={String(page.pageSize)}
            onValueChange={(v) =>
              onPageChange({ ...page, pageSize: Number(v), pageIndex: 0 })
            }
          >
            <SelectTrigger className="w-[80px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {[10, 20, 50].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        <div className="overflow-auto rounded-md border">
          {showSkeleton ? (
            <Table>
              <TableBody>{SkeletonRows(expectedOnPage)}</TableBody>
            </Table>
          ) : table.getRowModel().rows.length === 0 ? (
            <div className="text-muted-foreground flex min-h-[200px] flex-col items-center justify-center gap-3 py-12">
              <p className="text-lg font-medium">No users found</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((hg) => (
                  <TableRow key={hg.id}>
                    {hg.headers.map((h) => (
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
                    onClick={() =>
                      setDetail({
                        open: true,
                        user: r.original as unknown as AdminUser,
                      })
                    }
                  >
                    {r.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Footer */}
        <div className="text-muted-foreground flex items-center justify-between pt-2 text-sm">
          <span>{total} total users</span>
          {showPagination && (
            <TablePagination
              table={table}
              totalRows={total}
              loading={isLoading}
            />
          )}
        </div>
      </div>

      {/* Detail dialog */}
      <UserDetailDialog
        open={detail.open}
        onOpenChange={(o: boolean) => setDetail((d) => ({ ...d, open: o }))}
        user={detail.user}
      />
    </>
  );
}
