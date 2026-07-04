/**
 * Shared open-state for the Location share sheet, so it can be opened from the
 * "more" hub (or anywhere) without prop-drilling. Side-effect-free at import.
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

export const locationSheet = store;
