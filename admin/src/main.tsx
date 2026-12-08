import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { StaffManagement } from './StaffManagement';
import './style.css';

type Role = 'admin' | 'editor';
type Theme = 'system' | 'light' | 'dark';
type Icon = 'child' | 'microphone' | 'star' | 'music';
type Show = {
  id: string;
  name: string;
  day: string;
  time: string;
  icon: Icon;
  active: boolean;
  sort_order: number;
};
type ShowInput = Omit<Show, 'id'>;
type ScheduleChange = {
  event: 'created' | 'updated' | 'hidden' | 'deleted';
  name: string;
  day?: string;
  time?: string;
};
type PushResult = { ok: boolean; message: string };
type NotificationMode = 'default' | 'custom';

const emptyShow: ShowInput = { name: '', day: '', time: '', icon: 'music', active: true, sort_order: 0 };
const initialLinkType = new URLSearchParams(window.location.hash.slice(1)).get('type');
const themeStorageKey = 'kbps-admin-theme';
const staffManagementEnabled = import.meta.env.VITE_ENABLE_STAFF_MANAGEMENT === 'true';
const googleSignInEnabled = import.meta.env.VITE_ENABLE_GOOGLE_SIGN_IN === 'true';
const oauthQuery = new URLSearchParams(window.location.search);
const oauthHash = new URLSearchParams(window.location.hash.slice(1));
const oauthError = googleSignInEnabled
  ? oauthQuery.get('error_description') || oauthHash.get('error_description')
  : null;

function initialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(themeStorageKey);
    if (saved === 'system' || saved === 'light' || saved === 'dark') return saved;
  } catch (error) {
    console.warn('Could not read the theme preference:', error);
  }
  return 'system';
}

function makeClient(): { client: SupabaseClient | null; error: string | null } {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return { client: null, error: 'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before building the admin site.' };
  try {
    return { client: createClient(url, key), error: null };
  } catch (error) {
    return { client: null, error: `Invalid Supabase configuration: ${message(error)}` };
  }
}

function message(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') return error.message;
  return String(error);
}

const config = makeClient();

function App() {
  const client = config.client;
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [setPassword, setSetPassword] = useState(initialLinkType === 'invite' || initialLinkType === 'recovery');
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPasswordValue] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [shows, setShows] = useState<Show[]>([]);
  const [form, setForm] = useState<ShowInput>(emptyShow);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scheduleNotificationMode, setScheduleNotificationMode] = useState<NotificationMode>('default');
  const [scheduleNotificationTitle, setScheduleNotificationTitle] = useState('');
  const [scheduleNotificationBody, setScheduleNotificationBody] = useState('');
  const [newsNotificationMode, setNewsNotificationMode] = useState<NotificationMode>('default');
  const [newsHeadline, setNewsHeadline] = useState('');
  const [newsNotificationTitle, setNewsNotificationTitle] = useState('');
  const [newsNotificationBody, setNewsNotificationBody] = useState('');
  const [error, setError] = useState<string | null>(config.error || (oauthError ? `Sign in failed: ${oauthError}` : null));
  const [notice, setNotice] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      document.documentElement.dataset.theme = theme === 'system'
        ? (preference.matches ? 'dark' : 'light')
        : theme;
    };
    applyTheme();
    if (theme === 'system') preference.addEventListener('change', applyTheme);
    return () => preference.removeEventListener('change', applyTheme);
  }, [theme]);

  function chooseTheme(next: Theme) {
    setTheme(next);
    try {
      window.localStorage.setItem(themeStorageKey, next);
    } catch (storageError) {
      console.warn('Could not save the theme preference:', storageError);
    }
  }

  useEffect(() => {
    if (!client) {
      setInitializing(false);
      return;
    }
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setSetPassword(true);
      setSession(next);
      if (!next) {
        setRole(null);
        setShows([]);
        setEditing(null);
        setForm(emptyShow);
      }
    });
    void client.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setInitializing(false);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [client]);

  const loadShows = useCallback(async () => {
    if (!client) return;
    const { data, error: queryError } = await client.from('shows')
      .select('id,name,day,time,icon,active,sort_order').order('sort_order').order('id');
    if (queryError) throw queryError;
    setShows(data as Show[]);
  }, [client]);

  useEffect(() => {
    if (!client || !session) return;
    let active = true;
    setRole(null);
    setShows([]);
    void (async () => {
      if (googleSignInEnabled) {
        const { error: claimError } = await client.rpc('claim_google_staff');
        if (!active) return;
        if (claimError) {
          setError(`Could not check Google staff access: ${claimError.message}`);
          return;
        }
      }
      const { data, error: profileError } = staffManagementEnabled
        ? await client.from('profiles').select('role,active').eq('id', session.user.id).maybeSingle()
        : await client.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
      if (!active) return;
      if (profileError) {
        setError(profileError.message);
        return;
      }
      if ((data?.role !== 'admin' && data?.role !== 'editor') ||
          (staffManagementEnabled && (!('active' in data) || data.active !== true))) {
        setError('This account has no staff role. Ask a station admin to grant access.');
        return;
      }
      const { data: rows, error: showsError } = await client.from('shows')
        .select('id,name,day,time,icon,active,sort_order').order('sort_order').order('id');
      if (!active) return;
      if (showsError) {
        setError(showsError.message);
        return;
      }
      setRole(data.role);
      setShows(rows as Show[]);
      setError(null);
    })();
    return () => { active = false; };
  }, [client, session?.user.id]);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError(null);
    const { error: authError } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (authError) setError(authError.message);
    else setPasswordValue('');
    setBusy(false);
  }

  async function sendPasswordReset() {
    if (!client) return;
    const recoveryEmail = email.trim();
    if (!recoveryEmail) {
      setError('Enter your email address above, then request a password reset.');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { error: resetError } = await client.auth.resetPasswordForEmail(recoveryEmail, {
        redirectTo: `${window.location.origin}/`,
      });
      if (resetError) setError(resetError.message);
      else setNotice('If an account exists for that email, a password reset email has been sent.');
    } catch (resetError) {
      setError(message(resetError));
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    if (!client) return;
    setBusy(true);
    setError(null);
    const { error: authError } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/` },
    });
    if (authError) {
      setError(authError.message);
      setBusy(false);
    }
  }

  async function savePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError(null);
    const { error: authError } = await client.auth.updateUser({ password });
    if (authError) setError(authError.message);
    else {
      setPasswordValue('');
      setSetPassword(false);
      setPasswordSaved(true);
      window.history.replaceState(null, '', window.location.pathname);
      window.close();
    }
    setBusy(false);
  }

  async function sendPushNotification(
    payload: Record<string, string>,
  ): Promise<PushResult> {
    if (!client) return { ok: false, message: 'Supabase is unavailable.' };
    try {
      const { data, error: notificationError } = await client.functions.invoke<{
        sent: number;
        failed: number;
        deactivated: number;
      }>('send-push-notification', { body: payload });
      if (notificationError) return { ok: false, message: notificationError.message };
      if (!data) return { ok: false, message: 'The server returned no delivery result.' };
      if (data.failed > 0) {
        return {
          ok: false,
          message: `Sent to ${data.sent} device(s); ${data.failed} device(s) failed.`,
        };
      }
      if (data.sent === 0) return { ok: true, message: 'No opted-in listener devices are registered yet.' };
      return { ok: true, message: `Sent to ${data.sent} opted-in device(s).` };
    } catch (notificationError) {
      return { ok: false, message: message(notificationError) };
    }
  }

  async function notifyScheduleChange(change: ScheduleChange): Promise<PushResult> {
    if (scheduleNotificationMode === 'custom') {
      return sendPushNotification({
        category: 'schedule',
        mode: 'custom',
        title: scheduleNotificationTitle.trim(),
        body: scheduleNotificationBody.trim(),
      });
    }
    return sendPushNotification({ category: 'schedule', mode: 'default', ...change });
  }

  async function sendNewsNotification(event: React.FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = newsNotificationMode === 'custom'
        ? await sendPushNotification({
          category: 'news',
          mode: 'custom',
          title: newsNotificationTitle.trim(),
          body: newsNotificationBody.trim(),
        })
        : await sendPushNotification({
          category: 'news',
          mode: 'default',
          name: newsHeadline.trim(),
        });
      if (result.ok) setNotice(`News notification: ${result.message}`);
      else setError(`News notification failed: ${result.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!client) return;
    setBusy(true);
    const { error: authError } = await client.auth.signOut();
    if (authError) setError(authError.message);
    else {
      setSetPassword(false);
      setNotice(null);
      setError(null);
    }
    setBusy(false);
  }

  async function saveShow(event: React.FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const values = { ...form, name: form.name.trim(), day: form.day.trim(), time: form.time.trim() };
    if (!values.name || !values.day || !values.time || !Number.isInteger(values.sort_order)) {
      setError('Name, day, time, and a whole-number order are required.');
      setBusy(false);
      return;
    }
    if (scheduleNotificationMode === 'custom' &&
        (!scheduleNotificationTitle.trim() || !scheduleNotificationBody.trim())) {
      setError('Enter both a custom notification title and message.');
      setBusy(false);
      return;
    }
    try {
      const previous = editing ? shows.find((show) => show.id === editing) : undefined;
      const query = editing
        ? client.from('shows').update(values).eq('id', editing)
        : client.from('shows').insert(values);
      const { data: savedShow, error: saveError } = await query
        .select('id,name,day,time,icon,active,sort_order').single();
      if (saveError) throw saveError;
      setForm(emptyShow);
      setEditing(null);
      let change: ScheduleChange | null = null;
      if (!previous && savedShow.active) {
        change = { event: 'created', name: savedShow.name, day: savedShow.day, time: savedShow.time };
      } else if (previous?.active && !savedShow.active) {
        change = { event: 'hidden', name: previous.name };
      } else if (!previous?.active && savedShow.active) {
        change = { event: 'created', name: savedShow.name, day: savedShow.day, time: savedShow.time };
      } else if (previous?.active && savedShow.active && (
        previous.name !== savedShow.name ||
        previous.day !== savedShow.day ||
        previous.time !== savedShow.time ||
        previous.sort_order !== savedShow.sort_order
      )) {
        change = { event: 'updated', name: savedShow.name, day: savedShow.day, time: savedShow.time };
      }
      const notificationResult = change ? await notifyScheduleChange(change) : null;
      await loadShows();
      if (notificationResult?.ok === false) {
        setError(`Show saved, but push notification failed: ${notificationResult.message}`);
      } else {
        setNotice(`Show saved. ${notificationResult
          ? `Push notification: ${notificationResult.message}`
          : 'No listener-visible schedule change to notify.'}`);
      }
    } catch (saveError) {
      setError(`Could not save or reload the schedule: ${message(saveError)}`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteShow(show: Show) {
    if (!client || !window.confirm(`Permanently delete "${show.name}"? You can disable it instead.`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { error: deleteError } = await client.from('shows').delete().eq('id', show.id).select('id').single();
      if (deleteError) throw deleteError;
      if (editing === show.id) {
        setEditing(null);
        setForm(emptyShow);
      }
      const notificationResult = show.active
        ? await notifyScheduleChange({ event: 'deleted', name: show.name })
        : null;
      await loadShows();
      if (notificationResult?.ok === false) {
        setError(`Show deleted, but push notification failed: ${notificationResult.message}`);
      } else {
        setNotice(`Show deleted. ${notificationResult
          ? `Push notification: ${notificationResult.message}`
          : 'No listener-visible schedule change to notify.'}`);
      }
    } catch (deleteError) {
      setError(`Could not delete or reload the schedule: ${message(deleteError)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header>
        <div><p className="eyebrow">AM 1450 KBPS</p><h1>Schedule admin</h1></div>
        <div className="header-controls">
          <div className="theme-controls" role="group" aria-label="Color theme">
            <button type="button" aria-pressed={theme === 'system'} onClick={() => chooseTheme('system')}>System</button>
            <button type="button" aria-pressed={theme === 'light'} onClick={() => chooseTheme('light')}>Light</button>
            <button type="button" aria-pressed={theme === 'dark'} onClick={() => chooseTheme('dark')}>Dark</button>
          </div>
          {session && <button className="secondary" disabled={busy} onClick={() => void signOut()}>Sign out</button>}
        </div>
      </header>
      {error && <p className="alert" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {initializing ? <p>Loading…</p> : !client ? null : !session ? (
        <section>
          <h2>Staff sign in</h2>
          <p>Only approved station staff can edit the schedule.</p>
          <form onSubmit={signIn}>
            <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPasswordValue(e.target.value)} /></label>
            <button disabled={busy}>Sign in</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void sendPasswordReset()}>Forgot password?</button>
          </form>
          {googleSignInEnabled && <div className="google-sign-in">
            <p>Already approved for staff access?</p>
            <button type="button" className="secondary" disabled={busy} onClick={() => void signInWithGoogle()}>Sign in with Google</button>
          </div>}
        </section>
      ) : passwordSaved ? (
        <section role="status">
          <h2>Password saved</h2>
          <p>If this tab stays open, you can close it now.</p>
        </section>
      ) : setPassword ? (
        <section>
          <h2>Set your password</h2>
          <form onSubmit={savePassword}>
            <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPasswordValue(e.target.value)} /></label>
            <button disabled={busy}>Save password</button>
          </form>
        </section>
      ) : role ? (
        <>
          <p>Signed in as {session.user.email} · {role}. Changes go live when listeners refresh their schedule.</p>
          <section>
            <h2>News notification</h2>
            <p>News publishing is not available in this admin yet. Send a notification after a story is published elsewhere.</p>
            <form onSubmit={sendNewsNotification} className="grid">
              <label>Message style
                <select value={newsNotificationMode} onChange={(event) => setNewsNotificationMode(event.target.value as NotificationMode)}>
                  <option value="default">Default with news headline</option>
                  <option value="custom">Custom message</option>
                </select>
              </label>
              {newsNotificationMode === 'default' ? (
                <label>News headline
                  <input maxLength={120} required value={newsHeadline} onChange={(event) => setNewsHeadline(event.target.value)} />
                </label>
              ) : (
                <>
                  <label>Notification title
                    <input maxLength={120} required value={newsNotificationTitle} onChange={(event) => setNewsNotificationTitle(event.target.value)} />
                  </label>
                  <label>Notification message
                    <textarea maxLength={320} rows={3} required value={newsNotificationBody} onChange={(event) => setNewsNotificationBody(event.target.value)} />
                  </label>
                </>
              )}
              <button disabled={busy}>Send news notification</button>
            </form>
          </section>
          <section>
            <h2>{editing ? 'Edit show' : 'Add a show'}</h2>
            <form onSubmit={saveShow} className="grid">
              <label>Show name<input maxLength={120} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Days<input maxLength={80} required placeholder="e.g. Mon–Fri" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></label>
              <label>Time<input maxLength={80} required placeholder="e.g. 8:30 AM – 3:30 PM" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
              <label>Icon<select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value as Icon })}>
                <option value="music">Music</option><option value="microphone">Microphone</option><option value="star">Star</option><option value="child">People</option>
              </select></label>
              <label>Display order<input type="number" min="0" max="100000" step="1" required value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.valueAsNumber })} /><small>Lower numbers appear first.</small></label>
              <label className="checkbox"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Visible to listeners</label>
              <fieldset className="notification-settings">
                <legend>Schedule change notification</legend>
                <label>Message style
                  <select value={scheduleNotificationMode} onChange={(event) => setScheduleNotificationMode(event.target.value as NotificationMode)}>
                    <option value="default">Default with schedule details</option>
                    <option value="custom">Custom message</option>
                  </select>
                </label>
                {scheduleNotificationMode === 'custom' && (
                  <>
                    <label>Notification title
                      <input maxLength={120} required value={scheduleNotificationTitle} onChange={(event) => setScheduleNotificationTitle(event.target.value)} />
                    </label>
                    <label>Notification message
                      <textarea maxLength={320} rows={3} required value={scheduleNotificationBody} onChange={(event) => setScheduleNotificationBody(event.target.value)} />
                    </label>
                  </>
                )}
              </fieldset>
              <div className="actions"><button disabled={busy}>{editing ? 'Save changes' : 'Add show'}</button>
                {editing && <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(null); setForm(emptyShow); }}>Cancel edit</button>}</div>
            </form>
          </section>
          <section>
            <h2>Shows</h2>
            {shows.length === 0 && <p>No shows yet.</p>}
            <ul className="shows">{shows.map((show) => (
              <li key={show.id}>
                <div><strong>{show.name}</strong><p>{show.day} · {show.time} · Order {show.sort_order} · {show.active ? 'Visible' : 'Hidden'}</p></div>
                <div className="actions">
                  <button className="secondary" disabled={busy} onClick={() => { const { id, ...values } = show; setEditing(id); setForm(values); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>
                  {role === 'admin' && <button className="danger" disabled={busy} onClick={() => void deleteShow(show)}>Delete</button>}
                </div>
              </li>
            ))}</ul>
          </section>
          {staffManagementEnabled && role === 'admin' && <StaffManagement client={client} userId={session.user.id} />}
        </>
      ) : <p>{error ? 'Staff access could not be loaded.' : 'Checking staff access…'}</p>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
