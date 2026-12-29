import { Loader2 } from "lucide-react";
import { Button } from "./button";
import type { ComponentProps } from "react";

type LoadingButtonProps = {
  loading: boolean;
} & ComponentProps<typeof Button>;

export default function LoadingButton({
  children,
  loading,
  ...props
}: LoadingButtonProps) {
  return (
    <Button {...props} disabled={props.disabled || loading}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {!loading &&children}
    </Button>
  );
}
