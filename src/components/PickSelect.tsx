import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Radix Select keeps "" for "nothing picked", so an empty option travels under this value. */
const EMPTY = "__empty__";

/**
 * The design system's Select for a plain list of choices: `[value, label]` pairs, one of which may be "" (all, none). The
 * trigger carries the accessible name; the list opens in a popover like every other menu of the app. A third entry of a pair says why that
 * choice cannot be picked: it shows as a badge and the choice is off.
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
  options: readonly (readonly [string, string, string?])[];
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: "xs" | "sm" | "default" | "lg";
}) {
  const picked = options.find(([v]) => v === value);
  return (
    <Select value={value === "" && options.some(([v]) => v === "") ? EMPTY : value} onValueChange={(v) => onChange(v === EMPTY ? "" : v)} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        size={size}
        className={cn("w-full min-w-0 overflow-hidden text-xs *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate", className)}
      >
        {/* a picked choice that turned off shows its words only: the caller says why beside the field, where it is not cut short */}
        <SelectValue placeholder={placeholder}>{picked?.[2] ? picked[1] : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" size={size} className="max-h-72">
        {options.map(([v, l, off]) => (
          <SelectItem key={v || EMPTY} value={v === "" ? EMPTY : v} disabled={!!off}>
            {l}
            {off && <Badge variant="outline">{off}</Badge>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
