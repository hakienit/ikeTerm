import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Tab } from "@/types";
import { tr } from "@/lib/i18n";

type Props = {
  /** The tab to rename, with its display name in `title`. Null closes the dialog. */
  tab: Tab | null;
  onClose: () => void;
  /** An empty name goes back to the automatic one. */
  onRename: (id: string, name: string) => void;
};

/** Gives a tab a name of the user's own. Clear the field to return to the automatic name. */
export function RenameDialog({ tab, onClose, onRename }: Props) {
  return (
    <Dialog open={tab !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{tab && <Form key={tab.id} tab={tab} onClose={onClose} onRename={onRename} />}</DialogContent>
    </Dialog>
  );
}

function Form({ tab, onClose, onRename }: { tab: Tab; onClose: () => void; onRename: Props["onRename"] }) {
  const [name, setName] = useState(tab.name ?? tab.title);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onRename(tab.id, name.trim());
        onClose();
      }}
    >
      <DialogHeader>
        <DialogTitle>{tr("Đổi tên tab")}</DialogTitle>
        <DialogDescription>{tr("Tab Claude tự lấy tên theo task, tab Shell theo thư mục và lệnh đang chạy.")}</DialogDescription>
      </DialogHeader>
      <Field className="my-4">
        <FieldLabel htmlFor="tab-name">{tr("Tên tab")}</FieldLabel>
        <Input id="tab-name" autoFocus onFocus={(e) => e.currentTarget.select()} value={name} onChange={(e) => setName(e.target.value)} />
        <FieldDescription>{tr("Để trống để quay lại tên tự động.")}</FieldDescription>
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {tr("Hủy")}
        </Button>
        <Button type="submit">{tr("Lưu")}</Button>
      </DialogFooter>
    </form>
  );
}
