// app/(playground)/users/components/table/UserColumns.tsx
"use client";

import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createColumnHelper,
  type Column,
  type ColumnDef,
} from "@tanstack/react-table";
import type { AdminUser } from "../UsersPageClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ArrowUpDown,
  Copy,
  EllipsisVertical,
  ExternalLink,
  LogIn,
  MessageSquare,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

export type ShowDetailsFn = (user: AdminUser) => void;

export function DateCell({ value }: { value?: string | Date | null }) {
  return (
    <span className="text-xs">
      {value ? new Date(value).toLocaleString() : "—"}
    </span>
  );
}

const h = createColumnHelper<AdminUser>();

function sortable(label: string, column: Column<AdminUser, unknown>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="flex cursor-pointer items-center gap-1"
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          {label}
          <ArrowUpDown size={14} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Sort by {label}</TooltipContent>
    </Tooltip>
  );
}

// ⬇️ new signature includes onShowDetails
export function getUserColumns(
  onRemoveRow: (id: string) => void,
  onShowDetails: ShowDetailsFn,
) {
  return [
    // Avatar + display name (click to open details)
    h.display({
      id: "user",
      header: () => <span>User</span>,
      enableSorting: false,
      cell: ({ row }) => {
        const u = row.original;
        const name =
          u.username ||
          [u.firstName ?? "", u.lastName ?? ""].join(" ").trim() ||
          u.email ||
          u.id;
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onShowDetails(u);
            }}
            className="flex items-center gap-2 text-left hover:opacity-90 focus:outline-none"
            title="View details"
          >
            {u.imageUrl ? (
              <Image
                src={u.imageUrl}
                alt={name}
                width={24}
                height={24}
                className="rounded-full"
              />
            ) : (
              <div className="bg-muted h-6 w-6 rounded-full" />
            )}
            <span className="max-w-[180px] truncate text-sm font-medium">
              {name}
            </span>
          </button>
        );
      },
    }),

    // First / Last
    h.accessor("firstName", {
      header: ({ column }) => sortable("First Name", column),
      cell: (info) => <span className="text-xs">{info.getValue() ?? "—"}</span>,
    }),
    h.accessor("lastName", {
      header: ({ column }) => sortable("Last Name", column),
      cell: (info) => <span className="text-xs">{info.getValue() ?? "—"}</span>,
    }),

    // Email
    h.accessor("email", {
      header: ({ column }) => sortable("E-mail", column),
      cell: (info) => (
        <span className="text-muted-foreground text-xs">
          {info.getValue() ?? "—"}
        </span>
      ),
    }),

    // Role
    h.accessor("role", {
      header: ({ column }) => sortable("Role", column),
      cell: (info) => (
        <Badge variant="outline" className="uppercase">
          {info.getValue() || "user"}
        </Badge>
      ),
    }),

    // Dates
    h.accessor("lastOrderAt", {
      header: ({ column }) => sortable("Last Order", column),
      cell: (v) => <DateCell value={v.getValue()} />,
    }),
    h.accessor("lastActiveAt", {
      header: ({ column }) => sortable("Last Active", column),
      cell: (v) => <DateCell value={v.getValue()} />,
    }),
    h.accessor("syncedAt", {
      header: ({ column }) => sortable("Synced", column),
      cell: (v) => <DateCell value={v.getValue()} />,
    }),

    // Actions
    h.display({
      id: "actions",
      enableSorting: false,
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => (
        <ActionsCell
          user={row.original}
          onRemove={onRemoveRow}
          onShowDetails={onShowDetails} // ⬅️ pass through
        />
      ),
    }),
  ] as ColumnDef<AdminUser, unknown>[];
}

/* Row-actions */
function ActionsCell({
  user,
  onRemove,
  onShowDetails,
}: {
  user: AdminUser;
  onRemove: (id: string) => void;
  onShowDetails: ShowDetailsFn;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const model = searchParams.get("model") ?? "gpt-4.1";

  const copy = (label: string, val?: string | null) => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    toast(`${label} copied`);
  };

  const jump = (path: string) => {
    const qp = new URLSearchParams();
    qp.set("userId", user.id);
    qp.set("model", model);
    qp.set("from", "users");
    router.push(`${path}?${qp.toString()}`);
  };

  const canDelete = (user.role ?? "user").toLowerCase() !== "admin";

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Actions">
            <EllipsisVertical className="h-5 w-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {canDelete && (
            <>
              <DropdownMenuItem onSelect={() => jump("/")}>
                <LogIn className="mr-2 h-4 w-4" /> Impersonate
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => jump("/orders")}>
                <ExternalLink className="mr-2 h-4 w-4" /> View Orders
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => jump("/new")}>
                <MessageSquare className="mr-2 h-4 w-4" /> Start Chat
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}

          {/* ⬇️ open the dialog */}
          <DropdownMenuItem onSelect={() => onShowDetails(user)}>
            <ExternalLink className="mr-2 h-4 w-4" /> View Details
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem onSelect={() => copy("User ID", user.id)}>
            <Copy className="mr-2 h-4 w-4" /> Copy ID
          </DropdownMenuItem>
          {user.clerkId && (
            <DropdownMenuItem onSelect={() => copy("Clerk ID", user.clerkId!)}>
              <Copy className="mr-2 h-4 w-4" /> Copy Clerk ID
            </DropdownMenuItem>
          )}
          {user.email && (
            <DropdownMenuItem onSelect={() => copy("Email", user.email!)}>
              <Copy className="mr-2 h-4 w-4" /> Copy Email
            </DropdownMenuItem>
          )}

          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:bg-destructive/10"
                onSelect={() => onRemove(user.id)}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
