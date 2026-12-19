import { type RefObject, useCallback, useEffect, useRef } from "react";

export function useNativeDialog(
  open: boolean,
  onRequestClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
): {
  readonly dialogRef: RefObject<HTMLDialogElement | null>;
  readonly handleClose: () => void;
} {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
        initialFocusRef?.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  const handleClose = useCallback(() => {
    if (dialogRef.current !== null) {
      dialogRef.current.returnValue = "";
    }
    onRequestCloseRef.current();
  }, []);

  return { dialogRef, handleClose };
}
