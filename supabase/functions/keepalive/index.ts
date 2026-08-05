// keepalive — daily heartbeat so the project is never paused.
//
// Invoked daily by pg_cron → pg_net (see the keepalive migration). Its only job
// is to generate real project activity so Supabase's free-tier inactivity timer
// resets: it runs one throwaway SELECT through the API layer and returns.
// Nothing is logged, stored, or mutated.
//
// Deliberately unauthenticated: it exposes nothing and mutates nothing, so
// there is nothing to protect.

import { createClient } from '@supabase/supabase-js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ ok: false, error: 'server_misconfigured' }, 500);
  }

  // The whole point: one trivial read through the Data API counts as activity.
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const { error } = await supabase.from('diwaniya').select('id').limit(1);
  if (error) {
    return json({ ok: false, error: 'query_failed' }, 500);
  }

  return json({ ok: true });
});
