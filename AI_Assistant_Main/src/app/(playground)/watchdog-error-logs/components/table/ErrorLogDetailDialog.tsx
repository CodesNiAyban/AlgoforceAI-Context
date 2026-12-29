// app/(playground)/watchdog-errors/components/table/ErrorLogDetailDailog.tsx
"use client";

import * as React from "react";
import type { WatchdogError } from "@prisma/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableRow,
  TableCell,
  TableHead,
  TableHeader,
} from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  type Category,
  type Severity,
  getColorForCategory,
  getColorForSeverity,
} from "@/app/utils/error-color-utils";

type JsonPrimitive = string | number | boolean | null;
type JsonObject = { [k: string]: JsonValue };
type JsonArray = JsonValue[];
type JsonValue = JsonPrimitive | JsonObject | JsonArray;

function toLocal(d: Date | string | number | null | undefined): string {
  if (!d) return "—";
  try {
    const dd = typeof d === "string" || typeof d === "number" ? new Date(d) : d;
    return new Date(dd).toLocaleString();
  } catch {
    return String(d ?? "");
  }
}

function SectionHeader({
  icon,
  title,
}: {
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <div className="mb-3 inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs font-semibold uppercase">
      {icon}
      <span>{title}</span>
    </div>
  );
}

function RenderValue({ value }: { value: JsonValue | unknown }) {
  const isPrimitive =
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean";

  if (isPrimitive) {
    const s = String(value);
    const truncated = s.length > 200 ? `${s.slice(0, 200)}…` : s;
    return (
      <span
        className="block max-w-[600px] overflow-hidden break-words text-ellipsis whitespace-pre-wrap"
        title={s}
      >
        {truncated}
      </span>
    );
  }

  if (Array.isArray(value)) {
    const arr = value as JsonArray;
    return (
      <div className="max-w-[600px] overflow-x-auto">
        <Table className="min-w-full text-xs">
          <TableBody>
            {arr.map((item, idx) => (
              <TableRow key={idx} className="align-top">
                <TableCell className="text-muted-foreground w-[80px] font-mono">
                  [{idx}]
                </TableCell>
                <TableCell className="max-w-[500px]">
                  <RenderValue value={item} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  if (typeof value === "object" && value) {
    const entries = Object.entries(value as Record<string, unknown>);
    return (
      <div className="max-w-[600px] overflow-x-auto">
        <Table className="min-w-full text-xs">
          <TableBody>
            {entries.map(([k, v]) => (
              <TableRow key={k} className="align-top">
                <TableCell className="min-w-[120px] font-mono font-semibold break-words whitespace-pre-wrap">
                  {k}
                </TableCell>
                <TableCell className="max-w-[500px]">
                  <RenderValue value={v} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  return <span>{String(value)}</span>;
}

export function WatchdogErrorDetailDialog({
  open,
  onOpenChange,
  row,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: WatchdogError | null;
}) {
  const category = (row?.category as Category | undefined) ?? "other";
  const severity = (row?.severity as Severity | undefined) ?? "error";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-[85vh] max-w-5xl grid-rows-[auto,1fr,auto] p-6 sm:max-w-6xl sm:p-8">
        {/* Header */}
        <DialogHeader className="bg-background/60 sticky top-0 z-10 border-b pb-4 backdrop-blur">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                className="uppercase"
                color={row?.status === "Active" ? "red" : "green"}
              >
                {row?.status ?? "—"}
              </Badge>
              <Badge
                color={getColorForSeverity(severity)}
                className="uppercase"
              >
                {severity}
              </Badge>
              <Badge
                color={getColorForCategory(category)}
                className="capitalize"
              >
                {category}
              </Badge>
              <Badge variant="secondary">Seen: {row?.occurrences ?? 1}</Badge>
              <Badge variant="secondary">
                Account: {row?.account || "global"}
              </Badge>
            </div>
            <DialogTitle className="text-2xl font-bold break-words">
              {row?.type ?? "—"}
            </DialogTitle>
            <div className="text-muted-foreground mt-1 flex flex-wrap gap-3 truncate text-sm">
              <span className="break-all">DB ID: {row?.id ?? "—"}</span>
              <span>• Started {toLocal(row?.startedAt ?? null)}</span>
              <span>• Last Seen {toLocal(row?.lastSeenAt ?? null)}</span>
              <span>• Resolved {toLocal(row?.resolvedAt ?? null)}</span>
            </div>
          </div>
        </DialogHeader>

        {/* Body */}
        <ScrollArea className="flex-1 overflow-auto pr-2">
          {/* Basic stats grid */}
          <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-md border p-3">
              <div className="text-muted-foreground text-xs">Status</div>
              <div className="text-sm font-medium">{row?.status ?? "—"}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-muted-foreground text-xs">Severity</div>
              <div className="text-sm font-medium">{severity}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-muted-foreground text-xs">Category</div>
              <div className="text-sm font-medium">{category}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-muted-foreground text-xs">Occurrences</div>
              <div className="text-sm font-medium">{row?.occurrences ?? 1}</div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-muted-foreground text-xs">Account</div>
              <div className="text-sm font-medium">
                {row?.account || "global"}
              </div>
            </div>
          </section>

          {row?.meta ? (
            <>
              <SectionHeader
                icon={<span className="h-4 w-4">ℹ️</span>}
                title="Meta"
              />
              <div className="rounded-md border">
                <ScrollArea className="w-full overflow-auto p-2">
                  <Table className="min-w-full text-sm">
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="min-w-[120px]">Key</TableHead>
                        <TableHead>Value</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(row.meta as Record<string, unknown>).map(
                        ([k, v]) => (
                          <TableRow key={k} className="align-top">
                            <TableCell className="font-semibold break-words whitespace-pre-wrap">
                              {k}
                            </TableCell>
                            <TableCell className="max-w-[500px] p-2">
                              <RenderValue value={v as JsonValue} />
                            </TableCell>
                          </TableRow>
                        ),
                      )}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </div>
            </>
          ) : null}
        </ScrollArea>

        {/* Footer */}
        <DialogFooter className="mt-4 flex items-center justify-end gap-2">
          <DialogClose asChild>
            <Button variant="default" size="sm">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
