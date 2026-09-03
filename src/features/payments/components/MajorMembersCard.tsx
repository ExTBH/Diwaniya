/**
 * MajorMembersCard — Home "الكبار هالشهر" list: the members marked كبار this
 * month, each an Avatar + name + their own قسط. Nobody marked → a warm
 * EmptyState. Amounts go through lib/format.
 *
 * The badge is that member's WHOLE قسط, not a surcharge: كبير is a mark now, and
 * the number beside it is what they actually owe (see the 20260903120000
 * migration). There is no "+" and no total, because the month's total is the
 * fund card's job — this card answers "who is carrying more this month".
 *
 * Pure presentational: takes the already-fetched payment rows so the route owns
 * the resource/Section wrapping.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Dices } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show } from 'solid-js';
import { Badge, Card, ListRow } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import type { MemberPayment } from '~/features/payments/schema';
import { formatBHD } from '~/lib/format';

export interface MajorMembersCardProps {
  /** This month's payment rows for the members marked كبار. */
  members: readonly MemberPayment[];
}

/** First grapheme of a display name, for the avatar fallback initials. */
function initialOf(name: string): string {
  return name.trim().charAt(0);
}

export const MajorMembersCard: Component<MajorMembersCardProps> = (props) => {
  const navigate = useNavigate();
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
              const name = (): string => member.member.display_name;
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
                      src={member.member.avatar_url ?? undefined}
                      alt={name()}
                      ring="highlight"
                    />
                  }
                  title={name()}
                  trailing={
                    <Badge variant="warning">
                      <span class="num">{formatBHD(member.amount)}</span>
                    </Badge>
                  }
                />
              );
            }}
          </For>
        </div>
      </Show>
    </section>
  );
};

/** Inlined empty copy so the card reads warmly when nobody is marked. */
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
    <p class="text-ink font-heading text-[16px] font-bold">ما فيه كبار هالشهر</p>
    <p class="text-ink-soft max-w-[28ch] text-[12px] leading-relaxed">
      القايد يعلّم الكبار وهو يوزّع أقساط الشهر 👀
    </p>
  </div>
);
