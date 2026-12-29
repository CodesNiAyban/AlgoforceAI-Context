// app/(playground)/accounts/components/AccountPageClient.tsx
"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import type { PaginationState, SortingState } from "@tanstack/react-table";

import AddEditAccountDialog from "@/components/AddEditAccountDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import { AccountRow } from "./table/AccountsColumns";
import type { Account } from "@prisma/client";
import AccountView from "./AccountsView";
import AccountDetailDialog from "./table/AccountsDetailDialog";
import type { Pairs, Strategy } from "@prisma/client";

/* ------------ helpers ------------ */
interface AccountJSON
  extends Omit<
    AccountRow,
    "createdAt" | "updatedAt" | "pairs" | "effectiveBalance"
  > {
  createdAt: string;
  updatedAt: string;
  effectiveBalance: number | null;
  pairs: Pairs[];
}

const revive = (a: AccountJSON): AccountRow => ({
  ...a,
  createdAt: new Date(a.createdAt),
  updatedAt: new Date(a.updatedAt),
  pairs: Array.isArray(a.pairs) ? a.pairs : [],
});

interface Query {
  page: PaginationState;
  sorting: SortingState;
  search: string;
  strategies: Strategy[];
}

const DEFAULT_Q: Query = {
  page: { pageIndex: 0, pageSize: 10 },
  sorting: [],
  search: "",
  strategies: [],
};

const buildKey = (q: Query): string => {
  const p = new URLSearchParams();
  p.set("take", `${q.page.pageSize}`);
  p.set("skip", `${q.page.pageIndex * q.page.pageSize}`);
  if (q.sorting[0]) {
    p.set("sort", q.sorting[0].id);
    p.set("dir", q.sorting[0].desc ? "desc" : "asc");
  }
  if (q.search) {
    p.set("q", q.search);
  }
  if (q.strategies.length) {
    p.set("strategies", q.strategies.join(","));
  }
  return `/api/accounts?${p.toString()}`;
};

const fetcher = async (
  url: string,
): Promise<{ rows: AccountRow[]; total: number }> => {
  const r = await fetch(url);
  if (!r.ok) {
    throw new Error(await r.text());
  }
  const { rows, total } = (await r.json()) as {
    rows: AccountJSON[];
    total: number;
  };
  return { rows: rows.map(revive), total };
};

/* ------------ component ------------ */
export default function AccountPageClient() {
  const [query, setQuery] = useState<Query>(DEFAULT_Q);
  const { data, isValidating, mutate } = useSWR(buildKey(query), fetcher, {
    revalidateOnFocus: false,
  });

  const accounts = data?.rows ?? [];
  const filteredRows = data?.total ?? 0;

  /* dialog state */
  const [editOpen, setEditOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [current, setCurrent] = useState<AccountRow | null>(null);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [deleteLoading, setDeleteLoading] = useState(false);

  /* ----- CRUD helpers ----- */
  const afterSave = async (_: Account, isNew: boolean): Promise<void> => {
    await mutate();
    toast.success(isNew ? "Account created" : "Account updated");
  };

  const deleteAccounts = async (ids: string[]): Promise<void> => {
    setDeleteLoading(true);

    await toast.promise(
      (async () => {
        const res = await fetch("/api/accounts", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids }),
        });

        if (!res.ok) {
          let message = "Failed to delete accounts";
          try {
            const json = (await res.json()) as { error?: string };
            if (typeof json.error === "string") {
              message = json.error;
            }
          } catch {
            // ignore parse error
          }
          throw new Error(message);
        }

        if (query.page.pageIndex > 0 && accounts.length === ids.length) {
          setQuery((q) => ({
            ...q,
            page: { ...q.page, pageIndex: q.page.pageIndex - 1 },
          }));
        }

        await mutate();
      })(),
      {
        loading: "Deleting…",
        success: "Account(s) deleted",
        error: (err) =>
          err instanceof Error ? err.message : "Failed to delete accounts",
      },
    );

    setConfirmOpen(false);
    setDeleteLoading(false);
  };

  const syncAccount = async (id: string): Promise<void> => {
    const syncPromise = fetch(`/api/accounts/${id}/sync`, { method: "POST" });

    toast.promise(syncPromise, {
      loading: "Syncing…",
      success: "Synced",
      error: "Sync failed",
    });

    const res = await syncPromise;
    if (!res.ok) {
      console.error("Sync error", await res.text());
      return;
    }

    const json = (await res.json()) as {
      hasKey: boolean;
      hasSecret: boolean;
      pairs: number | unknown;
    };

    if (!json.hasKey || !json.hasSecret) {
      toast.error("API key or secret missing!");
    }

    if (json.pairs === 0) {
      toast("No live pairs for this account.", { icon: "⚠️" });
    }

    await mutate();
  };

  const syncAll = async (): Promise<void> => {
    const allPromise = fetch("/api/accounts/syncAll", { method: "POST" });

    toast.promise(allPromise, {
      loading: "Syncing all…",
      success: "All accounts synced",
      error: "Sync all failed",
    });

    await allPromise;
    await mutate();
  };

  return (
    <>
      <AccountView
        accounts={accounts}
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
        onEdit={(a) => {
          setCurrent(a);
          setEditOpen(true);
        }}
        onView={(a) => {
          setCurrent(a);
          setDetailOpen(true);
        }}
        onRemove={(ids) => {
          setPendingIds(ids);
          setConfirmOpen(true);
        }}
        onSync={syncAccount}
        onSyncAll={syncAll}
      />

      <AddEditAccountDialog
        open={editOpen}
        setOpen={setEditOpen}
        accountToEdit={current ?? undefined}
        onSave={afterSave}
      />

      {current && (
        <AccountDetailDialog
          open={detailOpen}
          setOpen={setDetailOpen}
          account={current}
          onSync={syncAccount}
          onEdit={(a) => {
            setCurrent(a);
            setDetailOpen(false);
            setEditOpen(true);
          }}
          onDelete={deleteAccounts}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={() => {
          void deleteAccounts(pendingIds);
          setPendingIds([]);
        }}
        title={
          pendingIds.length > 1
            ? `Delete ${pendingIds.length} accounts?`
            : "Delete this account?"
        }
        description="This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        loading={deleteLoading}
      />
    </>
  );
}
