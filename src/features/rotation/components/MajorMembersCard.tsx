/**
 * MajorMembersCard — Home "الكبار هالشهر" list: the members on the major split
 * (دوران الكبار) this month, each an Avatar + name + a gold "+{extra}" badge, and
 * the month's total underneath. Empty rotation → a warm EmptyState. Amounts go
 * through lib/format.
 *
 * Every figure here is per-row: the badge shows that member's OWN extra_amount and
 * the total sums the rows, so a month القايد hand-composed (any number of members,
 * any per-member amount) renders truthfully. Nothing assumes a count of 3 or one
 * uniform cut.
 *
 * Pure presentational: takes the already-fetched rotation rows so the route owns
 * the resource/Suspense/ErrorBoundary wrapping.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Dices } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo } from 'solid-js';
import { Badge, Card, ListRow } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import type { RotationMember } from '~/features/rotation/schema';
import { formatBHD } from '~/lib/format';

export interface MajorMembersCardProps {
  members: RotationMember[];
}

/** First grapheme of a display name, for the avatar fallback initials. */
function initialOf(name: string): string {
  return name.trim().charAt(0);
}

export const MajorMembersCard: Component<MajorMembersCardProps> = (props) => {
  const navigate = useNavigate();
  const total = createMemo(() => props.members.reduce((sum, m) => sum + m.extra_amount, 0));
  return (
    <section class="flex flex-col gap-2.5">
      <h2 class="text-ink font-heading text-[18px] font-bold">الكبار هالشهر</h2>
      <Show
        when={props.members.length > 0}
        fallback={
          <Card>
            <EmptyDraw />
          </Card>
        }
      >
        <div class="flex flex-col gap-2">
          <For each={props.members}>
            {(member) => {
              const name = (): string => member.profiles?.display_name ?? 'عضو';
              return (
                <ListRow
                  ariaLabel={`ملف ${name()}`}
                  onClick={() => {
                    void navigate({
                      to: '/members/$id',
                      params: { id: member.member_id },
                    });
                  }}
                  leading={
                    <MemberAvatar
                      memberId={member.member_id}
                      name={name()}
                      size="list"
                      initials={initialOf(name())}
                      src={member.profiles?.avatar_url ?? undefined}
                      alt={name()}
                      ring="highlight"
                    />
                  }
                  title={name()}
                  trailing={
                    <Badge variant="warning">
                      <span class="num">+{formatBHD(member.extra_amount)}</span>
                    </Badge>
                  }
                />
              );
            }}
          </For>

          {/* The month's real total — sums the rows above, never count × amount. */}
          <div class="flex items-center justify-between gap-2 px-[13px] pt-0.5">
            <span class="text-ink-soft text-[12px] font-bold">مجموع زيادة الكبار</span>
            <span class="num text-maroon text-[14px] font-bold">{formatBHD(total())}</span>
          </div>
        </div>
      </Show>
    </section>
  );
};

/** Inlined empty copy so the card reads warmly when no draw has happened yet. */
const EmptyDraw: Component = () => (
  <div class="flex flex-col items-center justify-center gap-3 px-4 py-8 text-center">
    <span
      class="text-maroon inline-flex items-center justify-center rounded-full"
      style={{
        width: '56px',
        height: '56px',
        'background-color': 'var(--chip)',
        'font-size': '24px',
      }}
      aria-hidden="true"
    >
      <Dices size="1em" />
    </span>
    <p class="text-ink font-heading text-[16px] font-bold">ما انسحبوا الكبار بعد</p>
    <p class="text-ink-soft max-w-[28ch] text-[12px] leading-relaxed">
      السحبة تصير آخر الشهر — تابعوا 👀
    </p>
  </div>
);
