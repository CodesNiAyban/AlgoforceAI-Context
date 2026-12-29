// TablePagination.tsx
"use client";

import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationPrevious,
  PaginationNext,
} from "@/components/ui/pagination";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Table } from "@tanstack/react-table";
import { useMemo } from "react";

interface TablePaginationProps<T> {
  table: Table<T>;
  totalRows?: number; // kept for signature parity
  loading?: boolean;
  maxLength?: number; // how many buttons to show including ends (default 9)
}

function buildPageWindow(pageCount: number, pageIndex: number, maxLength = 9) {
  if (pageCount <= maxLength) {
    return Array.from({ length: pageCount }, (_, i) => i);
  }
  const pages: (number | "...")[] = [];
  const show = maxLength - 2; // reserve for 0 and last
  const half = Math.floor(show / 2);

  let start = Math.max(1, pageIndex - half);
  const end = Math.min(pageCount - 2, start + show - 1);
  start = Math.max(1, Math.min(start, Math.max(1, end - show + 1)));

  pages.push(0);
  if (start > 1) pages.push("...");
  for (let i = start; i <= end; i++) pages.push(i);
  if (end < pageCount - 2) pages.push("...");
  pages.push(pageCount - 1);
  return pages;
}

export function TablePagination<T>({
  table,
  loading = false,
  maxLength = 9,
}: TablePaginationProps<T>) {
  const pageCount = table.getPageCount();
  const pageIndex = table.getState().pagination.pageIndex;
  const canPrev = table.getCanPreviousPage();
  const canNext = table.getCanNextPage();

  const spinner = <Loader2 className="h-4 w-4 animate-spin" />;

  const windowed = useMemo(
    () => buildPageWindow(pageCount, pageIndex, maxLength),
    [pageCount, pageIndex, maxLength],
  );

  const goto = (i: number) => {
    if (loading) return; // freeze during loading
    table.setPageIndex(i);
  };

  return (
    <Pagination>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            href={canPrev && !loading ? "#" : undefined}
            aria-disabled={!canPrev || loading}
            onClick={(e) => {
              e.preventDefault();
              if (!loading && canPrev) table.previousPage();
            }}
            className={cn(
              (!canPrev || loading) && "pointer-events-none opacity-50",
            )}
          >
            {loading ? spinner : "Prev"}
          </PaginationPrevious>
        </PaginationItem>

        {windowed.map((token, idx) =>
          token === "..." ? (
            <PaginationItem key={`e-${idx}`}>
              <span className="text-muted-foreground px-3 py-2 select-none">
                …
              </span>
            </PaginationItem>
          ) : (
            <PaginationItem key={token}>
              <PaginationLink
                href="#"
                isActive={token === pageIndex}
                onClick={(e) => {
                  e.preventDefault();
                  if (token !== pageIndex) goto(token);
                }}
              >
                {token + 1}
              </PaginationLink>
            </PaginationItem>
          ),
        )}

        <PaginationItem>
          <PaginationNext
            href={canNext && !loading ? "#" : undefined}
            aria-disabled={!canNext || loading}
            onClick={(e) => {
              e.preventDefault();
              if (!loading && canNext) table.nextPage();
            }}
            className={cn(
              (!canNext || loading) && "pointer-events-none opacity-50",
            )}
          >
            {loading ? spinner : "Next"}
          </PaginationNext>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
