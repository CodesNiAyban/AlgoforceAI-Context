/* ------------------------------------------------------------------
   TrainingColumns.tsx  ·  TanStack column definitions (refined UI)
------------------------------------------------------------------- */

'use client'

import * as React from 'react'
import {
  ArrowUpDown,
  Edit2,
  Eye,
  EllipsisVertical,
  Trash2,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge, badgeVariants } from '@/components/ui/badge'
import QuillViewer from '@/components/QuillViewer'

import { createColumnHelper, type Column } from '@tanstack/react-table'
import type { VariantProps } from 'class-variance-authority'
import type { Training, TrainingType } from '@prisma/client'

/* ---------- colour helpers ---------- */
type BadgeColor = VariantProps<typeof badgeVariants>['color']
const PALETTE: BadgeColor[] = [
  'blue',
  'teal',
  'green',
  'purple',
  'pink',
  'orange',
  'yellow',
  'gray',
]
const typeColor: Record<TrainingType, BadgeColor> = {
  Binance: 'yellow',
  Dashboard: 'blue',
  Redis: PALETTE[1],
  Instruction: PALETTE[2],
  Image: PALETTE[4],
  None: PALETTE[3],
}

const helper = createColumnHelper<Training>()

/* ---------- shared header maker ---------- */
function sortHeader<T>(
  col: Column<Training, T>,
  label: string,
): React.ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="flex items-center gap-1 text-sm"
          onClick={() => col.toggleSorting(col.getIsSorted() === 'asc')}
        >
          {label}
          <ArrowUpDown size={14} />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="text-sm">{`Sort by ${label}`}</TooltipContent>
    </Tooltip>
  )
}

/* ------------------------------------------------------------------
   Column factory
------------------------------------------------------------------- */
export function getTrainingColumns(
  onEdit: (t: Training) => void,
  onDelete: (id: string) => void,
  onView: (t: Training) => void,
) {
  return [
    /* ── SELECT ───────────────────────────────────────────── */
    helper.display({
      id: 'select',
      header: ({ table }) => (
        <Checkbox
          className="text-sm"
          checked={
            table.getIsAllPageRowsSelected()
              ? true
              : table.getIsSomePageRowsSelected()
                ? 'indeterminate'
                : false
          }
          onCheckedChange={v => table.toggleAllPageRowsSelected(v === true)}
          aria-label="Select all rows"
        />
      ),
      cell: ({ row }) => (
        <div onClick={e => e.stopPropagation()}>
          <Checkbox
            className="text-sm"
            checked={row.getIsSelected()}
            onCheckedChange={v => row.toggleSelected(v === true)}
            aria-label="Select row"
          />
        </div>
      ),
      enableSorting: false,
    }),

    /* ── ID ──────────────────────────────────────────────── */
    helper.accessor('id', {
      header: ({ column }) => sortHeader(column, 'ID'),
      cell: info => <span className="text-sm">{info.getValue()}</span>,
    }),

    /* ── TYPE ────────────────────────────────────────────── */
    helper.accessor('type', {
      header: ({ column }) => sortHeader(column, 'Type'),
      cell: info => {
        const val = info.getValue<TrainingType>()
        return (
          <Badge
            color={typeColor[val]}
            className="capitalize text-sm"
          >
            {val}
          </Badge>
        )
      },
      /* simple multi-select filter support */
      filterFn: (row, id, val) =>
        !(val as string[]).length ||
        (val as string[]).includes(row.getValue(id)),
    }),

    /* ── USER INPUT ─────────────────────────────────────── */
    helper.accessor('question', {
      header: ({ column }) => sortHeader(column, 'User Input'),
      cell: info => (
        <span className="line-clamp-3 whitespace-pre-line text-sm font-medium">
          {info.getValue()}
        </span>
      ),
    }),

    /* ── INSTRUCTION (answer) ───────────────────────────── */
    helper.accessor('answer', {
      header: ({ column }) => sortHeader(column, 'Assistant Instruction'),
      cell: info => (
        <div className="max-h-[9rem] overflow-hidden rounded-lg text-sm">
          <QuillViewer
            value={`${(info.getValue() ?? '')
              .substring(0, 400)
              .replace(/ +[^ ]*$/, '')} ...`}
          />
        </div>
      ),
    }),

    /* ── CREATED / UPDATED ──────────────────────────────── */
    helper.accessor('createdAt', {
      header: ({ column }) => sortHeader(column, 'Created'),
      cell: info => (
        <span className="text-sm">
          {info.getValue<Date>()?.toLocaleString()}
        </span>
      ),
    }),
    helper.accessor('updatedAt', {
      header: ({ column }) => sortHeader(column, 'Updated'),
      cell: info => (
        <span className="text-sm">
          {info.getValue<Date>()?.toLocaleString()}
        </span>
      ),
    }),

    /* ── ACTIONS ────────────────────────────────────────── */
    helper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const t = row.original
        return (
          <div onClick={e => e.stopPropagation()}>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="text-sm">
                      <EllipsisVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent className="text-sm">
                  Show actions
                </TooltipContent>
              </Tooltip>

              <DropdownMenuContent align="start" className="w-36 text-sm">
                <DropdownMenuItem onSelect={() => onView(t)}>
                  <Eye className="mr-2 h-4 w-4" /> View
                </DropdownMenuItem>

                <DropdownMenuItem onSelect={() => onEdit(t)}>
                  <Edit2 className="mr-2 h-4 w-4" /> Edit
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem
                  className="text-destructive"
                  onSelect={() => onDelete(t.id)}
                >
                  <Trash2 className="mr-2 h-4 w-4" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
      enableSorting: false,
    }),
  ]
}
