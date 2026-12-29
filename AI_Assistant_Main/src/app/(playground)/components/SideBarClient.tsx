// components/SideBarClient.tsx
"use client";

import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWRInfinite from "swr/infinite";
import { toast } from "sonner";

import ConfirmDialog from "@/components/ConfirmDialog";
import { EditConversationTitleDialog } from "@/components/EditConversationTitleDialog";
import SidebarView from "@/components/SidebarView";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

interface Conversation {
  id: string;
  title?: string | null;
  model?: string | null;
  updatedAt: string; // ISO
  firstMessage: string; // preview
}

interface ConversationPage {
  items: Conversation[];
  nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/* Shared refresh trigger                                                      */
/* -------------------------------------------------------------------------- */

type SetSizeFn = (size: number | ((s: number) => number)) => Promise<unknown>;

let globalSetSize: SetSizeFn | null = null;

export function registerSidebarSetSize(fn: SetSizeFn) {
  globalSetSize = fn;
}

export async function forceSidebarUpdate() {
  if (globalSetSize) await globalSetSize((s) => s); // no-op to force re-render
}

/* -------------------------------------------------------------------------- */
/* Fetcher                                                                     */
/* -------------------------------------------------------------------------- */

async function fetchPage(url: string): Promise<ConversationPage> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(msg || "Failed to load conversations");
  }
  return res.json();
}

const INITIAL_LIMIT = 30;
const PAGE_LIMIT = 10;
const PAGE0 = `/api/conversations?limit=${INITIAL_LIMIT}&cursor=`;

export function getKey(pageIndex: number, prev: ConversationPage | null) {
  if (pageIndex === 0) return PAGE0;
  if (!prev?.nextCursor) return null;
  return `/api/conversations?limit=${PAGE_LIMIT}&cursor=${prev.nextCursor}`;
}
/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export default function SidebarClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = useParams();

  const userId = searchParams.get("userId") ?? undefined; // canonical impersonation
  const model = searchParams.get("model") ?? undefined;

  // Extract current chat id from /chat/[id]
  const routeId =
    typeof params.id === "string"
      ? params.id
      : Array.isArray(params.id)
        ? params.id[0]
        : null;
  const match = pathname.match(/^\/chat\/([^/?#]+)/);
  const currentId = match?.[1] ?? routeId ?? null;

  const isNewActive = pathname === "/" && !!model;
  const isOrderActive = pathname.startsWith("/orders");

  // SWR key includes userId for correct impersonation scoping
  const getKey = useCallback(
    (pageIndex: number, prevPage: ConversationPage | null) => {
      const qp = new URLSearchParams();
      qp.set("limit", String(pageIndex === 0 ? INITIAL_LIMIT : PAGE_LIMIT));
      qp.set("cursor", pageIndex === 0 ? "" : (prevPage?.nextCursor ?? ""));
      if (userId) qp.set("userId", userId);
      // Optionally include model to segment lists per-model
      if (model) qp.set("model", model);
      if (pageIndex > 0 && !prevPage?.nextCursor) return null;
      return `/api/conversations?${qp.toString()}`;
    },
    [userId, model],
  );

  const {
    data: pages,
    setSize,
    isValidating,
    mutate,
    error,
  } = useSWRInfinite<ConversationPage, unknown>(getKey, fetchPage, {
    revalidateFirstPage: true,
  });

  // Expose setter for external refresh
  useEffect(() => {
    registerSidebarSetSize(setSize);
  }, [setSize]);

  // Hard reset pagination when impersonation target (or model) changes
  useEffect(() => {
    setSize(1);
    mutate(); // fire revalidation
  }, [userId, model, setSize, mutate]);

  const allConversations = useMemo(
    () => pages?.flatMap((p) => p.items) ?? [],
    [pages],
  );

  const isLoadingMore = isValidating && !!pages?.length;
  const isInitialLoad = isValidating && !pages?.[0]?.items?.length;

  // Recency bucketing
  const categories = useMemo(() => {
    const now = Date.now();
    const buckets: Record<string, Conversation[]> = {
      Today: [],
      Yesterday: [],
      "Last 3–6 days": [],
      "More than a week": [],
      "More than a month": [],
    };

    for (const c of allConversations) {
      const days =
        (now - new Date(c.updatedAt).getTime()) / (1000 * 60 * 60 * 24);
      const label =
        days < 1
          ? "Today"
          : days < 2
            ? "Yesterday"
            : days < 7
              ? "Last 3–6 days"
              : days < 30
                ? "More than a week"
                : "More than a month";
      buckets[label].push(c);
    }

    return Object.entries(buckets)
      .filter(([, items]) => items.length)
      .map(([title, items]) => ({
        title,
        items: items.map((c) => ({
          id: c.id,
          title: c.title ?? `Chat ${c.id.slice(-4)}`,
          firstMessage: c.firstMessage,
          model: c.model ?? undefined,
        })),
      }));
  }, [allConversations]);

  // UI state
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [delOpen, setDelOpen] = useState(false);
  const [delId, setDelId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const openEdit = (id: string, title: string) => {
    setEditId(id);
    setEditTitle(title);
    setEditOpen(true);
  };

  const openDelete = (id: string) => {
    setDelId(id);
    setDelOpen(true);
  };

  const closeDelete = () => {
    setDelOpen(false);
    setDelId(null);
  };

  const handleDelete = async () => {
    if (!delId) return;
    setDeleteLoading(true);
    try {
      const qp = new URLSearchParams();
      if (userId) qp.set("userId", userId);
      const res = await fetch(`/api/chat/${delId}?${qp.toString()}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await res.text());
      toast.success("Conversation deleted");

      // Refresh list
      await forceSidebarUpdate();

      // If it was the active chat, bounce to home preserving query
      if (delId === currentId) {
        const sp = new URLSearchParams(searchParams.toString());
        router.push(sp.toString() ? `/?${sp.toString()}` : "/");
      }

      closeDelete();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unknown error";
      toast.error(`Delete failed: ${message}`);
    } finally {
      setDeleteLoading(false);
    }
  };

  // Infinite scroll
  const loadMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loadMoreRef.current || isLoadingMore) return;
    const el = loadMoreRef.current;
    const obs = new IntersectionObserver(
      ([entry]) => {
        const last = pages?.[pages.length - 1];
        if (entry.isIntersecting && last?.nextCursor) {
          setSize((s) => s + 1);
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pages, isLoadingMore, setSize]);

  // Convenience: latest conversation id accessible elsewhere
  useEffect(() => {
    registerLatestGetter(() => pages?.[0]?.items?.[0]?.id ?? null);
  }, [pages]);

  const handleConversationClick = (id: string) => {
    if (id === currentId) return;
    const sp = new URLSearchParams(searchParams.toString());
    router.push(`/chat/${id}${sp.toString() ? `?${sp.toString()}` : ""}`);
  };

  // Optional error toast
  useEffect(() => {
    if (error) {
      const msg = error instanceof Error ? `: ${error.message}` : "";
      toast.error(`Failed to load conversations${msg}`);
    }
  }, [error]);

  return (
    <>
      <EditConversationTitleDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        conversationId={editId!}
        currentTitle={editTitle}
        onDone={async (newTitle) => {
          toast.success(`Title updated to "${newTitle}"`);
          await forceSidebarUpdate();
        }}
      />

      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title="Delete Conversation?"
        description="This cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={handleDelete}
        loading={deleteLoading}
      />

      <SidebarView
        categories={categories}
        currentId={currentId}
        isNewActive={isNewActive}
        isTrainActive={false} // value ignored by SidebarView’s own visibility logic
        isAccountActive={false} // value ignored by SidebarView’s own visibility logic
        isOrderActive={isOrderActive}
        hoveredId={hoveredId}
        onHover={setHoveredId}
        onConversationClick={handleConversationClick}
        onOpenEdit={openEdit}
        onOpenDelete={openDelete}
        loadMoreRef={loadMoreRef}
        isLoadingMore={!!isLoadingMore || !!isInitialLoad}
      />
    </>
  );
}

/* Make latest-id getter available to other modules */
let _getLatest: () => string | null = () => null;
export function registerLatestGetter(fn: () => string | null) {
  _getLatest = fn;
}
export function getLatestConversationId() {
  return _getLatest();
}
