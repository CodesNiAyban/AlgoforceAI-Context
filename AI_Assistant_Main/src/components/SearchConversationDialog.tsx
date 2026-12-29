// ================================================================
// components/SearchConversationDialog.tsx
// Recents, inline highlights, id hits, bottom-only skeletons
// Impersonation-aware via ?userId=...
// ================================================================

"use client";

import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { format, isToday, isYesterday } from "date-fns";
import debounce from "lodash.debounce";
import {
  Bot,
  Loader2,
  MessagesSquare,
  Search as SearchIcon,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import React, {
  ComponentPropsWithoutRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
import { useAuth } from "@clerk/nextjs";

/* ---------------------------------------------------------------------------
 * Types
 * ------------------------------------------------------------------------- */
type MessagePreview = { content: string };

export interface SearchResult {
  id: string;
  title?: string | null;
  model?: string | null;
  messages?: MessagePreview[];
  messageId?: string | null; // for ?msg
  type: "conversation" | "chat";
  conversationId?: string;
  updatedAt: string;
  ownerId?: string | null; // who owns the hit (for admin all-users mode)
}

interface PageData {
  items: SearchResult[];
  nextCursor?: string | null;
}

/* ---------------------------------------------------------------------------
 * Constants & helpers
 * ------------------------------------------------------------------------- */
const MAX_RECENTS = 10;
const RECENTS_FETCH_LIMIT = 32;
const SEARCH_PAGE_LIMIT = 25;
const SNIPPET_CTX = 28;

const fetchJson = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.statusText);
  return res.json();
};

const dedupeByKey = (items: SearchResult[]) => {
  const seen = new Set<string>();
  return items.filter((c) => {
    const preview = (c.messages ?? []).map((m) => m.content).join(" ");
    const key = `${c.title ?? ""}|${preview}|${c.ownerId ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const escapeRegex = (q: string) => q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const highlight = (txt: string, q: string) =>
  !q
    ? txt
    : txt.split(new RegExp(`(${escapeRegex(q)})`, "gi")).map((p, i) =>
        new RegExp(escapeRegex(q), "i").test(p) ? (
          <span
            key={i}
            className="inline rounded-sm bg-yellow-400/25 px-[1px] font-medium text-yellow-900 dark:bg-yellow-300/20 dark:text-yellow-100"
          >
            {p}
          </span>
        ) : (
          p
        ),
      );

const buildSnippet = (txt: string, q: string) => {
  if (!txt) return "";
  if (!q) return txt.slice(0, SNIPPET_CTX * 2);
  const idx = txt.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return txt.slice(0, SNIPPET_CTX * 2);
  const s = Math.max(idx - SNIPPET_CTX, 0);
  const e = Math.min(idx + q.length + SNIPPET_CTX, txt.length);
  return `${s > 0 ? "…" : ""}${txt.slice(s, e)}${e < txt.length ? "…" : ""}`;
};

const dateLabel = (iso: string) => {
  const d = new Date(iso);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMM d yyyy");
};

const truncate = (s: string, n = 12) =>
  s.length <= n ? s : `${s.slice(0, n)}…`;

/* ---------------------------------------------------------------------------
 * Owner badge (username → fallback to ID)
 * ------------------------------------------------------------------------- */
function OwnerBadge({
  ownerId,
  show,
}: {
  ownerId?: string | null;
  show: boolean;
}) {
  const initial = ownerId ? truncate(ownerId) : "";
  const { data } = useSWR(
    show && ownerId
      ? `/api/user-info?uid=${encodeURIComponent(ownerId)}`
      : null,
    fetchJson<{ username?: string; email?: string; imageUrl?: string }>,
    { revalidateOnFocus: false },
  );

  const label =
    (data?.username && String(data.username)) ||
    (data?.email && String(data.email)) ||
    initial;

  if (!show || !ownerId) return null;

  return (
    <span
      title={label}
      className="ml-2 max-w-[200px] truncate rounded-md border px-2 py-0.5 text-xs font-medium"
    >
      {label}
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * Row & Skeleton
 * ------------------------------------------------------------------------- */
interface RowProps {
  hit: SearchResult;
  preview: string;
  query: string;
  showOwner: boolean;
  onSelect: (cid: string, model?: string | null, mid?: string | null) => void;
}

const Row: React.FC<RowProps> = React.memo(
  ({ hit, preview, query, showOwner, onSelect }) => {
    const Icon = hit.type === "conversation" ? MessagesSquare : Bot;
    return (
      <CommandItem
        onSelect={() =>
          onSelect(hit.conversationId ?? hit.id, hit.model, hit.messageId)
        }
        className="hover:bg-accent/5 focus:bg-accent/10 flex cursor-pointer flex-col items-start gap-1 rounded px-4 py-3 transition-colors"
      >
        <span className="flex w-full items-center gap-2 truncate leading-snug font-medium">
          <Icon className="text-muted-foreground h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">
            {highlight(hit.title ?? `Chat ${hit.id.slice(-6)}`, query)}
          </span>
          <OwnerBadge ownerId={hit.ownerId} show={showOwner} />
        </span>
        <span className="text-muted-foreground line-clamp-1 w-full truncate text-sm leading-relaxed">
          {highlight(buildSnippet(preview, query), query)}
        </span>
      </CommandItem>
    );
  },
);
Row.displayName = "Row";

const RowSkeleton = () => (
  <div className="flex flex-col items-start gap-1 rounded px-4 py-3">
    <div className="flex w-full items-center gap-2">
      <Skeleton className="h-4 w-4 shrink-0 rounded" />
      <Skeleton className="h-4 flex-1 rounded" />
    </div>
    <Skeleton className="h-4 w-3/4 rounded" />
  </div>
);

/* ---------------------------------------------------------------------------
 * Dialog component
 * ------------------------------------------------------------------------- */
export function SearchConversationDialog(
  props: Omit<ComponentPropsWithoutRef<"button">, "children">,
) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLoaded, userId: currentUserId, sessionClaims } = useAuth();

  const urlModel = searchParams.get("model") ?? undefined;
  const urlUserId = searchParams.get("userId") ?? undefined; // impersonation context if present

  // role
  const isAdmin =
    isLoaded &&
    typeof (sessionClaims as { role?: unknown } | null | undefined)?.role ===
      "string" &&
    ((sessionClaims as { role?: string } | null | undefined)?.role ?? "")
      .toLowerCase()
      .trim() === "admin";

  const impersonating =
    isAdmin && !!urlUserId && !!currentUserId && urlUserId !== currentUserId;

  // Admin not impersonating → show owner badges.
  const showOwner = isAdmin && !impersonating;

  const [open, setOpen] = useState(false);
  const [rawQuery, setRaw] = useState("");
  const [query, setQuery] = useState("");

  /* debounce raw input → query */
  const debounced = useMemo(
    () => debounce((v: string) => setQuery(v.trim()), 300),
    [],
  );
  useEffect(() => () => debounced.cancel(), [debounced]);

  const onInput = (v: string) => {
    setRaw(v);
    debounced(v);
  };

  /* SWR search (impersonation-aware) */
  const getKey = useCallback(
    (page: number, prev: PageData | null) => {
      if (!query) return null;
      if (prev && !prev.nextCursor) return null;

      const qp = new URLSearchParams();
      qp.set("q", query);
      qp.set("limit", String(SEARCH_PAGE_LIMIT));
      if (prev?.nextCursor) qp.set("cursor", prev.nextCursor);
      if (urlUserId) qp.set("userId", urlUserId); // search only that user when impersonating

      return `/api/conversations/search?${qp.toString()}`;
    },
    [query, urlUserId],
  );

  const {
    data: pages,
    setSize,
    isValidating: searching,
    error,
  } = useSWRInfinite<PageData>(getKey, fetchJson, { keepPreviousData: true });

  const initialLoading = searching && (pages?.length ?? 0) === 0;

  const results = useMemo(
    () => dedupeByKey(pages?.flatMap((p) => p.items) ?? []),
    [pages],
  );

  const groupedResults = useMemo(() => {
    const map = new Map<string, SearchResult[]>();
    results.forEach((r) => {
      const lbl = dateLabel(r.updatedAt);
      if (!map.has(lbl)) map.set(lbl, []);
      map.get(lbl)!.push(r);
    });
    return Array.from(map.entries());
  }, [results]);

  /* recents (also impersonation-aware) */
  const { data: recentPages = [] } = useSWRInfinite<PageData>(() => {
    if (query) return null;
    const qp = new URLSearchParams();
    qp.set("limit", String(RECENTS_FETCH_LIMIT));
    if (urlUserId) qp.set("userId", urlUserId);
    return `/api/conversations?${qp.toString()}`;
  }, fetchJson);

  const recents = useMemo(() => {
    const all = dedupeByKey(recentPages.flatMap((p) => p.items) ?? []);
    return all
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      )
      .slice(0, MAX_RECENTS);
  }, [recentPages]);

  /* infinite scroll */
  const listRef = useRef<HTMLDivElement>(null);
  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el || searching) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
    if (nearBottom && pages && pages[pages.length - 1]?.nextCursor) {
      setSize((s) => s + 1);
    }
  }, [searching, pages, setSize]);

  /* selection */
  const handleSelect = (
    cid: string,
    model?: string | null,
    msgId?: string | null,
  ) => {
    if (searching) return;
    setOpen(false);
    setRaw("");
    setQuery("");

    const url = new URL(`/chat/${cid}`, window.location.origin);
    // Prefer the hit's model; fallback to current URL model
    const modelToUse = model ?? urlModel;
    if (modelToUse) url.searchParams.set("model", modelToUse);
    if (urlUserId) url.searchParams.set("userId", urlUserId); // preserve impersonation
    if (msgId) url.searchParams.set("msg", msgId);
    if (query) url.searchParams.set("q", query);

    const finalHref = `${url.pathname}${url.search}`;
    router.push(finalHref);
  };

  /* render */
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <SidebarMenuButton
          className={cn(
            "flex cursor-pointer items-center gap-2",
            props.className,
          )}
        >
          <SearchIcon className="h-6 w-6" /> Search Chats
        </SidebarMenuButton>
      </DialogTrigger>

      <DialogContent className="max-w-md p-4">
        <DialogHeader className="px-4 pt-4 pb-2">
          <DialogTitle>Search Conversations &amp; Chats</DialogTitle>
          <DialogDescription>
            Type a keyword, title, conversation-id or message-id.
          </DialogDescription>
        </DialogHeader>

        <Command shouldFilter={false} className="relative border-t">
          {searching && (
            <Loader2 className="text-muted-foreground absolute top-3 right-4 h-4 w-4 animate-spin" />
          )}

          <CommandInput
            autoFocus
            placeholder="Search by keyword or id…"
            value={rawQuery}
            onValueChange={onInput}
            className="placeholder:text-muted-foreground border-0 px-4 py-3"
          />

          <CommandList ref={listRef} onScroll={onScroll}>
            {/* recents */}
            {!query && !initialLoading && recents.length > 0 && (
              <CommandGroup heading="Recent Conversations">
                {recents.map((c) => (
                  <Row
                    key={`${c.id}|recent`}
                    hit={c}
                    preview={c.messages?.[0]?.content ?? ""}
                    query=""
                    showOwner={showOwner}
                    onSelect={handleSelect}
                  />
                ))}
              </CommandGroup>
            )}

            {/* search results */}
            {query &&
              !initialLoading &&
              groupedResults.map(([label, items]) => (
                <CommandGroup key={label} heading={label}>
                  {items.map((hit) => (
                    <Row
                      key={hit.id}
                      hit={hit}
                      preview={(hit.messages ?? [])
                        .map((m) => m.content)
                        .join(" ")}
                      query={query}
                      showOwner={showOwner}
                      onSelect={handleSelect}
                    />
                  ))}
                </CommandGroup>
              ))}

            {/* first-load skeletons */}
            {initialLoading && (
              <div role="status" className="animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <RowSkeleton key={i} />
                ))}
              </div>
            )}

            {/* incremental skeletons at bottom */}
            {searching && !initialLoading && (
              <div role="status" className="animate-pulse">
                {Array.from({ length: 3 }).map((_, i) => (
                  <RowSkeleton key={`inc-${i}`} />
                ))}
              </div>
            )}

            {/* no matches */}
            {query && !searching && results.length === 0 && !error && (
              <div className="text-muted-foreground flex flex-col items-center gap-2 py-8">
                <SearchIcon className="h-8 w-8 opacity-40" />
                <p className="text-sm">No matches for “{query}”</p>
              </div>
            )}

            {/* error */}
            {error && (
              <div className="text-destructive flex flex-col items-center gap-2 py-8">
                <p className="text-sm">Search failed – please try again.</p>
              </div>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
