import { useState } from "react";
import { DesignSystemPage } from "@/components/design-system/DesignSystemPage";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";

/** The Settings entry to the design system: the page itself covers the whole window. */
export function DesignSystemSection() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="w-fit" onClick={() => setOpen(true)}>
        {tr("Mở Design system")}
      </Button>
      {open && <DesignSystemPage onClose={() => setOpen(false)} />}
    </>
  );
}
