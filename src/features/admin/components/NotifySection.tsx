/**
 * NotifySection — القايد sends a notification by hand (تنبيه من القايد).
 *
 * The 23-row notification matrix covers everything the app can DERIVE from a row
 * change. It cannot cover «الديوانية بتتأجل لبكرة» — so this is the door for
 * that: a title, an optional message, and a choice of who gets it.
 *
 * Recipients are a two-step: a Segmented picks الكل (everyone) or أختار (some),
 * and only the second reveals the member chips. That way the common case —
 * telling the whole diwaniya — is one tap and never involves the roster, while
 * the targeted case is explicit about who is being singled out. `memberIds` goes
 * to the RPC as null for الكل, matching the function's own convention, so there
 * is no separate "all" flag that could disagree with the list.
 *
 * SECURITY: `admin_notify` is `security definer` and checks `is_admin()` INSIDE.
 * The route already guards on requireAdmin(), and this whole section only renders
 * there, but neither is the boundary — the function is. A non-admin calling the
 * RPC directly gets a Postgres exception.
 *
 * The member roster is its own resource so the section stays self-contained; the
 * caller supplies nothing. A roster that fails to load degrades to الكل only,
 * which is still the more common send.
 *
 * The submit CONFIRMS. Everything else on this screen writes a row القايد can go
 * back and change; this one leaves the app entirely — it buzzes every subscribed
 * device the instant it lands and there is no unsend. The sheet states the
 * recipient count in words, because «أرسل للكل» is easy to read past.
 */
import { Send, Users } from 'lucide-solid';
import { For, Show, createMemo, createResource, createSignal, type Component } from 'solid-js';
import { Button, Card, Chip, ConfirmSheet, Segmented } from '~/components/ui';
import { fetchMembers } from '~/features/members/queries';
import { sendAdminNotification } from '~/features/notifications/queries';
import { toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

/** Who the notification goes to. Mirrors the RPC's null-means-everyone rule. */
type Audience = 'all' | 'some';

const TITLE_MAX = 80;
const BODY_MAX = 300;

export const NotifySection: Component = () => {
  const [title, setTitle] = createSignal('');
  const [body, setBody] = createSignal('');
  const [audience, setAudience] = createSignal<Audience>('all');
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [busy, setBusy] = createSignal(false);

  // Own resource: the section is self-contained wherever it is composed. Read
  // only inside the أختار branch, so الكل never waits on the roster.
  const [members] = createResource(fetchMembers);

  const roster = createMemo(() => members.latest ?? []);

  const chosenCount = createMemo(() => selected().size);

  /** The send is legal when there is a title and, for أختار, someone chosen. */
  const canSend = createMemo(
    () => title().trim().length > 0 && (audience() === 'all' || chosenCount() > 0),
  );

  /** «— يوصل الربع كلهم» / «— يوصل ٣ منهم»: who this send is about to reach. */
  const audienceLine = createMemo(() =>
    audience() === 'all'
      ? ' — يوصل الربع كلهم.'
      : ` — يوصل ${toArabicDigits(chosenCount())} من الربع.`,
  );

  function toggle(id: string): void {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // The send confirms first — see the module docstring.
  const [confirmOpen, setConfirmOpen] = createSignal(false);

  function onSubmit(e: Event): void {
    e.preventDefault();
    if (busy() || !canSend()) return;
    setConfirmOpen(true);
  }

  /** Throws on failure so the ConfirmSheet keeps the composed message on screen. */
  async function send(): Promise<void> {
    setBusy(true);
    try {
      const count = await sendAdminNotification({
        title: title(),
        body: body(),
        // null = everyone, the RPC's own convention.
        memberIds: audience() === 'all' ? null : [...selected()],
      });
      toast.success(`وصل التنبيه لـ ${toArabicDigits(count)} من الربع`);
      setTitle('');
      setBody('');
      setSelected(new Set<string>());
      setAudience('all');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={onSubmit}>
        <h2 class="text-ink font-heading text-[18px] font-bold">تنبيه من القايد</h2>
        <p class="text-ink-soft text-[12px] leading-relaxed">
          شي تبي توصله للربع وما له مكان بالتنبيهات التلقائية؟ اكتبه هني — يوصلهم بالتطبيق وكـ إشعار
          على الجهاز.
        </p>

        <AdminField
          label="العنوان"
          value={title()}
          onInput={setTitle}
          placeholder="مثال: الديوانية بتتأجل"
          disabled={busy()}
        />

        <AdminField
          label="الرسالة"
          hint="اختياري — سطر أو سطرين يكفون."
          value={body()}
          onInput={setBody}
          multiline
          rows={3}
          placeholder="مثال: تعبنا اليوم، نلتقي باچر بنفس الوقت إن شاء الله."
          disabled={busy()}
        />

        {/* Length is capped by the RPC too; this is the friendly half. */}
        <Show when={title().trim().length > TITLE_MAX || body().trim().length > BODY_MAX}>
          <p class="text-danger text-[11px] font-bold">
            {title().trim().length > TITLE_MAX
              ? `العنوان طويل — ${toArabicDigits(title().trim().length)} من ${toArabicDigits(TITLE_MAX)}`
              : `الرسالة طويلة — ${toArabicDigits(body().trim().length)} من ${toArabicDigits(BODY_MAX)}`}
          </p>
        </Show>

        <div class="flex flex-col gap-2">
          <span class="text-ink text-[13px] font-bold">لمنو؟</span>
          <Segmented
            ariaLabel="مستلمين التنبيه"
            value={audience()}
            onChange={(v) => setAudience(v as Audience)}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'some', label: 'أختار' },
            ]}
          />
        </div>

        <Show when={audience() === 'some'}>
          <div class="flex flex-col gap-2">
            <span class="text-ink-soft text-[11px]">
              {chosenCount() > 0
                ? `اخترت ${toArabicDigits(chosenCount())} من ${toArabicDigits(roster().length)}`
                : 'دوس على أسماء اللي تبي يوصلهم.'}
            </span>
            <Show
              when={roster().length > 0}
              fallback={
                <span class="text-ink-soft text-[12px]">
                  {members.loading ? 'نجيب الأعضاء…' : 'ما قدرنا نجيب الأعضاء — أرسل للكل.'}
                </span>
              }
            >
              <div class="flex flex-wrap gap-2">
                <For each={roster()}>
                  {(member) => (
                    <Chip
                      pressed={selected().has(member.id)}
                      onClick={() => toggle(member.id)}
                      class={busy() ? 'pointer-events-none opacity-60' : ''}
                    >
                      {member.display_name || 'بدون اسم'}
                    </Chip>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>

        <Button
          type="submit"
          variant="primary"
          fullWidth
          leadingIcon={audience() === 'all' ? Users : Send}
          disabled={busy() || !canSend()}
        >
          {busy()
            ? 'نرسل…'
            : audience() === 'all'
              ? 'أرسل للكل'
              : `أرسل لـ ${toArabicDigits(chosenCount())}`}
        </Button>
      </form>

      {/* Send confirm. Nothing is destroyed, so the tone is primary — but it is
          the only action here that leaves the app, hence the gate. */}
      <ConfirmSheet
        open={confirmOpen()}
        onOpenChange={setConfirmOpen}
        title="نرسله؟"
        body={
          <>
            <span class="text-ink font-bold">{title().trim()}</span>
            {audienceLine()}
          </>
        }
        consequence="التنبيه يوصل على أجهزتهم على طول، وما فيه سحب بعد الإرسال."
        confirmLabel="أرسله"
        pendingLabel="نرسل…"
        confirmIcon={Send}
        tone="primary"
        errorMessage="ما قدرنا نرسل التنبيه. حاول مرة ثانية."
        onConfirm={send}
      />
    </Card>
  );
};
