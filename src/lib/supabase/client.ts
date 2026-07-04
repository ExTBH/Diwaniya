import { createClient } from '@supabase/supabase-js';
import type { Database } from './types.gen';

const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * Resolve the Supabase API URL.
 *
 * In dev, derive the host from the page origin so the app works over whatever
 * host the dev server is reached on — localhost, the LAN IP, or a Tailscale IP —
 * without reconfiguring env per device. The local Supabase API is on port 54321
 * and binds to 0.0.0.0, so `<current-host>:54321` reaches it from any of them.
 *
 * In prod it's always the configured `VITE_SUPABASE_URL` (the real cloud project).
 */
function resolveSupabaseUrl(): string {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    return `${window.location.protocol}//${window.location.hostname}:54321`;
  }
  return import.meta.env.VITE_SUPABASE_URL;
}

const url = resolveSupabaseUrl();

if (!url || !anonKey) {
  throw new Error('Missing Supabase env: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY');
}

/**
 * Client-side Supabase. The anon key is public by design — RLS is the entire
 * security boundary. Never put the service-role key here (it lives only in the
 * send-push Edge Function).
 */
export const supabase = createClient<Database>(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
