import { Card as Surface } from "@/components/ui/card";
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The search text; a row that does not match it is not drawn. */
export const Query = createContext("");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

/**
 * One setting: title and description on the left, the control on the right, or under them when `stacked`.
 * `htmlFor` ties the title to a single control so it names it.
 */
export function SettingRow({
  title,
  description,
  htmlFor,
  keywords = "",
  stacked,
  children,
}: {
  title: string;
  description?: ReactNode;
  htmlFor?: string;
  keywords?: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  const query = useContext(Query);
  if (query && !fold(`${title} ${typeof description === "string" ? description : ""} ${keywords}`).includes(fold(query))) return null;
  const Title = htmlFor ? "label" : "span";
  return (
    <div data-setting-row className={cn("flex gap-x-6 gap-y-3 px-4 py-3.5", stacked ? "flex-col" : "items-center justify-between")}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Title htmlFor={htmlFor} className="text-sm font-medium">
          {title}
        </Title>
        {description && <div className="text-xs leading-relaxed text-muted-foreground">{description}</div>}
      </div>
      <div className={cn("min-w-0", !stacked && "shrink-0")}>{children}</div>
    </div>
  );
}

/** A group of rows in one bordered box, with an optional status at the end of its title. Hidden when search leaves it empty. */
export function Card({ title, status, children }: { title?: string; status?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 [&:not(:has([data-setting-row]))]:hidden">
      {title && (
        <div className="flex items-center gap-2 px-1">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
          {status}
        </div>
      )}
      <Surface className="divide-y">{children}</Surface>
    </div>
  );
}
