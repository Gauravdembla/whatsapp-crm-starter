"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";

/** A password field with a button that shows what has been typed. */
export function PasswordInput({ className, what = "password", ...props }: Omit<React.ComponentProps<"input">, "type"> & { what?: string }) {
  const [visible, setVisible] = React.useState(false);
  const Icon = visible ? EyeOff : Eye;
  const label = `${visible ? "Hide" : "Show"} ${what}`;
  return (
    <div className="relative">
      <Input type={visible ? "text" : "password"} className={cn("pr-9", className)} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={label}
        aria-controls={props.id}
        aria-pressed={visible}
        title={label}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-r-lg"
      >
        <Icon className="size-4" aria-hidden />
      </button>
    </div>
  );
}
