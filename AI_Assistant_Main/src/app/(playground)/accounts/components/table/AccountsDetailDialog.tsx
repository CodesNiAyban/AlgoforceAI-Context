// app/(playground)/accounts/components/AccountDetailDialog.tsx
"use client";

import * as React from "react";
import { getColorForStrategy } from "@/app/utils/account-color-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import {
  Copy,
  Database,
  Layers,
  List,
  RefreshCw,
  KeyRound,
  Edit2,
  Trash,
  Hash,
} from "lucide-react";
import { toast } from "sonner";
import type { AccountRow } from "./AccountsColumns";

/* ── helpers (shared style with UserDetailDialog) ────────────────────────── */
const fmtUsd = (v?: number | null): string =>
  v == null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2,
      }).format(v);

const toLocal = (d?: string | Date | null): string => {
  if (!d) return "—";
  try {
    const date = typeof d === "string" ? new Date(d) : d;
    const ts = new Date(date).getTime();
    if (!Number.isFinite(ts)) return "—";
    return new Date(ts).toLocaleString();
  } catch {
    return "—";
  }
};

/** Bucketed relative label + exact datetime */
const relativeBucketWithExact = (d?: string | Date | null): string => {
  if (!d) return "—";
  const ts = typeof d === "string" ? new Date(d).getTime() : (d as Date).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return `just now — ${toLocal(d)}`;
  if (mins < 60) return `last ${mins} minute${mins === 1 ? "" : "s"} — ${toLocal(d)}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `last ${hours} hour${hours === 1 ? "" : "s"} — ${toLocal(d)}`;
  const days = Math.floor(hours / 24);
  return `last ${days} day${days === 1 ? "" : "s"} — ${toLocal(d)}`;
};

const MetaChip = ({ children }: { children: React.ReactNode }) => (
  <span className="text-muted-foreground inline-flex h-6 items-center rounded-md border px-2 text-[11px] leading-none">
    {children}
  </span>
);

/** Tile-level copy button (aligned with baseline) */
const CopyBtn = ({ value, label }: { value?: string | null; label: string }) =>
  value ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(String(value));
            toast(`${label} copied`);
          }}
          className="hover:bg-accent inline-flex h-5 w-5 items-center justify-center rounded focus:outline-none"
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy {label}</TooltipContent>
    </Tooltip>
  ) : null;

/** Chip-sized copy button (perfectly centered inside chip) */
const ChipCopyBtn = ({ value, label }: { value?: string | null; label: string }) =>
  value ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(String(value));
            toast(`${label} copied`);
          }}
          className="hover:bg-accent/60 ml-1 inline-flex h-4 w-4 items-center justify-center rounded"
        >
          <Copy className="h-3 w-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy {label}</TooltipContent>
    </Tooltip>
  ) : null;

const SectionHeader = ({ icon, title }: { icon: React.ReactNode; title: string }) => (
  <div className="mt-6 mb-3 inline-flex items-center">
    {icon}
    <span className="ml-2 text-[11px] font-semibold tracking-wider uppercase">{title}</span>
  </div>
);

const Tile = ({
  label,
  value,
  copy,
  className,
}: {
  label: string;
  value: React.ReactNode;
  copy?: string | null;
  className?: string;
}) => (
  <div className={`flex h-full flex-col gap-1 rounded-md border p-4 ${className ?? ""}`}>
    <span className="text-muted-foreground text-xs tracking-wide uppercase">{label}</span>
    <span className="flex items-center gap-2 text-sm">
      <span className="min-w-0 break-words">{value}</span>
      {copy ? <CopyBtn value={copy} label={label} /> : null}
    </span>
  </div>
);

/* Key tile (env var + existence) — colored badges for status */
function KeyTile({
  label,
  envName,
  exists,
}: {
  label: string;
  envName?: string | null;
  exists: boolean;
}) {
  return (
    <Tile
      label={label}
      value={
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="truncate">
            {envName || "—"}
          </Badge>
          <Badge color={exists ? "green" : "red"} variant="outline" className="cursor-default">
            {exists ? "Exists" : "Missing"}
          </Badge>
        </div>
      }
      copy={envName ?? null}
    />
  );
}

/* ── component ──────────────────────────────────────────────────────────── */
export interface AccountDetailDialogProps {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  setOpen?: (open: boolean) => void;
  account: AccountRow | null;
  onSync?: (id: string) => Promise<void> | void;
  onEdit?: (account: AccountRow) => void;
  onDelete?: (ids: string[]) => Promise<void> | void;
}

type BusyState = "delete" | "sync" | null;

function isPromise<T>(v: unknown): v is Promise<T> {
  return !!v && typeof (v as { then?: unknown }).then === "function";
}

export default function AccountDetailDialog({
  open,
  onOpenChange,
  setOpen,
  account,
  onSync,
  onEdit,
  onDelete,
}: AccountDetailDialogProps) {
  const [busy, setBusy] = React.useState<BusyState>(null);

  // unify close semantics (supports either onOpenChange or setOpen)
  const changeOpen = React.useCallback(
    (next: boolean) => {
      onOpenChange?.(next);
      setOpen?.(next);
    },
    [onOpenChange, setOpen],
  );

  const name: string =
    account?.binanceName || account?.redisName || account?.dbName || account?.id || "—";

  const handleSync = async () => {
    if (busy || !account || !onSync) return;
    setBusy("sync");
    const op = (() => onSync(account.id))();
    const promise = isPromise<void>(op) ? op : Promise.resolve();

    toast.promise(promise, {
      loading: "Syncing…",
      success: "Sync requested.",
      error: "Sync failed",
    });

    try {
      await promise;
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (busy || !account || !onDelete) return;
    setBusy("delete");
    const op = (() => onDelete([account.id]))();
    const promise = isPromise<void>(op) ? op : Promise.resolve();

    toast.promise(promise, {
      loading: "Deleting account…",
      success: "Account deleted.",
      error: "Delete failed",
    });

    try {
      await promise;
      changeOpen(false); // ensure the dialog closes
    } finally {
      setBusy(null);
    }
  };

  const handleEdit = () => {
    if (!account || !onEdit) return;
    onEdit(account);
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {/* Grid rows ensure middle scrolls (matches UserDetailDialog) */}
      <DialogContent className="h-[85vh] grid max-w-5xl grid-rows-[auto,1fr,auto] p-0 sm:h-[85vh] sm:max-w-6xl">
        {/* HEADER */}
        <DialogHeader className="px-6 pt-4 pb-4 sm:px-8">
          <div className="flex items-start gap-4">
            {/* Leading emblem */}

            <div className="min-w-0 flex-1">
              <DialogTitle className="text-2xl font-bold break-words truncate leading-tight"> 
                {name}
              </DialogTitle>

              {/* Meta chips row */}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {account?.strategy ? (
                  <Badge
                    variant="outline"
                    color={getColorForStrategy(account.strategy)}
                    className="inline-flex h-6 items-center px-2 text-[11px] leading-none font-semibold tracking-wider uppercase"
                  >
                    {account.strategy}
                  </Badge>
                ) : null}
                {typeof account?.leverage === "number" ? (
                  <MetaChip>
                    <Layers className="mr-1 h-3.5 w-3.5" />
                    Lev ×{account?.leverage}
                  </MetaChip>
                ) : null}
                {account?.redisName ? (
                  <MetaChip>
                    <Hash className="mr-1 h-3.5 w-3.5" />
                    <span className="max-w-[220px] truncate sm:max-w-[360px]">
                      {account.redisName}
                    </span>
                    <ChipCopyBtn value={account.redisName} label="Redis name" />
                  </MetaChip>
                ) : null}
                {account?.dbName ? (
                  <MetaChip>
                    <Database className="mr-1 h-3.5 w-3.5" />
                    <span className="max-w-[220px] truncate sm:max-w-[360px]">
                      {account.dbName}
                    </span>
                    <ChipCopyBtn value={account.dbName} label="Database" />
                  </MetaChip>
                ) : null}
              </div>

              {/* IDs row */}
              <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-2">
                  ID: <code className="truncate">{account?.id ?? "—"}</code>
                  <CopyBtn value={account?.id} label="Account ID" />
                </span>
                <span className="inline-flex items-center gap-2">
                  Updated: {relativeBucketWithExact(account?.updatedAt)}
                </span>
                <span className="inline-flex items-center gap-2">
                  Created: {toLocal(account?.createdAt ?? null)}
                </span>
              </div>
            </div>
          </div>
        </DialogHeader>

        {/* BODY (scrolls) */}
        <ScrollArea className="row-start-2 row-end-3 h-full overflow-y-auto">
          <div className="px-6 pt-2 pb-6 sm:px-8">
            {!account ? (
              <div className="text-muted-foreground grid h-[50vh] place-items-center text-sm">
                No account selected.
              </div>
            ) : (
              <>
                {/* Overview */}
                <SectionHeader icon={<Database className="h-4 w-4" />} title="Overview" />
                <div className="grid auto-rows-[1fr] gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Tile
                    label="Binance Name"
                    value={<Badge color="yellow">{account.binanceName ?? "—"}</Badge>}
                    copy={account.binanceName ?? null}
                  />
                  <Tile
                    label="Redis Name"
                    value={<Badge color="teal">{account.redisName ?? "—"}</Badge>}
                    copy={account.redisName ?? null}
                  />
                  <Tile
                    label="Database"
                    value={<Badge>{account.dbName ?? "—"}</Badge>}
                    copy={account.dbName ?? null}
                  />
                  <Tile label="Baseline Balance" value={fmtUsd(account.effectiveBalance)} />
                  <Tile label="Pairs" value={String(account.pairs.length)} />
                  <Tile label="Leverage" value={`×${account.leverage}`} />
                </div>

                {/* Credentials */}
                <SectionHeader icon={<KeyRound className="h-4 w-4" />} title="Credentials" />
                <div className="grid auto-rows-[1fr] gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <KeyTile label="API Key Name" envName={account.keyName} exists={account.hasKey} />
                  <KeyTile label="Secret Name" envName={account.secretName} exists={account.hasSecret} />
                </div>

                {/* Pairs */}
                <SectionHeader icon={<List className="h-4 w-4" />} title="Pairs" />
                <div className="rounded-md border">
                  <Table className="min-w-full">
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="w-1/3">Pair</TableHead>
                        <TableHead>Symbol 1</TableHead>
                        <TableHead>Symbol 2</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {account.pairs.length > 0 ? (
                        account.pairs.map((p) => (
                          <TableRow key={p.pairName} className="hover:bg-muted/20">
                            <TableCell className="font-medium">{p.pairName}</TableCell>
                            <TableCell>{p.symbol1}</TableCell>
                            <TableCell>{p.symbol2}</TableCell>
                          </TableRow>
                        ))
                      ) : (
                        <TableRow>
                          <TableCell colSpan={3} className="py-6 text-center">
                            <span className="text-muted-foreground">No pairs on record</span>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </div>
        </ScrollArea>

        {/* FOOTER */}
        <DialogFooter className="row-start-3 row-end-4 flex items-center justify-between border-t px-6 py-3 sm:px-8">
          <div className="mr-auto flex flex-wrap items-center gap-2">
            {onDelete ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={handleDelete}
                disabled={busy !== null || !account}
              >
                <Trash className="mr-2 h-4 w-4" />
                Delete
              </Button>
            ) : null}

            {onEdit ? (
              <Button
                size="sm"
                variant="outline"
                onClick={handleEdit}
                disabled={busy !== null || !account}
              >
                <Edit2 className="mr-2 h-4 w-4" />
                Edit
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {onSync ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={handleSync}
                disabled={busy !== null || !account}
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                Sync
              </Button>
            ) : null}
            <DialogClose asChild>
              <Button size="sm">Close</Button>
            </DialogClose>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
