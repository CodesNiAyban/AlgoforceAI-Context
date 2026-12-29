"use client";

import * as React from "react";
import useSWR, { useSWRConfig } from "swr";
import debounce from "lodash.debounce";
import { type PaginationState, type SortingState } from "@tanstack/react-table";
import { toast } from "sonner";

import UsersView from "./UsersView";
import { getUserColumns } from "./table/UserColumns";
import ConfirmDialog from "@/components/ConfirmDialog";
import UserDetailDialog from "./table/UserDetailDialog";

/*──────── types ────────*/
export type AdminUser = {
  id: string;
  clerkId: string;
  username?: string | null;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  imageUrl?: string | null;
  role: string;
  firstSeenAt?: string | null;
  lastSignInAt?: string | null;
  totalConversations: number;
  totalMessages: number;
  totalUserMessages: number;
  totalAssistantMsgs: number;
  totalOrders: number;
  totalOrdersSuccess: number;
  totalOrdersFailed: number;
  messagesLast30d: number;
  ordersLast30d: number;
  lastConversationAt?: string | null;
  lastMessageAt?: string | null;
  lastOrderAt?: string | null;
  lastActiveAt?: string | null;
  syncedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

type ApiRes = { rows: AdminUser[]; total: number };

/*──────── fetcher ───────*/
const fetcher = async (url: string): Promise<ApiRes> => {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(await res.text().catch(() => res.statusText));
  return res.json();
};

export default function UsersPageClient() {
  const { mutate: mutateGlobal } = useSWRConfig();

  /** Revalidate *all* cached pages/filters of the users list. */
  const revalidateAllUsers = React.useCallback(async (): Promise<void> => {
    await mutateGlobal(
      (key) => typeof key === "string" && key.startsWith("/api/users?"),
    );
  }, [mutateGlobal]);

  /* search (debounced) */
  const [query, setQuery] = React.useState("");
  const [debouncedQ, setDebouncedQ] = React.useState("");
  React.useEffect(() => {
    const d = debounce((v: string) => setDebouncedQ(v.trim()), 300);
    d(query);
    return () => d.cancel();
  }, [query]);

  /* paging + sorting */
  const [page, setPage] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "lastActiveAt", desc: true },
  ]);

  const take = page.pageSize;
  const skip = page.pageIndex * page.pageSize;
  const sortId = sorting[0]?.id ?? "lastActiveAt";
  const dir = sorting[0]?.desc ? "desc" : "asc";

  const url = React.useMemo(() => {
    const s = new URLSearchParams();
    s.set("take", String(take));
    s.set("skip", String(skip));
    s.set("sort", sortId);
    s.set("dir", dir);
    if (debouncedQ) s.set("q", debouncedQ);
    return `/api/users?${s.toString()}`;
  }, [take, skip, sortId, dir, debouncedQ]);

  /* data */
  const { data, error, isLoading, mutate } = useSWR<ApiRes>(url, fetcher);

  /* detail dialog state */
  const [detail, setDetail] = React.useState<{
    open: boolean;
    user: AdminUser | null;
  }>({
    open: false,
    user: null,
  });
  const onShowDetails = React.useCallback((user: AdminUser) => {
    setDetail({ open: true, user });
  }, []);
  const onCloseDetails = React.useCallback((open: boolean) => {
    setDetail((d) => ({ ...d, open }));
  }, []);

  /* confirm dialog state */
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [pendingIds, setPendingIds] = React.useState<string[]>([]);
  const [deleteLoading, setDeleteLoading] = React.useState(false);

  /* delete (single or bulk) — remove from Clerk + UserProfile */
  const deleteUsers = React.useCallback(
    async (ids: string[]): Promise<void> => {
      if (!ids.length) return;
      setDeleteLoading(true);

      const op = (async () => {
        // 1) Optimistically update current page
        await mutate(
          (current: ApiRes | undefined): ApiRes | undefined => {
            if (!current) return current;
            const nextRows = current.rows.filter((u) => !ids.includes(u.id));
            const removed = current.rows.length - nextRows.length;
            return {
              rows: nextRows,
              total: Math.max(0, current.total - removed),
            };
          },
          { revalidate: false },
        );

        // If we emptied the page, flip back one page before revalidate
        const visible = data?.rows?.length ?? 0;
        if (page.pageIndex > 0 && visible === ids.length) {
          setPage((p) => ({ ...p, pageIndex: p.pageIndex - 1 }));
        }

        // 2) Perform the server-side deletes (include credentials!)
        await Promise.all(
          ids.map(async (id) => {
            const r = await fetch(`/api/users/${encodeURIComponent(id)}`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!r.ok)
              throw new Error(await r.text().catch(() => "Delete failed"));
          }),
        );

        // 3) Revalidate *all* cached users list keys (every page/filter)
        await revalidateAllUsers();
      })();

      try {
        await toast
          .promise(op, {
            loading: "Deleting…",
            success:
              ids.length > 1 ? `Deleted ${ids.length} users` : "User deleted",
            error: "Failed to delete user(s)",
          })
          .unwrap();
      } finally {
        setConfirmOpen(false);
        setDeleteLoading(false);
        setPendingIds([]);
      }
    },
    [data?.rows?.length, mutate, page.pageIndex, revalidateAllUsers],
  );

  /* open confirm (from toolbar bulk delete) — skip admin targets on client */
  const onRemove = React.useCallback(
    (ids: string[]) => {
      if (!ids.length) return;

      const adminIds = new Set(
        (data?.rows ?? [])
          .filter((u) => (u.role ?? "user").toLowerCase() === "admin")
          .map((u) => u.id),
      );

      const deletable = ids.filter((id) => !adminIds.has(id));
      const skipped = ids.length - deletable.length;

      if (skipped > 0) {
        toast.warning(
          skipped === 1
            ? "Skipped 1 admin user"
            : `Skipped ${skipped} admin users`,
        );
      }

      if (!deletable.length) return;

      setPendingIds(deletable);
      setConfirmOpen(true);
    },
    [data?.rows],
  );

  /* manual sync from Clerk → UserProfile */
  const onRefresh = async (): Promise<void> => {
    try {
      const res = await fetch("/api/users/sync", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text());
      const { synced } = (await res.json()) as { synced: number };
      toast.success(`Synced ${synced} users`);
      await revalidateAllUsers();
    } catch (err) {
      console.error(err);
      toast.error("Sync failed");
    }
  };

  /* columns: pass delete + details handlers */
  const columns = React.useMemo(
    () => getUserColumns((id: string) => onRemove([id]), onShowDetails),
    [onRemove, onShowDetails],
  );

  return (
    <>
      <UsersView
        title="Users"
        query={query}
        onQueryChange={setQuery}
        page={page}
        onPageChange={setPage}
        sorting={sorting}
        onSortingChange={setSorting}
        total={data?.total ?? 0}
        data={data?.rows ?? []}
        isLoading={isLoading}
        error={Boolean(error)}
        onRefresh={onRefresh}
        onRemove={onRemove}
        columns={columns}
      />

      <UserDetailDialog
        open={detail.open}
        onOpenChange={onCloseDetails}
        user={detail.user}
        /* Call this after any create/update inside the dialog */
        // @ts-expect-error add this prop in your dialog component
        onChanged={revalidateAllUsers}
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={() => void deleteUsers(pendingIds)}
        title={
          pendingIds.length > 1
            ? `Delete ${pendingIds.length} users?`
            : "Delete this user?"
        }
        description="This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        loading={deleteLoading}
      />
    </>
  );
}
