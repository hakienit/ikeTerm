import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Radix Select keeps "" for "nothing picked", so an empty option travels under this value. */
const EMPTY = "__empty__";

/**
 * The design system's Select for a plain list of choices: `[value, label]` pairs, one of which may be "" (all, none). The
 * trigger carries the accessible name; the list opens in a popover like every other menu of the app.
 */
export function PickSelect({
  value,
  onChange,
  options,
  label,
  placeholder,
  disabled,
  className,
  size = "sm",
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: "xs" | "sm" | "default" | "lg";
}) {
  return (
    <Select value={value === "" ? EMPTY : value} onValueChange={(v) => onChange(v === EMPTY ? "" : v)} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        size={size}
        className={cn("w-full min-w-0 overflow-hidden text-xs *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate", className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" size={size} className="max-h-72">
        {options.map(([v, l]) => (
          <SelectItem key={v || EMPTY} value={v === "" ? EMPTY : v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
