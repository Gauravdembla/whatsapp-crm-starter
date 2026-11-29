"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

interface SwitchFieldProps {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * A switch with a caption beside it, as used by the list toolbars ("Show revoked",
 * "Include archived", …).
 *
 * `Switch` renders a `<button role="switch">`, and a `<button>` is not a labelable
 * element — so `<Label htmlFor>` alone left these controls with no accessible name
 * and no clickable caption. `aria-labelledby` names the switch and the caption
 * forwards its own clicks.
 */
export function SwitchField({ id, label, checked, onCheckedChange, disabled, className }: SwitchFieldProps) {
  const labelId = `${id}-label`;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-labelledby={labelId} />
      <Label
        id={labelId}
        onClick={() => {
          if (!disabled) onCheckedChange(!checked);
        }}
        className={cn("text-sm font-normal text-muted-foreground", !disabled && "cursor-pointer")}
      >
        {label}
      </Label>
    </div>
  );
}
