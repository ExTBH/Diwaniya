/**
 * Module-level reactive auth singleton.
 *
 * Created inside a Solid `createRoot` so its reactivity works *outside* component
 * trees too — router `beforeLoad` guards read it directly. Initialized once on
 * import: reads the current Supabase session, loads the matching profile row,
 * and subscribes to auth changes to keep both fresh.
 *
 * Admin is a JWT claim (`session.user.app_metadata.is_admin`), never a profile
 * column — `user_metadata` is user-editable and unsafe for authorization.
 */
import type { Session, User } from '@supabase/supabase-js';
import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { profileSchema, type Profile } from '~/features/members/schema';
import { supabase } from '~/lib/supabase/client';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  session: Session | null;
  profile: Profile | null;
}

interface AuthActionResult {
  error: Error | null;
}

/** The singleton, built in its own reactive root so it outlives any component. */
const auth = createRoot(() => {
  const [state, setState] = createStore<AuthState>({
    status: 'loading',
    session: null,
    profile: null,
  });

  // Resolves once the initial getSession + profile load has settled.
  const [ready, setReady] = createSignal(false);
  let resolveReady: () => void = () => {};
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = () => {
      setReady(true);
      resolve();
    };
  });

  /** Load the profile row for a session's user, or clear it when signed out. */
  async function loadProfile(session: Session | null): Promise<void> {
    if (!session) {
      setState('profile', null);
      return;
    }
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .maybeSingle();

    if (error || !data) {
      setState('profile', null);
      return;
    }
    const parsed = profileSchema.safeParse(data);
    setState('profile', parsed.success ? parsed.data : null);
  }

  // Monotonic guard: concurrent applySession runs (boot init + auth events + the
  // eager apply in verifyOtp/signOut) can resolve out of order; only the newest
  // run is allowed to write status/profile, so a stale profile fetch never clobbers.
  let applyEpoch = 0;

  /** Apply a session to the store + (re)load its profile. */
  async function applySession(session: Session | null): Promise<void> {
    const epoch = ++applyEpoch;
    setState('session', session);
    await loadProfile(session);
    if (epoch !== applyEpoch) return; // a newer apply superseded us
    setState('status', session ? 'signedIn' : 'signedOut');
  }

  // --- one-time initialization (the single source of truth for boot state) ---
  // Resilient boot: a transient getSession() failure must not strand whenAuthReady()
  // or falsely sign the user out on the first hiccup. We retry the read once after a
  // short delay before deciding; only if BOTH attempts fail do we fall back to
  // signed-out, and resolveReady() always fires (finally) so the gate never hangs.
  void (async () => {
    try {
      let session: Session | null = null;
      try {
        const { data } = await supabase.auth.getSession();
        session = data.session ?? null;
      } catch {
        // Transient read failure — wait briefly and try once more before deciding.
        await new Promise((r) => setTimeout(r, 300));
        const { data } = await supabase.auth.getSession();
        session = data.session ?? null;
      }
      await applySession(session);
    } catch {
      // Both attempts failed — fall back to signed-out so guards can act.
      await applySession(null);
    } finally {
      resolveReady();
    }
  })();

  // Keep session + profile fresh across sign-in/out/refresh. Skip INITIAL_SESSION:
  // the boot init above already applied it, and re-applying would double-fetch and
  // race. Token refresh re-applies cheaply and keeps state correct.
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION') return;
    void applySession(session ?? null);
  });

  return { state, setState, loadProfile, applySession, readyPromise, ready };
});

// --- reactive accessors -----------------------------------------------------

/**
 * Reactive auth accessors. Each field is a Solid accessor `() => T` so reads stay
 * fine-grained whether called in a component or a guard.
 */
export function useAuth() {
  return {
    status: (): AuthStatus => auth.state.status,
    session: (): Session | null => auth.state.session,
    user: (): User | null => auth.state.session?.user ?? null,
    profile: (): Profile | null => auth.state.profile,
    isAdmin: (): boolean => auth.state.session?.user.app_metadata?.['is_admin'] === true,
  };
}

// --- async actions ----------------------------------------------------------

/**
 * Request an email OTP. Invite-only: `shouldCreateUser: false` means an email
 * with no existing account gets no code (and the verify step will reject).
 */
export async function signInWithOtp(email: string): Promise<AuthActionResult> {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  return { error };
}

/**
 * Verify the 6-digit email OTP. On success we apply the returned session to the
 * store eagerly — onAuthStateChange also fires, but awaiting it races with the
 * post-verify navigation/guard, so the callsite can't trust the store yet.
 */
export async function verifyOtp(email: string, token: string): Promise<AuthActionResult> {
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (!error) await auth.applySession(data.session);
  return { error };
}

/** Sign out and clear the local session (applied eagerly, same reason as verifyOtp). */
export async function signOut(): Promise<AuthActionResult> {
  const { error } = await supabase.auth.signOut();
  if (!error) await auth.applySession(null);
  return { error };
}

/** Re-fetch the current user's profile row (e.g. after a profile edit). */
export async function refreshProfile(): Promise<void> {
  await auth.loadProfile(auth.state.session);
}

/** Resolves once the initial getSession + profile load has completed. */
export function whenAuthReady(): Promise<void> {
  if (auth.ready()) return Promise.resolve();
  return auth.readyPromise;
}
