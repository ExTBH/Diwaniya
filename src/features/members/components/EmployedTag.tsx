/**
 * EmployedTag — the one read-only موظف / مو موظف indicator, shared by every screen
 * that has to convey employment.
 *
 * It exists because employment is advisory, not a rule: ANY member may be given
 * any قسط and marked كبير, so the month-composition sheet has to show القايد who
 * is a موظف while he decides — and it must be the SAME treatment the members list
 * already uses (Briefcase at 1em + the word), not a second invented one.
 * Extracted from MemberRow rather than copied, so the two can't drift.
 *
 * Read-only by design: flipping employment goes through the admin-gated
 * `set_member_employed` RPC, which stays MemberRow's own trailing control.
 */
import { Briefcase } from 'lucide-solid';
import { Show, type Component } from 'solid-js';

export interface EmployedTagProps {
  employed: boolean;
}

export const EmployedTag: Component<EmployedTagProps> = (props) => (
  <Show when={props.employed} fallback={<span class="text-ink-soft">مو موظف</span>}>
    <span class="inline-flex items-center gap-1">
      <Briefcase size="1em" aria-hidden="true" />
      موظف
    </span>
  </Show>
);
