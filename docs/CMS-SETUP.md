# Schedule CMS setup

The schedule is the first slice of the [CMS plan](CMS-PLAN.md). These instructions cover setup and hand-off; verify the status of each deployment separately. Do not put credentials, service-role keys, or database passwords in git, the app, or the admin site.

## What is included

- `supabase/migrations/20261125000000_schedule.sql` creates `shows` and `profiles`, enables row-level security (RLS), and seeds the existing schedule. The day and time fields are display labels, so the existing ranges and weekdays are preserved. Dates, time-zone calculations, and automatic show switching are not implemented.
- `admin/` is a separate website for invited staff. Editors and admins can add/edit shows, change display order, and show/hide them; only admins can delete. Hiding every show intentionally produces an empty schedule.
- The admin's Light and Dark buttons are available before and after sign-in. The choice is saved in that browser; initially it follows the device's color preference.
- The app fetches only visible shows when Explore gains focus and every 60 seconds while it is focused. It stores the last valid response on the device and falls back to the bundled schedule if no cache exists. An empty response is a valid schedule. A configured app displays a notice when a refresh fails.
- On the first launch of an iOS or Android native build, the app asks for notification permission. If granted, it registers the device; users can change their choice later in Settings. A denied prompt is not automatically repeated. Schedule changes can send a generated message with show details or a custom message; admins can also send a generated or custom news notification after publishing a story elsewhere. News publishing itself is not part of this admin yet. Push delivery still requires a native build and, for iOS, APNs configuration.

The schedule is public information. Avoid personal or sensitive information in show labels. Student names, photos, and recordings require the school's privacy rules and approval before any future content features are enabled.

## 1. Create and secure the backend

1. A station-owned account creates a Supabase project; enable MFA for project owners. Keep the project region and data policies consistent with school requirements.
2. In Authentication, enable email/password and **disable public sign-ups**. Configure the site URL and redirect allow list to the exact HTTPS admin URL. Review Supabase's email templates and delivery limits. Invites and password recovery links must redirect to this admin site.
3. Apply the migration once using the Supabase SQL editor or migration tooling. It creates new tables; inspect any existing schema first. The five seeded rows mirror the bundled schedule; review them with station staff before making them public.
4. Invite the first trusted administrator through Supabase Authentication. After their auth user exists, find their UUID in the Authentication dashboard, then run this in the trusted SQL editor, replacing the placeholder with that UUID:

   ```sql
   insert into public.profiles (id, role)
   values ('REPLACE-WITH-AUTH-USER-UUID', 'admin')
   on conflict (id) do update set role = excluded.role;
   ```

   Before staff management is deployed, use the same procedure with `editor` for additional test users. Do not grant editors Supabase project/dashboard access: project access can bypass application RLS. Keep at least one trusted admin.
5. Before real content or staff accounts are used, verify the policies against the deployed project: anonymous users can read only active shows and cannot write; a signed-in user without a profile cannot write; editors can read hidden shows and create/update but cannot delete shows or change profiles; admins can manage shows and profiles. Check that public signup is disabled. Test using actual separate accounts and public API credentials, **not** the SQL editor or service-role key, which bypass RLS.

## 2. Configure and deploy the staff website

1. From `admin/`, run `npm ci`; copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the project's URL and public anon/publishable key. These are embedded in the site and are not secrets. Never use a secret/service-role key.
2. Run `npm run dev` for local work, or `npm run build` to generate `admin/dist`. For hosting, set `admin` as the project root, `npm run build` as the build command, and `dist` as the output directory. Set the same two public environment variables in the hosting provider and use HTTPS.
3. Set the deployed URL in the Supabase Auth URL/redirect settings. Have an invited staff member follow the invitation link to the admin site, set a password, and sign in. Staff with email/password login can request a recovery email using **Forgot password?** on the sign-in page, then follow the link to set a new password. After saving, the page clears the reset link and tries to close its tab; if the browser blocks that, it shows a confirmation and the user can close the tab manually. Google sign-in users recover their Google account through Google, not Supabase.
4. Test add, edit, hide, order, and (as admin) delete with disposable shows. Lower order numbers appear first; ties are ordered by ID. Editors can make schedule changes visible immediately; there is no approval queue.

The website's System theme follows the device's light or dark appearance, including changes while the page is open. Light and Dark override the device setting; the selected preference is saved in the browser. Existing saved Light or Dark choices remain in effect until changed.

## 3. Connect the mobile app

1. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to the same project URL and public key; `.env.example` lists the names. Expo embeds these values at build/update time. A local `.env.local` is ignored by git.
2. Create and distribute a new app build or compatible update using the project's normal release process. Existing TestFlight builds will not acquire this feature merely because the backend is configured.
3. In the new build, open Explore, make a change in the admin, and reopen Explore or wait up to a minute while it is open. Test offline after at least one successful fetch, and test a fresh install offline. If the project is not configured, the existing bundled schedule remains in use.

## 4. Configure and verify push notifications

On the first launch of a native iOS or Android build, the operating system asks for permission. If the user grants it, the app registers that device for notifications; the user can later opt out or back in from Settings. A denial is not automatically prompted again. Schedule notifications are sent after listener-visible show changes; admins choose generated schedule details or a custom message when saving. News publishing is not yet in the admin, but an admin can send a generated notification using a story headline or write a custom news message after publishing elsewhere. The sender broadcasts to all enabled device registrations, so only test when the registered recipients are controlled test devices. Expo Go and existing store builds do not gain the native Firebase modules automatically; install a new native build containing the Firebase configuration.

**Current status:** The Supabase token-registration and notification-sender functions are deployed with JWT verification enabled, and the FCM service-account secret has been updated. A no-auth smoke check returned the expected `401`; it checked the authentication boundary, not FCM credentials or delivery. No authorized end-to-end device send has been verified yet. iOS still needs an APNs authentication key uploaded to Firebase, and both platforms need a new native build and physical-device testing.

1. Review and apply `supabase/migrations/20261207000000_push_notifications.sql` once. It creates private token storage; do not reapply it if `public.push_tokens` already exists. The live project's migration history has previously been incomplete, so inspect the schema first rather than blindly applying older migrations.
2. In Google Cloud IAM for Firebase project `kbps-live-notifications`, create or select a service account with only the Firebase Cloud Messaging send permission (the Firebase Cloud Messaging API Admin role). Keep its private key out of git, the app, and the admin website.
3. In the Supabase project's Edge Function secrets, set:
   - `ADMIN_SITE_URL` to the exact HTTPS origin of the deployed admin site, with no trailing slash.
   - `FCM_PROJECT_ID` to `kbps-live-notifications`.
   - `FCM_CLIENT_EMAIL` and `FCM_PRIVATE_KEY` from the service account. Store only these values as server-side secrets; never put the complete service-account JSON in the repository.
4. Deploy `register-push-token` and `send-push-notification` to the same Supabase project. The latter verifies the user's current Supabase session and active staff profile before sending. Keep Edge Function JWT verification enabled.
5. For iOS, create an APNs authentication key in the Apple Developer account and upload it in Firebase Project Settings → Cloud Messaging for the iOS app. Without this, Android delivery may work while iOS delivery fails.
6. Configure APNs first for iOS, then produce and install a new native build. On a controlled test device, grant permission at first launch or opt in later from Settings. Use the admin website to add or change a visible show with either the generated or custom notification setting. For news, publish a story through its current external workflow, then send its headline or a custom message from the admin's News notification section. The admin reports how many opted-in devices were reached and how many failed. Test foreground display, background delivery, tapping through to Explore, and opt-out on Android and iOS separately. A zero-device result means nobody has opted in; it is not proof of delivery.

## Google staff access

Google remains the identity provider and Supabase Auth stores the user account. An administrator approves an exact Google account email and role; the staff member then signs in with that Google account. The database checks the verified Google identity before assigning a role. An existing password administrator remains able to sign in. Supabase may link login methods for the same email, so a linked password or other provider can also access the same staff account: protect those login methods and use MFA. Approval is not proof of employment or school authorization; an admin must verify the address independently.

In the existing KbpsLive project, the staff migration, Google provider, signup hook and admin redirect were configured for testing. Real unapproved Google and password signups were rejected. A Google test user approved as an editor signed in on a local test site. After restoration, the editor could create and update a hidden disposable show but could not delete it or list staff; anonymous users could not read it. After revocation, the existing session could not insert or update a show, claiming access again did not restore its role, and a fresh Google sign-in still had no staff role. The disposable show was removed, and the test account remains revoked. An admin could not change their own access.

These checks do not prove all role, identity-linking, last-admin, and concurrency cases. The earlier test notes say new sign-ups were disabled after testing. On 2026-12-07, the live dashboard instead showed sign-ups enabled, Google enabled, and the `public.restrict_staff_signup` hook enabled; the hosted admin displayed its Google sign-in button. The staff-management build flag was not verified. Confirm the live settings before onboarding. Supabase showed no migration history even though the expected tables and functions were present, so do not reapply migrations blindly; they may have been run manually in SQL Editor. An older local `supabase/functions/invite-staff` prototype is not part of this Google flow and must not be deployed. A Google client secret appeared in a previous tool output; rotation is recommended before production use.

### Staff approval instructions

The admin site does not send approval emails. After approving an exact Google email and role, an administrator must share `https://kbpslive-admin.pages.dev` directly with the staff member. Approval does not create an Auth account; the person must sign in with that Google account, and Supabase grants the role only after the verified identity matches the active approval. If Google's consent screen is in Testing mode, add the person to the OAuth test-user list separately.

The former Gmail/Apps Script sender has been disabled by removing its script-side webhook secret. Do not restore that secret or rely on the old email function. The current push deployment and outstanding device-test requirements are summarized in [section 4](#4-configure-and-verify-push-notifications).

### Onboarding and offboarding in Google Testing mode

1. Google Testing mode requires each staff member to be added to the OAuth app's test-user list separately from station approval. Check Google's current test-user and verification limits before onboarding.
2. Verify the person's exact Google email and station authorization. An admin approves that address and an `editor` or `admin` role in Staff management, then shares the admin site link directly; no email is sent. Give admin access only to trusted staff.
3. New users can create an account only while Supabase sign-ups are enabled and the Before User Created hook is active. The person signs in with the approved Google account. An editor can add and edit shows, including making them visible; only admins can delete shows or manage staff.
4. When a staff member leaves, an admin revokes access in Staff management. This denies subsequent staff operations without deleting their login or schedule content. Remove any separate Google test-user, Supabase dashboard, or other service access as appropriate. Restore access only after verifying the person and role again.
5. Keep an existing trusted password admin account and verify access before changing Auth settings. Sign-in methods linked to the same Supabase user share that user's staff role. The hook restricts new accounts only; it is not a substitute for RLS.

### Test-project setup

1. Retain a working password-admin account and backup. Apply the schedule migration and then `supabase/migrations/20261127000000_staff_management.sql` in a separate test project. The latter preserves existing profiles as active and restricts profile changes to admin-only database functions. Do not reapply the schedule migration to an existing project.
2. Set up a Google Cloud project, OAuth consent screen and web OAuth client following [Supabase's Google sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google). Add the test project's Supabase callback URL to the Google client, and configure its client ID and secret in the Supabase Google provider. Keep the secret out of the website, git and chat. If Google's consent screen is in testing mode, add each test account as a Google test user; review Google verification/publishing requirements before real onboarding.
3. Configure the Supabase Auth site URL and exact allowed redirect URLs for the test admin site. In Auth Hooks, select the Postgres **Before User Created** hook `public.restrict_staff_signup`. This hook limits creation to active approved Google emails; it does not run on sign-in or identity linking, so the role and RLS checks remain essential. Verify the hook is enabled and fails closed before changing sign-up settings.
4. With the hook active, enable new user sign-ups **in the test project only**: Supabase's global signup switch otherwise prevents new Google accounts. This setting affects all Auth providers in the project; the hook must deny unapproved Google and password registrations. Verify existing password sign-in still works. See [Supabase's hook documentation](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook) and [identity-linking documentation](https://supabase.com/docs/guides/auth/auth-identity-linking).
5. Build the test website with both feature flags set to `true`. Sign in as the existing administrator; approve an owner-controlled Google account as an editor. Independently share the test URL and complete the OAuth flow. Confirm the new profile is assigned only when the server-side Google identity contains the matching verified email; inspect the real identity data and hook event if the login fails. Do not weaken the verified-email check to make it work.
6. With separate real accounts and the public API key, test unapproved Google signups, password signup, users without a profile, existing password staff, identity linking, anonymous/editor access to management functions, role changes, revocation with an existing session and after re-sign-in, restoration, self-change, last-admin protection and concurrent changes. Check anonymous access to hidden shows and all show writes/deletes under each role. SQL editor and service-role access bypass RLS and cannot substitute for real client tests. Do not use real staff or schedules for testing.
7. After all tests pass, plan a live rollout: back up, apply any missing migration, configure the provider and hook while signups remain disabled, verify the hook, then enable signups and publish a build with both flags. Do not reapply a migration already installed in the target project or enable either flag separately. Verify the existing administrator before inviting anyone.

The signup hook applies only to new users. Authorization is enforced by profiles and RLS independently of the hook; sign-in alone never grants a role. An approval for an existing profile is rejected rather than silently changing its role. Manage existing staff in the staff-account list; linked sign-in methods share their existing role. Revocation immediately denies subsequent CMS database operations, but does not delete the login or content or revoke access to other services. An administrator may restore access. Project owners and service-role users bypass these protections.

`supabase/tests/staff_management.sql` contains transactional database checks for a disposable database. They test parts of the SQL logic and RLS using simulated identities; they do not prove Google OAuth, the actual Supabase Auth schema or concurrency work in the hosted service.

### Rollback

If tests or rollout fail, disable new sign-ups first, disable the Google provider, and redeploy the site with both feature flags false. Existing password staff and the original schedule remain available; the migration may remain in place. Do not remove the signup hook while signups are enabled. Reverting the database migration requires a reviewed backup and explicit restoration of the previous profile policies; do not casually drop the tables or functions.

## Operations and outstanding work

Export/back up the database regularly, confirm a restore procedure, and designate a school owner for access and billing. News, interviews, announcements, media storage, and audit logging are not implemented. Push delivery still needs APNs configuration for iOS plus native builds and real device testing on both platforms. The plan's privacy decisions, Google configuration, production security verification, account ownership, and staff hand-off require the station.
