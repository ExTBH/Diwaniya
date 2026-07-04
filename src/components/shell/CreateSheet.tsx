/**
 * CreateSheet — the FAB's bottom sheet (design-system: fab.action → create menu).
 * Lists the create actions as ListRows with branded IconTiles. Open state is the
 * shared `createSheet` store so the FAB and this sheet coordinate.
 *
 * "سجّل مصروف" opens the log-spending sheet in place (القايد only). The other three
 * deep-link into their feature screen with `?create=1`, which opens that screen's
 * create sheet on arrival — so the FAB lands straight on the chosen flow.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Wallet, Vote, MessageSquarePlus, PartyPopper } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, Suspense, createMemo, lazy } from 'solid-js';
import { IconTile, ListRow, Sheet } from '~/components/ui';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { useAuth } from '~/lib/auth';
import { createSheet } from './createSheet.store';

// The spending feature chunk is pulled in only once the log sheet is opened.
const LogSpendingSheet = lazy(() =>
  import('~/features/spending/components/LogSpendingSheet').then((m) => ({
    default: m.LogSpendingSheet,
  })),
);

interface CreateAction {
  ar: string;
  hint: string;
  icon: LucideIcon;
  /** A route to navigate to, or the literal `'log-spending'` to open the log sheet in place. */
  to: string;
}

const ACTIONS: CreateAction[] = [
  { ar: 'سجّل مصروف', hint: 'صرفنا على شي؟ قيّده', icon: Wallet, to: 'log-spending' },
  { ar: 'تصويت', hint: 'خلّ الجماعة يقررون', icon: Vote, to: '/votes' },
  { ar: 'طلب', hint: 'تبي نشتري شي؟', icon: MessageSquarePlus, to: '/requests' },
  { ar: 'مناسبة', hint: 'نجتمع متى؟', icon: PartyPopper, to: '/events' },
];

export const CreateSheet: Component = () => {
  const navigate = useNavigate();
  const auth = useAuth();

  // "سجّل مصروف" logs a spending row → القايد only. Everyone keeps the rest.
  const actions = createMemo(() =>
    auth.isAdmin() ? ACTIONS : ACTIONS.filter((a) => a.to !== 'log-spending'),
  );

  const handle = (to: CreateAction['to']): void => {
    createSheet.close();
    if (to === 'log-spending') {
      logSpendingSheet.open();
      return;
    }
    // Open the target screen's create sheet on arrival.
    void navigate({ to, search: { create: true } });
  };

  return (
    <>
      <Sheet open={createSheet.isOpen()} onOpenChange={createSheet.setOpen} title="شو تبي تسوي؟">
        <div class="flex flex-col gap-[9px]">
          <For each={actions()}>
            {(action) => (
              <ListRow
                leading={<IconTile icon={action.icon} />}
                title={action.ar}
                subtitle={action.hint}
                onClick={() => handle(action.to)}
              />
            )}
          </For>
        </div>
      </Sheet>

      {/* Shell-level log-spending sheet, driven by the shared store so the FAB
          action can open it from anywhere. Mounted only once it's been opened. */}
      <Show when={logSpendingSheet.isOpen()}>
        <Suspense>
          <LogSpendingSheet
            open
            onOpenChange={logSpendingSheet.setOpen}
            onLogged={() => logSpendingSheet.notifyChanged()}
          />
        </Suspense>
      </Show>
    </>
  );
};
