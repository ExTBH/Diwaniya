import { createClient } from '@supabase/supabase-js';
import type { Database } from './types.gen';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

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
