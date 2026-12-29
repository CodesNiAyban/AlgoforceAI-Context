import type { Strategy } from "@prisma/client";
import type { VariantProps } from "class-variance-authority";
import { badgeVariants } from "@/components/ui/badge";

/* ────────────────────────────────────────────────
   PUBLIC: every Strategy value (for iterating
   when you render filter badges, etc.)
────────────────────────────────────────────────── */
export const ALL_STRATEGIES: Strategy[] = ["Charm", "Janus", "Adem", "None"];

/* shadcn badge-variant palette */
type BadgeColor = Exclude<
  VariantProps<typeof badgeVariants>["color"],
  null | undefined
>;

/* colour mapping */
const COLOR_MAP: Record<Strategy, BadgeColor> = {
  Charm: "purple",
  Janus: "blue",
  Adem: "teal",
  None: "gray",
};

const FALLBACK: BadgeColor = "gray";

/* helper */
export const getColorForStrategy = (s: Strategy): BadgeColor =>
  COLOR_MAP[s] ?? FALLBACK;
