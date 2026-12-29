import * as React from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";

export interface ChatBubbleCardProps extends React.ComponentProps<typeof Card> {
  from: "user" | "assistant";
  children: React.ReactNode;
}

/**
 * Responsive chat bubble with strict max dimensions and scrollable content.
 */
export function ChatBubbleCard({
  from,
  className,
  children,
  ...props
}: ChatBubbleCardProps) {
  const base =
    "relative rounded-2xl shadow-lg p-3 sm:p-3 text-base " +
    "w-fit max-w-[90vw] sm:max-w-[800px] h-auto border";


  const color =
    from === "user"
      ? "bg-primary text-secondary border-primary"
      : "bg-secondary text-primary border-secondary";

  return (
    <Card className={cn(base, color, className)} {...props}>
      <CardContent className="p-0 text-inherit">
        <div
          className={cn(
            "max-h-[150vh] max-w-[90vw] sm:max-w-[950px]",
            "overflow-auto break-words whitespace-pre-wrap",
          )}
        >
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
