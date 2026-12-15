import { useInput, usePaste } from "ink";
import { createContext, useContext, useState, type ReactNode } from "react";

const Help = createContext({ open: false, setOpen: (_open: boolean) => {} });

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Help.Provider value={{ open, setOpen }}>{children}</Help.Provider>;
}

export const useShortcutHelp = () => useContext(Help);

/** While the key guide is visible, its own input handler has the keyboard. */
export function useScreenInput(...[handle, options]: Parameters<typeof useInput>) {
  const { open } = useShortcutHelp();
  useInput(handle, { isActive: !open && options?.isActive !== false });
}

export function useScreenPaste(handle: Parameters<typeof usePaste>[0]) {
  const { open } = useShortcutHelp();
  usePaste(text => { if (!open) handle(text); });
}
