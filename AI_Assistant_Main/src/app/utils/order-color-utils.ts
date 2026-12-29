// order-color-utils.ts · Utilities for Platform badge colors

import type { Platform } from "@prisma/client";
import type { VariantProps } from "class-variance-authority";
import { badgeVariants } from "@/components/ui/badge";

/* ───────────────────────────────────────────────────────────
   PUBLIC: all Platform enum values for iteration
────────────────────────────────────────────────────────── */
export const ALL_PLATFORMS: Platform[] = ["Binance", "Redis", "Binance_Redis"];

/* shadcn badge-variant palette */
type BadgeColor = Exclude<
  VariantProps<typeof badgeVariants>["color"],
  null | undefined
>;

/* colour mapping for platforms */
const COLOR_MAP: Record<Platform, BadgeColor> = {
  Binance: "yellow",
  Redis: "blue",
  Binance_Redis: "green",
};

const FALLBACK: BadgeColor = "gray";

/**
 * Get the shadcn badge color for a given Platform
 */
export const getColorForPlatform = (p: Platform): BadgeColor =>
  COLOR_MAP[p] ?? FALLBACK;
