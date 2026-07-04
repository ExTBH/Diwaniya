/**
 * Shared open-state for the LogSpendingSheet so the global Create flow (the FAB's
 * "سجّل مصروف" action, rendered in the shell) and any screen can open the same
 * sheet without prop-drilling. Built in a Solid root; side-effect-free at import.
 *
 * The Spending screen owns its own local sheet instance (so it can refetch its
 * resources on log); this store powers the shell-level instance for the FAB path.
 */
import { createRoot, createSignal } from 'solid-js';

const store = createRoot(() => {
  const [open, setOpen] = createSignal(false);
  // Bumped whenever spending changes (e.g. a log from the shell FAB). Screens
  // include this in their createResource source so they refetch on cross-screen
  // changes instead of going stale.
  const [version, setVersion] = createSignal(0);
  return {
    isOpen: open,
    open: (): void => {
      setOpen(true);
    },
    close: (): void => {
      setOpen(false);
    },
    setOpen,
    /** Reactive change counter — read it inside a resource source to auto-refetch. */
    version,
    /** Signal that spending changed, so subscribed screens refetch. */
    notifyChanged: (): void => {
      setVersion((v) => v + 1);
    },
  };
});

export const logSpendingSheet = store;
