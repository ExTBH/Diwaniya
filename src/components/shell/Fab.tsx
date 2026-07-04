/**
 * Fab — the center create button (design-system `fab`): 54px circle, maroon bg,
 * gold plus glyph, raised -26px to overlap the bottom nav, 3px solid bg border,
 * fab elevation. Opens the Create bottom sheet via the shared createSheet store.
 */
import { Plus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { createSheet } from './createSheet.store';

export const Fab: Component = () => {
  return (
    <button
      type="button"
      aria-label="إضافة"
      onClick={() => createSheet.open()}
      class="bg-maroon text-gold-bright -mt-[26px] inline-flex items-center justify-center rounded-full transition-transform active:scale-95"
      style={{
        width: '54px',
        height: '54px',
        border: '3px solid var(--bg)',
        'box-shadow': '0 8px 20px var(--shadow)',
        'font-size': '26px',
      }}
    >
      <Plus size="1em" />
    </button>
  );
};
