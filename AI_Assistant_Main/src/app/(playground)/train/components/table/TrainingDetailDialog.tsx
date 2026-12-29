// app/(playground)/trainings/components/TrainingDetailDialog.tsx
"use client";

import ConfirmDialog from "@/components/ConfirmDialog";
import QuillViewer from "@/components/QuillViewer";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Training } from "@prisma/client";
import type { VariantProps } from "class-variance-authority";
import {
  ClipboardCopy,
  Hash,
  CalendarClock,
  CalendarPlus2,
  BookOpenText,
  Edit2,
  Trash2,
} from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

/* ── types ─────────────────────────────────────────────────────────────── */
type BadgeColor = NonNullable<VariantProps<typeof Badge>["color"]>;

export interface TrainingDetailDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  training: Training | null;
  color?: BadgeColor;
  onEdit?: (training: Training) => void;
  onDelete?: (ids: string[]) => Promise<void> | void;
}

/* ── helpers ───────────────────────────────────────────────────────────── */
const toLocal = (d?: Date | string | null): string => {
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

const relativeBucketWithExact = (d?: Date | string | null): string => {
  if (!d) return "—";
  const ts =
    typeof d === "string" ? new Date(d).getTime() : (d as Date).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return `just now — ${toLocal(d)}`;
  if (mins < 60)
    return `last ${mins} minute${mins === 1 ? "" : "s"} — ${toLocal(d)}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24)
    return `last ${hours} hour${hours === 1 ? "" : "s"} — ${toLocal(d)}`;
  const days = Math.floor(hours / 24);
  return `last ${days} day${days === 1 ? "" : "s"} — ${toLocal(d)}`;
};

/* Accepts either title+icon or children, so legacy usage won’t break */
const SectionHeader = ({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title?: string;
  children?: React.ReactNode;
}) => (
  <div className="mt-6 mb-3 inline-flex items-center">
    {icon ? <span className="mr-2">{icon}</span> : null}
    <span className="text-[11px] font-semibold tracking-wider uppercase">
      {title ?? children}
    </span>
  </div>
);

/** Tile-level copy button */
function CopyBtn({ value, label }: { value?: string | null; label: string }) {
  if (!value) return null;
  return (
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
          <ClipboardCopy className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">Copy {label}</TooltipContent>
    </Tooltip>
  );
}

const MetaChip = ({
  children,
  title,
}: {
  children: React.ReactNode;
  title?: string;
}) => (
  <span
    title={title}
    className="text-muted-foreground inline-flex h-6 items-center rounded-md border px-2 text-[11px] leading-none"
  >
    {children}
  </span>
);

/* ── component ─────────────────────────────────────────────────────────── */
export default function TrainingDetailDialog({
  open,
  setOpen,
  training,
  color,
  onEdit,
  onDelete,
}: TrainingDetailDialogProps) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<null | "delete">(null);

  const name = training?.question ?? "—";

  const handleDelete = async () => {
    if (!onDelete || !training || busy) return;
    setBusy("delete");
    const op = (async () => {
      await onDelete([training.id]);
      setConfirmOpen(false);
      setOpen(false);
    })();

    toast.promise(op, {
      loading: "Deleting training…",
      success: "Training deleted.",
      error: "Delete failed.",
    });

    try {
      await op;
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* Grid rows ensure middle scrolls (consistent with other dialogs) */}
        <DialogContent className="grid h-[85vh] max-w-5xl grid-rows-[auto,1fr,auto] p-0 sm:h-[85vh] sm:max-w-6xl">
          {/* HEADER */}
          <DialogHeader className="px-6 pt-4 pb-4 sm:px-8">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-2xl leading-tight font-bold break-words">
                  {name}
                </DialogTitle>

                {/* Meta row: type (colored), id (copy), created/updated buckets */}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge
                    color={color ?? "blue"}
                    variant="outline"
                    className="inline-flex h-6 items-center px-2 text-[11px] leading-none font-semibold tracking-wider uppercase"
                  >
                    {training?.type ?? "—"}
                  </Badge>

                  <MetaChip>
                    <Hash className="mr-1 h-3.5 w-3.5" />
                    <span className="max-w-[240px] truncate sm:max-w-[360px]">
                      {training?.id ?? "—"}
                    </span>
                    <span className="ml-1">
                      <CopyBtn value={training?.id} label="Training ID" />
                    </span>
                  </MetaChip>

                  <MetaChip title={toLocal(training?.createdAt)}>
                    <CalendarPlus2 className="mr-1 h-3.5 w-3.5" />
                    {relativeBucketWithExact(training?.createdAt)}
                  </MetaChip>

                  <MetaChip title={toLocal(training?.updatedAt)}>
                    <CalendarClock className="mr-1 h-3.5 w-3.5" />
                    {relativeBucketWithExact(training?.updatedAt)}
                  </MetaChip>
                </div>
              </div>
            </div>
          </DialogHeader>

          {/* BODY (scrolls) */}
          <ScrollArea className="row-start-2 row-end-3 h-full overflow-y-auto">
            <div className="px-6 pt-2 pb-6 sm:px-8">
              <SectionHeader
                icon={<BookOpenText className="h-4 w-4" />}
                title="Answer"
              />
              <div className="prose prose-sm sm:prose lg:prose-lg dark:prose-invert">
                <QuillViewer value={training?.answer ?? ""} />
              </div>
            </div>
          </ScrollArea>

          {/* FOOTER */}
          <DialogFooter className="row-start-3 row-end-4 flex items-center justify-between border-t px-6 py-3 sm:px-8">
            <div className="mr-auto flex flex-wrap items-center gap-2">
              {onDelete ? (
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setConfirmOpen(true)}
                  disabled={busy !== null || !training}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </Button>
              ) : null}
              {onEdit && training ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(training)}
                  disabled={busy !== null}
                >
                  <Edit2 className="mr-2 h-4 w-4" />
                  Edit
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (!training) return;
                  navigator.clipboard.writeText(training.id);
                  toast("Training ID copied");
                }}
              >
                <ClipboardCopy className="mr-2 h-4 w-4" />
                Copy ID
              </Button>
            </div>

            <DialogClose asChild>
              <Button size="sm" onClick={() => setOpen(false)}>
                Close
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      {onDelete && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Delete training?"
          description="This action cannot be undone. Are you sure you want to delete this training?"
          confirmText="Delete"
          cancelText="Cancel"
          onConfirm={handleDelete}
          loading={busy === "delete"}
        />
      )}
    </>
  );
}
