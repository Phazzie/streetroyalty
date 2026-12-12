import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/** A text field in the body face: the condensed display face makes 11201 read like II2OI. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-12 w-full rounded-md border-2 border-ink bg-sunk px-3 font-sans text-base text-fg outline-none placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ink",
        className,
      )}
      {...props}
    />
  );
}
