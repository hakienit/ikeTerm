import { useRef, useState } from "react";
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
  // The old name is selected when the field first gets the focus, so typing replaces it. The focus can leave and come back a moment later
  // (the menu that opened this dialog hands it back, and the dialog's focus trap takes it again and selects the whole field). That second
  // selection, once the user has typed, would take what was typed and the next key would replace it: it is undone at once.
  const typed = useRef(false);
  const focusedAt = useRef(0);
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
        <Input
          id="tab-name"
          autoFocus
          onFocus={(e) => {
            focusedAt.current = performance.now();
            if (!typed.current) e.currentTarget.select();
          }}
          onSelect={(e) => {
            const f = e.currentTarget;
            if (typed.current && performance.now() - focusedAt.current < 100 && f.selectionStart === 0 && f.selectionEnd === f.value.length)
              f.setSelectionRange(f.value.length, f.value.length);
          }}
          value={name}
          onChange={(e) => {
            typed.current = true;
            setName(e.target.value);
          }}
        />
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
