// app/utils/error-color-utils.ts
import type { VariantProps } from "class-variance-authority";
import { badgeVariants } from "@/components/ui/badge";

/** Severities + Categories used by the error logs feature. */
export type Severity = "info" | "warn" | "error" | "crit";
export type Category = "aws" | "mismatch" | "other";

export const ALL_SEVERITIES: Severity[] = ["info", "warn", "error", "crit"];
export const ALL_CATEGORIES: Category[] = ["aws", "mismatch", "other"];

type BadgeColor = Exclude<
  VariantProps<typeof badgeVariants>["color"],
  null | undefined
>;

export function getColorForSeverity(sev: Severity): BadgeColor {
  switch (sev) {
    case "info":
      return "green";
    case "warn":
      return "yellow";
    case "error":
      return "orange";
    case "crit":
      return "red";
    default:
      return "gray";
  }
}

export function getColorForCategory(cat: Category): BadgeColor {
  switch (cat) {
    case "aws":
      return "purple";
    case "mismatch":
      return "blue";
    case "other":
      return "gray";
    default:
      return "gray";
  }
}
