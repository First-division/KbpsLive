import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing Supabase server configuration');
}

const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== 'POST') return respond(405, { error: 'Method not allowed' });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return respond(400, { error: 'Request must be valid JSON' });
  }
  if (typeof payload !== 'object' || payload === null || !('token' in payload) ||
      !('platform' in payload) || !('enabled' in payload)) {
    return respond(400, { error: 'Token, platform, and enabled are required' });
  }

  const { token, platform, enabled } = payload;
  if (typeof token !== 'string' || token.length < 32 || token.length > 4096 ||
      token.trim() !== token || /\s/.test(token)) {
    return respond(400, { error: 'Invalid device token' });
  }
  if (platform !== 'ios' && platform !== 'android') {
    return respond(400, { error: 'Platform must be ios or android' });
  }
  if (typeof enabled !== 'boolean') return respond(400, { error: 'Enabled must be a boolean' });

  const { error } = await adminClient.from('push_tokens').upsert({
    token,
    platform,
    enabled,
    last_seen_at: new Date().toISOString(),
  }, { onConflict: 'token' });
  if (error) {
    console.error('Unable to save push-token registration:', error);
    return respond(500, { error: 'Could not save this device registration' });
  }

  return respond(200, { success: true });
});
