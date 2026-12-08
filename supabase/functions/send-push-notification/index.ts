import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

type PushNotificationRequest =
  | {
    category: 'schedule';
    mode: 'default';
    event: 'created' | 'updated' | 'hidden' | 'deleted';
    name: string;
    day?: string;
    time?: string;
  }
  | { category: 'news'; mode: 'default'; name: string }
  | { category: 'schedule' | 'news'; mode: 'custom'; title: string; body: string };

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const adminSite = Deno.env.get('ADMIN_SITE_URL');
const fcmProjectId = Deno.env.get('FCM_PROJECT_ID');
const fcmClientEmail = Deno.env.get('FCM_CLIENT_EMAIL');
const fcmPrivateKey = Deno.env.get('FCM_PRIVATE_KEY');
if (!supabaseUrl || !serviceRoleKey || !adminSite ||
    !fcmProjectId || !fcmClientEmail || !fcmPrivateKey) {
  throw new Error('Missing push notification server configuration');
}
const parsedAdminSite = new URL(adminSite);
if (parsedAdminSite.protocol !== 'https:' || parsedAdminSite.origin !== adminSite) {
  throw new Error('ADMIN_SITE_URL must be an HTTPS origin without a trailing slash');
}

const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});
const corsHeaders = {
  'Content-Type': 'application/json',
  'Vary': 'Origin',
};

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function respond(status: number, body: Record<string, unknown>, origin?: string | null) {
  const headers = new Headers(corsHeaders);
  if (origin === adminSite) {
    headers.set('Access-Control-Allow-Origin', adminSite);
    headers.set('Access-Control-Allow-Headers', 'authorization, x-client-info, apikey, content-type');
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function encodeBase64Url(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function getFcmAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = encodeBase64Url(JSON.stringify({
    iss: fcmClientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: issuedAt,
    exp: issuedAt + 3600,
  }));
  const unsignedAssertion = `${header}.${claims}`;
  const pem = fcmPrivateKey.replaceAll('\\n', '\n')
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s/g, '');
  const keyBytes = Uint8Array.from(atob(pem), (character) => character.charCodeAt(0));
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    new TextEncoder().encode(unsignedAssertion),
  );
  const assertion = `${unsignedAssertion}.${encodeBase64Url(new Uint8Array(signature))}`;
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenPayload = await tokenResponse.json();
  if (!tokenResponse.ok || typeof tokenPayload.access_token !== 'string') {
    console.error('Unable to obtain Firebase Cloud Messaging access token:', tokenPayload.error ?? tokenResponse.status);
    throw new Error('Firebase Cloud Messaging authentication failed');
  }
  cachedAccessToken = {
    token: tokenPayload.access_token,
    expiresAt: Date.now() + Number(tokenPayload.expires_in ?? 3600) * 1000,
  };
  return cachedAccessToken.token;
}

function parsePushRequest(value: unknown): PushNotificationRequest | null {
  if (typeof value !== 'object' || value === null ||
      !('category' in value) || !('mode' in value)) return null;
  const { category, mode } = value;
  if (category !== 'schedule' && category !== 'news') return null;

  if (mode === 'custom') {
    if (!('title' in value) || !('body' in value) ||
        typeof value.title !== 'string' || typeof value.body !== 'string' ||
        value.title.trim().length === 0 || value.title.length > 120 ||
        value.body.trim().length === 0 || value.body.length > 320) return null;
    return {
      category,
      mode,
      title: value.title.trim(),
      body: value.body.trim(),
    };
  }
  if (mode !== 'default' || !('name' in value) ||
      typeof value.name !== 'string' || value.name.trim().length === 0 || value.name.length > 120) {
    return null;
  }
  if (category === 'news') return { category, mode, name: value.name.trim() };

  const { event, day, time } = value;
  if (!['created', 'updated', 'hidden', 'deleted'].includes(String(event)) ||
      (day !== undefined && (typeof day !== 'string' || day.length > 80)) ||
      (time !== undefined && (typeof time !== 'string' || time.length > 80))) return null;
  return {
    category,
    mode,
    event: event as Extract<PushNotificationRequest, { category: 'schedule'; mode: 'default' }>['event'],
    name: value.name.trim(),
    ...(typeof day === 'string' ? { day: day.trim() } : {}),
    ...(typeof time === 'string' ? { time: time.trim() } : {}),
  };
}

function notificationContent(request: PushNotificationRequest): { title: string; body: string } {
  if (request.mode === 'custom') return { title: request.title, body: request.body };
  if (request.category === 'news') {
    return {
      title: 'KBPS News update',
      body: `New story: ${request.name}. Tap to visit KBPS News.`,
    };
  }
  switch (request.event) {
    case 'created':
      return {
        title: 'KBPS Live schedule update',
        body: `${request.name} was added to the show schedule${request.day && request.time ? ` for ${request.day} at ${request.time}` : ''}.`,
      };
    case 'updated':
      return {
        title: 'KBPS Live schedule update',
        body: `${request.name} has a schedule update${request.day && request.time ? `: ${request.day} at ${request.time}` : ''}.`,
      };
    case 'hidden':
      return { title: 'KBPS Live schedule update', body: `${request.name} is no longer listed on the show schedule.` };
    case 'deleted':
      return { title: 'KBPS Live schedule update', body: `${request.name} was removed from the show schedule.` };
  }
}

async function sendToToken(
  accessToken: string,
  token: string,
  category: 'schedule' | 'news',
  title: string,
  body: string,
): Promise<'sent' | 'invalid' | 'failed'> {
  try {
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcmProjectId)}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: { type: category },
            android: { notification: { channel_id: 'updates' } },
            apns: { payload: { aps: { sound: 'default' } } },
          },
        }),
      },
    );
    if (response.ok) return 'sent';
    const result = await response.json().catch(() => null);
    const details = Array.isArray(result?.error?.details) ? result.error.details : [];
    if (details.some((detail: { errorCode?: string }) => detail.errorCode === 'UNREGISTERED')) return 'invalid';
    console.error('Firebase Cloud Messaging send failed:', response.status, result?.error?.status ?? 'unknown error');
    return 'failed';
  } catch (error) {
    console.error('Firebase Cloud Messaging request failed:', error);
    return 'failed';
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return origin === adminSite
      ? new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders,
          'Access-Control-Allow-Origin': adminSite,
          'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        },
      })
      : respond(403, { error: 'Origin not allowed' }, origin);
  }
  if (request.method !== 'POST') return respond(405, { error: 'Method not allowed' }, origin);
  if (origin && origin !== adminSite) return respond(403, { error: 'Origin not allowed' }, origin);

  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!match) return respond(401, { error: 'Sign in to continue' }, origin);
  const { data: userData, error: authError } = await adminClient.auth.getUser(match[1]);
  if (authError || !userData.user) return respond(401, { error: 'Invalid or expired session' }, origin);

  const { data: staff, error: staffError } = await adminClient.from('profiles')
    .select('role,active')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (staffError) {
    console.error('Unable to verify schedule notification access:', staffError);
    return respond(500, { error: 'Could not verify staff access' }, origin);
  }
  if (!staff?.active || (staff.role !== 'admin' && staff.role !== 'editor')) {
    return respond(403, { error: 'Active staff access required' }, origin);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return respond(400, { error: 'Request must be valid JSON' }, origin);
  }
  const notificationRequest = parsePushRequest(payload);
  if (!notificationRequest) return respond(400, { error: 'A valid notification request is required' }, origin);

  try {
    const { data: registrations, error: registrationsError } = await adminClient.from('push_tokens')
      .select('token')
      .eq('enabled', true);
    if (registrationsError) throw registrationsError;
    if (!registrations) throw new Error('Push-token query returned no result');
    const tokens = registrations.map((registration) => registration.token);
    if (tokens.length === 0) return respond(200, { sent: 0, failed: 0, deactivated: 0 }, origin);

    const accessToken = await getFcmAccessToken();
    const content = notificationContent(notificationRequest);
    let sent = 0;
    let failed = 0;
    let deactivated = 0;
    for (const token of tokens) {
      const result = await sendToToken(
        accessToken,
        token,
        notificationRequest.category,
        content.title,
        content.body,
      );
      if (result === 'sent') sent += 1;
      else if (result === 'invalid') {
        const { error: updateError } = await adminClient.from('push_tokens')
          .update({ enabled: false, last_seen_at: new Date().toISOString() })
          .eq('token', token);
        if (updateError) {
          failed += 1;
          console.error('Unable to disable invalid push-token registration:', updateError);
        } else deactivated += 1;
      } else failed += 1;
    }
    return respond(200, { sent, failed, deactivated }, origin);
  } catch (error) {
    console.error('Schedule notification failed:', error);
    return respond(502, { error: 'Could not send schedule notifications' }, origin);
  }
});
