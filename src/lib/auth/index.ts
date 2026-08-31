/**
 * Auth barrel. Side-effect-free, named re-exports only.
 */
export { useAuth, signInWithOtp, verifyOtp, signOut, refreshProfile, whenAuthReady } from './store';
export type { AuthStatus } from './store';

export { requireAuth, requireInstalled, requireNotifications, requireAdmin } from './guards';
