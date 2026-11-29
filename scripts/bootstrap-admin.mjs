import { createClient } from '@supabase/supabase-js';
import { connect, fail } from './database.mjs';
const linkExisting = process.argv.includes('--link-existing');
const {
  BOOTSTRAP_EMAIL: email,
  BOOTSTRAP_NAME: name,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  APP_URL,
} = process.env;
if (!email || !name || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || (!linkExisting && !APP_URL))
  throw Error('Set bootstrap name/email, Supabase admin configuration, and APP_URL');
const client = connect(process.env.MIGRATION_TARGET_URL);
try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock(16003)');
  const count = (
    await client.query(
      "SELECT count(*)::int n FROM app.users WHERE role='admin' AND active AND auth_user_id IS NOT NULL",
    )
  ).rows[0].n;
  if (count) throw Error('An administrator already exists; use staff administration');
  const existing = (
    await client.query('SELECT id,auth_user_id FROM app.users WHERE lower(email)=lower($1)', [
      email,
    ])
  ).rows[0];
  if (existing?.auth_user_id)
    throw Error('This identity is already linked; use staff administration');
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let authUser;
  if (linkExisting) {
    const matches = [];
    for (let page = 1; ; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 100 });
      if (error) throw Error('Could not verify the existing Auth account');
      matches.push(
        ...data.users.filter((user) => user.email?.toLowerCase() === email.trim().toLowerCase()),
      );
      if (data.users.length < 100) break;
    }
    if (matches.length !== 1)
      throw Error('Expected exactly one existing Auth account for BOOTSTRAP_EMAIL');
    authUser = matches[0];
    if (
      !authUser.email_confirmed_at ||
      authUser.deleted_at ||
      (authUser.banned_until && new Date(authUser.banned_until) > new Date())
    )
      throw Error('The existing Auth account must be confirmed and enabled');
  } else {
    const invited = await supabase.auth.admin.inviteUserByEmail(email, {
      redirectTo: new URL('/api/v1/auth/confirm', APP_URL).href,
    });
    if (invited.error || !invited.data.user)
      throw Error('Invitation failed. Verify SMTP configuration and staff email.');
    authUser = invited.data.user;
  }
  try {
    await client.query(
      existing
        ? "UPDATE app.users SET role='admin',active=true,auth_user_id=$1 WHERE id=$2"
        : "INSERT INTO app.users(auth_user_id,name,email,role,active) VALUES($1,$2,$3,'admin',true)",
      existing ? [authUser.id, existing.id] : [authUser.id, name, email.trim()],
    );
  } catch (e) {
    if (!linkExisting) await supabase.auth.admin.deleteUser(authUser.id);
    throw e;
  }
  console.log(
    linkExisting
      ? 'Existing confirmed Auth account linked as administrator. No email was sent.'
      : 'Administrator invited. Open the invitation email to set a password.',
  );
} catch (e) {
  fail(e);
} finally {
  await client.end();
}
