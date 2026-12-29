// Updated TrainingPageClient to wire Edit/Delete into TrainingDetailDialog for single-item actions
"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import type { Training, TrainingType } from "@prisma/client";
import type { PaginationState, SortingState } from "@tanstack/react-table";

import TrainingView from "./TrainingView";
import AddEditDataDialog from "@/components/AddEditDataDialog";
import TrainingDetailDialog from "./table/TrainingDetailDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import { getColorForType } from "@/app/utils/training-color-utils";

/* ---------- helpers ---------- */

interface TrainingJSON extends Omit<Training, "createdAt" | "updatedAt"> {
  createdAt: string;
  updatedAt: string;
}
const revive = (t: TrainingJSON): Training => ({
  ...t,
  createdAt: new Date(t.createdAt),
  updatedAt: new Date(t.updatedAt),
});

interface Query {
  page: PaginationState;
  sorting: SortingState;
  search: string;
  types: TrainingType[];
}
const DEFAULT_Q: Query = {
  page: { pageIndex: 0, pageSize: 10 },
  sorting: [],
  search: "",
  types: [],
};

const buildKey = (q: Query) => {
  const p = new URLSearchParams();
  p.set("take", `${q.page.pageSize}`);
  p.set("skip", `${q.page.pageIndex * q.page.pageSize}`);
  if (q.sorting[0]) {
    p.set("sort", q.sorting[0].id);
    p.set("dir", q.sorting[0].desc ? "desc" : "asc");
  }
  if (q.search) p.set("q", q.search);
  if (q.types.length) p.set("types", q.types.join(","));
  return `/api/train?${p.toString()}`;
};

const fetcher = (url: string) =>
  fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(await r.text());
    const { rows, total } = await r.json();
    return { rows: rows.map(revive), total };
  });

/* ---------- component ---------- */

export default function TrainingPageClient() {
  const [query, setQuery] = useState<Query>(DEFAULT_Q);
  const { data, isValidating, mutate } = useSWR(buildKey(query), fetcher, {
    revalidateOnFocus: false,
  });

  const trainings = data?.rows ?? [];
  const filteredRows = data?.total ?? 0;

  /* ----- dialog state ----- */
  const [editOpen, setEditOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [current, setCurrent] = useState<Training | null>(null);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [deleteLoading, setDeleteLoading] = useState(false);

  /* ----- CRUD helpers ----- */
  const afterSave = async (_: Training, isNew: boolean) => {
    await mutate();
    toast.success(isNew ? "Training created" : "Training updated");
  };

  // Bulk delete
  const deleteTrainings = async (ids: string[]) => {
    setDeleteLoading(true);
    await toast.promise(
      (async () => {
        await fetch("/api/train", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids }),
        });
        if (query.page.pageIndex > 0 && trainings.length === ids.length) {
          setQuery((q) => ({
            ...q,
            page: { ...q.page, pageIndex: q.page.pageIndex - 1 },
          }));
        }
        await mutate();
      })(),
      {
        loading: "Deleting…",
        success: "Training(s) deleted",
        error: "Failed to delete",
      },
    );
    setConfirmOpen(false);
    setDeleteLoading(false);
  };

  // Single-item delete
  const deleteTraining = async (ids: string[]) => {
    await deleteTrainings(ids);
    setDetailOpen(false);
  };

  return (
    <>
      <TrainingView
        trainings={trainings}
        filteredRows={filteredRows}
        loading={isValidating}
        serverState={query}
        onServerStateChange={(partial) =>
          setQuery((q) => ({ ...q, ...partial }))
        }
        onAdd={() => {
          setCurrent(null);
          setEditOpen(true);
        }}
        onEdit={(t) => {
          setCurrent(t);
          setEditOpen(true);
        }}
        onView={(t) => {
          setCurrent(t);
          setDetailOpen(true);
        }}
        onRemove={(ids) => {
          setPendingIds(ids);
          setConfirmOpen(true);
        }}
      />

      <AddEditDataDialog
        open={editOpen}
        setOpen={setEditOpen}
        trainingToEdit={current ?? undefined}
        onSave={afterSave}
      />

      {current && (
        <TrainingDetailDialog
          open={detailOpen}
          setOpen={setDetailOpen}
          training={current}
          color={getColorForType(current.type)}
          onEdit={(t) => {
            setCurrent(t);
            setDetailOpen(false);
            setEditOpen(true);
          }}
          onDelete={deleteTraining}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={() => {
          deleteTrainings(pendingIds);
          setPendingIds([]);
        }}
        title={
          pendingIds.length > 1
            ? `Delete ${pendingIds.length} trainings?`
            : "Delete this training?"
        }
        description="This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        loading={deleteLoading}
      />
    </>
  );
}
