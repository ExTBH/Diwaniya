/**
 * Tiny shared open-state for the Create bottom sheet so the center FAB (in the nav)
 * and the CreateSheet (rendered in the shell layout) coordinate without prop-drilling.
 * Built in a Solid root; side-effect-free at import.
 */
import { createRoot, createSignal } from 'solid-js';

const store = createRoot(() => {
  const [open, setOpen] = createSignal(false);
  return {
    isOpen: open,
    open: (): void => {
      setOpen(true);
    },
    close: (): void => {
      setOpen(false);
    },
    setOpen,
  };
});

export const createSheet = store;
