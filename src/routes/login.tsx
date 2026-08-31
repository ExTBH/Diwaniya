/**
 * Email-OTP login (invite-only). Two steps: enter email → enter the 6-digit code.
 * Mobile-only, RTL, warm Bahraini voice. Already-signed-in visitors are sent home.
 *
 * This screen is only ever reached from inside the installed PWA — the root route's
 * install gate runs first (see __root.tsx). The typed-code flow is what makes that
 * ordering safe: nothing here depends on the member clicking a link in their mail
 * app, which would open a browser tab and hit the gate.
 */
import { createFileRoute, redirect, useNavigate } from '@tanstack/solid-router';
import { Show, createSignal } from 'solid-js';
import { Button, InputGroup, SaduBand } from '~/components/ui';
import { signInWithOtp, useAuth, verifyOtp, whenAuthReady } from '~/lib/auth';
import { toArabicDigits, toLatinDigits } from '~/lib/format';

// Dev convenience: all seeded members are `<name>@diwaniya.test`. In dev the email
// field becomes an InputGroup where you type just the name and the domain is
// appended. Everything below is behind `import.meta.env.DEV` (and the domain
// literal is inlined inside that branch), so the whole thing — the InputGroup
// usage and the literal — is tree-shaken out of the production bundle.

interface LoginSearch {
  redirect?: string;
}

/** Only allow internal, same-origin paths as a post-login destination. */
function safeRedirect(target: string | undefined): string {
  if (!target) return '/';
  let path = target;
  try {
    // `location.href` yields a full URL — reduce it to path + search + hash.
    if (/^https?:\/\//i.test(target)) {
      const u = new URL(target);
      path = u.pathname + u.search + u.hash;
    }
  } catch {
    return '/';
  }
  // Reject anything that isn't an internal path; "//host" is protocol-relative.
  if (!path.startsWith('/') || path.startsWith('//')) return '/';
  // Never loop back to the auth screen.
  if (path === '/login' || path.startsWith('/login?')) return '/';
  return path;
}

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  beforeLoad: async ({ search }) => {
    await whenAuthReady();
    if (useAuth().status() === 'signedIn') {
      throw redirect({ to: safeRedirect(search.redirect) });
    }
  },
  component: Login,
});

const CODE_LENGTH = 6;

type Step = 'email' | 'code';

const inputClass =
  'border-line bg-surface text-ink rounded-button placeholder:text-ink-soft/60 ' +
  'min-h-[44px] w-full border px-4 text-base outline-none ' +
  'focus:border-maroon transition-colors';

function Login() {
  const navigate = useNavigate();
  const search = Route.useSearch();

  const [step, setStep] = createSignal<Step>('email');
  const [email, setEmail] = createSignal('');
  const [code, setCode] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  async function onSendCode(e: Event) {
    e.preventDefault();
    const value = email().trim();
    if (!value) return;
    setError(null);
    setBusy(true);
    const { error: err } = await signInWithOtp(value);
    setBusy(false);
    if (err) {
      setError('ما قدرنا نرسل الرمز. تأكد إن إيميلك مدعوّ للديوانية وحاول مرة ثانية.');
      return;
    }
    setStep('code');
  }

  async function onVerify(e: Event) {
    e.preventDefault();
    const token = code().trim();
    if (token.length !== CODE_LENGTH) return;
    setError(null);
    setBusy(true);
    const { error: err } = await verifyOtp(email().trim(), token);
    setBusy(false);
    if (err) {
      setError('الرمز مو صحيح أو انتهت صلاحيته. جرّب مرة ثانية.');
      return;
    }
    void navigate({ to: safeRedirect(search().redirect) });
  }

  function changeEmail() {
    setStep('email');
    setCode('');
    setError(null);
  }

  return (
    <main class="bg-bg flex min-h-dvh flex-col">
      <SaduBand secondary />

      <div class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-10">
        <Show
          when={step() === 'email'}
          fallback={
            <CodeStep
              email={email()}
              code={code()}
              setCode={setCode}
              error={error()}
              busy={busy()}
              onSubmit={(e) => void onVerify(e)}
              onChangeEmail={changeEmail}
            />
          }
        >
          <EmailStep
            email={email()}
            setEmail={setEmail}
            error={error()}
            busy={busy()}
            onSubmit={(e) => void onSendCode(e)}
          />
        </Show>
      </div>
    </main>
  );
}

function EmailStep(props: {
  email: string;
  setEmail: (v: string) => void;
  error: string | null;
  busy: boolean;
  onSubmit: (e: Event) => void;
}) {
  // Computed OUTSIDE the JSX child slot so `import.meta.env.DEV` stays a static
  // ternary (Vite folds it to a constant) — a JSX-child conditional would get
  // wrapped in a Solid reactive memo and survive into the prod bundle. As a const
  // here, the dev InputGroup branch + its literals tree-shake away in production.
  const emailField = import.meta.env.DEV ? (
    // Dev: type just the name; "@diwaniya.test" is appended automatically.
    // Empty name → empty email, so the submit button stays disabled.
    <InputGroup
      dir="ltr"
      type="text"
      inputmode="email"
      ignorePasswordManagers
      autofocus
      placeholder="admin"
      suffix="@diwaniya.test"
      value={props.email.replace('@diwaniya.test', '')}
      // Local part only: drop "@…" (the domain is the fixed suffix) and any char
      // not valid in an email local part — so "@", "<", ">", spaces can't be typed.
      sanitize={(v) => (v.split('@')[0] ?? '').replace(/[^a-zA-Z0-9._%+-]/g, '')}
      onInput={(name) => props.setEmail(name ? `${name}@diwaniya.test` : '')}
      aria-label="اسم المستخدم"
    />
  ) : (
    <input
      class={inputClass}
      type="email"
      inputmode="email"
      autocomplete="email"
      autofocus
      dir="ltr"
      placeholder="you@example.com"
      value={props.email}
      onInput={(e) => props.setEmail(e.currentTarget.value)}
      aria-label="الإيميل"
    />
  );

  return (
    <form class="flex flex-col gap-5" onSubmit={(e) => props.onSubmit(e)}>
      <header class="flex flex-col gap-2 text-center">
        <h1 class="font-heading text-maroon text-3xl font-bold">هلا والله 👋</h1>
        <p class="text-ink-soft text-sm">دخّل إيميلك المدعوّ للديوانية، ونرسل لك رمز دخول.</p>
      </header>

      {emailField}

      <Show when={props.error}>{(msg) => <p class="text-terra text-sm">{msg()}</p>}</Show>

      <Button
        type="submit"
        variant="primary"
        fullWidth
        disabled={props.busy || !props.email.trim()}
      >
        {props.busy ? 'لحظة…' : 'أرسل الرمز'}
      </Button>
    </form>
  );
}

function CodeStep(props: {
  email: string;
  code: string;
  setCode: (v: string) => void;
  error: string | null;
  busy: boolean;
  onSubmit: (e: Event) => void;
  onChangeEmail: () => void;
}) {
  return (
    <form class="flex flex-col gap-5" onSubmit={(e) => props.onSubmit(e)}>
      <header class="flex flex-col gap-2 text-center">
        <h1 class="font-heading text-maroon text-3xl font-bold">دخّل الرمز</h1>
        <p class="text-ink-soft text-sm">
          رسّلنا لك رمز من {toArabicDigits(CODE_LENGTH)} أرقام على
          <br />
          <span class="text-ink font-medium" dir="ltr">
            {props.email}
          </span>
        </p>
      </header>

      <input
        class={`${inputClass} num text-center text-2xl tracking-[0.4em]`}
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        autofocus
        dir="rtl"
        maxlength={CODE_LENGTH}
        placeholder="••••••"
        // Display Arabic-Indic; the canonical value (props.code) stays ASCII for
        // verifyOtp. Accept input from either an Arabic or Latin keyboard.
        value={toArabicDigits(props.code)}
        onInput={(e) =>
          props.setCode(
            toLatinDigits(e.currentTarget.value).replace(/\D/g, '').slice(0, CODE_LENGTH),
          )
        }
        aria-label="رمز الدخول"
      />

      <Show when={props.error}>{(msg) => <p class="text-terra text-sm">{msg()}</p>}</Show>

      <Button
        type="submit"
        variant="primary"
        fullWidth
        disabled={props.busy || props.code.trim().length !== CODE_LENGTH}
      >
        {props.busy ? 'نتأكد…' : 'تأكيد'}
      </Button>

      <button
        type="button"
        class="text-ink-soft hover:text-maroon mx-auto text-sm underline underline-offset-4 transition-colors"
        onClick={() => props.onChangeEmail()}
      >
        غيّر الإيميل
      </button>
    </form>
  );
}
