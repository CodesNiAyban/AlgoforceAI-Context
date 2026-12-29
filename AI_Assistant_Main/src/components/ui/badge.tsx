// components/ui/badge.tsx
"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-primary hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        outline:
          "border-transparent text-foreground hover:bg-accent hover:text-accent-foreground",
        type: "",
      },
      color: {
        blue: "border-transparent bg-blue-900 text-white hover:bg-blue-600",
        teal: "border-transparent bg-teal-900 text-white hover:bg-teal-600",
        green: "border-transparent bg-green-900 text-white hover:bg-green-600",
        purple:
          "border-transparent bg-purple-700 text-white hover:bg-purple-600",
        pink: "border-transparent bg-pink-700 text-white hover:bg-pink-600",
        orange:
          "border-transparent bg-orange-500 text-white hover:bg-orange-600",
        yellow:
          "border-transparent bg-yellow-400 text-primary-foreground hover:bg-yellow-500",
        gray: "border-transparent bg-gray-500 text-white hover:bg-gray-600",
        red: "border-transparent bg-red-700 text-white hover:bg-red-600",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  // drop the native HTML `color?: string`
  extends Omit<React.ComponentProps<"span">, "color">,
    VariantProps<typeof badgeVariants> {
  asChild?: boolean;
}

export function Badge({
  className,
  variant,
  color,
  asChild = false,
  ...props
}: BadgeProps) {
  const Comp = asChild ? Slot : "span";
  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant, color }), className)}
      {...props}
    />
  );
}
