/**
 * Home data sections — "المناسبة الجاية" (the soonest upcoming event with inline
 * RSVP) and "آخر المصاريف" (the last few spending rows). Each owns its own
 * data resource + `<Section>` (skeleton + retry) and a "الكل" link to the full
 * screen. Empty states nudge toward the create flow.
 *
 * An RSVP from the hero refreshes the event record IN PLACE — the counts and the
 * avatar stack update where they are, so Home never blinks back to a skeleton
 * for a tap (see lib/data).
 *
 * Presentation reuses the feature primitives (NextEventHero, ListRow + category
 * icons); amounts/dates always route through lib/format.
 */
import { Link, useNavigate } from '@tanstack/solid-router';
import { CalendarHeart, ChevronLeft, Receipt } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo } from 'solid-js';
import { Button, Card, EmptyState, IconTile, ListRow, SkeletonCard } from '~/components/ui';
import { NextEventHero } from '~/features/events/components/NextEventHero';
import { fetchNextEvent } from '~/features/events/queries';
import { categoryIcon } from '~/features/spending/components/categoryIcon';
import { fetchSpending } from '~/features/spending/queries';
import { useAuth } from '~/lib/auth';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, formatDate } from '~/lib/format';

/** How many recent spending rows to surface on Home. */
const RECENT_SPENDING_LIMIT = 4;

/** Section heading with a "الكل" link to the full screen. */
const SectionHead: Component<{ title: string; to: string }> = (props) => (
  <div class="flex items-center justify-between">
    <h2 class="text-ink font-heading text-[18px] font-bold">{props.title}</h2>
    <Link to={props.to} class="text-maroon inline-flex items-center gap-0.5 text-[12px] font-bold">
      الكل
      <ChevronLeft size="14px" aria-hidden="true" />
    </Link>
  </div>
);

/** Compact retry surface when a Home section fails to load. */
const SectionRetry: Component<{ retry: () => void }> = (props) => (
  <Card>
    <EmptyState
      icon={Receipt}
      title="ما قدرنا نجيب البيانات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
          إعادة المحاولة
        </Button>
      }
    />
  </Card>
);

export const NextEventSection: Component = () => {
  const auth = useAuth();
  const navigate = useNavigate();

  const event = createRecordResource(
    () => auth.user()?.id ?? null,
    (id: string) => fetchNextEvent(id),
  );

  // RSVP roll-ups are server-derived, so a fetch is needed; it reconciles into
  // the record on screen rather than re-suspending the section.
  const refresh = (): Promise<void> => event.refresh();

  return (
    <section class="flex flex-col gap-2.5">
      <SectionHead title="المناسبة الجاية" to="/events" />
      <event.Section
        skeleton={<SkeletonCard lines={3} />}
        error={(retry) => <SectionRetry retry={retry} />}
      >
        <Show
          when={event.value()}
          fallback={
            <Card>
              <EmptyState
                icon={CalendarHeart}
                title="ما فيه مناسبات جاية"
                description="سوّ أول مناسبة وخبّر الجماعة 🎉"
                action={
                  <Button
                    variant="gold"
                    onClick={() => void navigate({ to: '/events', search: { create: true } })}
                  >
                    سوّ مناسبة
                  </Button>
                }
              />
            </Card>
          }
        >
          {(next) => (
            <NextEventHero
              event={next()}
              onOpen={() => void navigate({ to: '/events/$id', params: { id: next().id } })}
              onChanged={() => void refresh()}
            />
          )}
        </Show>
      </event.Section>
    </section>
  );
};

export const RecentSpendingSection: Component = () => {
  const spending = createListResource(() => fetchSpending());
  const recent = createMemo(() => spending.rows().slice(0, RECENT_SPENDING_LIMIT));

  return (
    <section class="flex flex-col gap-2.5">
      <SectionHead title="آخر المصاريف" to="/spending" />
      <spending.Section
        skeleton={<SkeletonCard lines={3} />}
        error={(retry) => <SectionRetry retry={retry} />}
      >
        <Show
          when={recent().length > 0}
          fallback={
            <Card>
              <EmptyState
                icon={Receipt}
                title="ما فيه مصاريف بعد"
                description="أول ما تصرفون على شي، بيبيّن آخر المصاريف هني 🤝"
              />
            </Card>
          }
        >
          <div class="flex flex-col gap-2.5">
            <For each={recent()}>
              {(row) => (
                <ListRow
                  leading={<IconTile icon={categoryIcon(row.category)} />}
                  title={row.title}
                  subtitle={
                    <>
                      <Show when={row.payer}>{(p) => <>{p().display_name} · </>}</Show>
                      {formatDate(new Date(row.spent_on))}
                    </>
                  }
                  trailing={
                    <span class="num text-maroon text-[14px] font-bold">
                      {formatBHD(row.amount)}
                    </span>
                  }
                />
              )}
            </For>
          </div>
        </Show>
      </spending.Section>
    </section>
  );
};
