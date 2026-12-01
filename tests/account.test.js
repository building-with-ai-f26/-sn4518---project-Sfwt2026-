const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../docs/app/account.js');

// A fake supabase-js: records calls, and answers with whatever the test sets.
function fakeSupabase(answers = {}) {
  const calls = [];
  const auth = {
    async getSession() { calls.push(['getSession']); return answers.getSession || { data: { session: null }, error: null }; },
    async signInWithPassword(args) { calls.push(['signIn', args]); if (answers.throws) throw answers.throws; return answers.signIn; },
    async signUp(args) { calls.push(['signUp', args]); return answers.signUp; },
    async signOut() { calls.push(['signOut']); return { error: null }; },
  };
  return {
    calls,
    createClient(url, key) { calls.push(['createClient', url, key]); return { auth }; },
  };
}

const config = { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_test' };
const user = { id: 'u1', email: 'a@example.com' };

function memLocal(entries = {}) {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null) };
}

test('createClient gets the project URL and the publishable key', () => {
  const sb = fakeSupabase();
  A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.deepEqual(sb.calls[0], ['createClient', config.url, config.publishableKey]);
});

test('createAccount stops with a clear message when supabase-js did not load', () => {
  assert.throws(() => A.createAccount({ supabase: undefined, config }), /supabase-js did not load/);
});

test('checkCredentials catches a bad email or short password before anything is sent', () => {
  assert.equal(A.checkCredentials('', 'secret1'), 'Enter your email address.');
  assert.equal(A.checkCredentials('not-an-email', 'secret1'), 'Enter your email address.');
  assert.match(A.checkCredentials('a@example.com', '12345'), /at least 6/);
  assert.equal(A.checkCredentials(' a@example.com ', '123456'), null);
});

test('signIn sends the trimmed email and returns the user', async () => {
  const sb = fakeSupabase({ signIn: { data: { user, session: {} }, error: null } });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.deepEqual(await acct.signIn('  a@example.com ', 'secret1'), { user });
  assert.deepEqual(sb.calls[1], ['signIn', { email: 'a@example.com', password: 'secret1' }]);
});

test('signIn does not call Supabase when the form is invalid', async () => {
  const sb = fakeSupabase();
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.deepEqual(await acct.signIn('a@example.com', '123'), { error: 'Password must be at least 6 characters.' });
  assert.equal(sb.calls.length, 1, 'only createClient');
});

test('signIn turns Supabase errors into plain messages', async () => {
  const sb = fakeSupabase({ signIn: { data: {}, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } } });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.deepEqual(await acct.signIn('a@example.com', 'secret1'), { error: 'Wrong email or password. New to FlexWeek? Tap Create account instead.' });
});

test('signIn reports a network failure instead of throwing', async () => {
  const sb = fakeSupabase({ throws: new TypeError('Failed to fetch') });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.match((await acct.signIn('a@example.com', 'secret1')).error, /internet connection/);
});

test('signUp returns the user when Supabase signs them in straight away', async () => {
  const sb = fakeSupabase({ signUp: { data: { user, session: {} }, error: null } });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.deepEqual(await acct.signUp('a@example.com', 'secret1'), { user });
});

test('signUp explains when the account still needs email confirmation', async () => {
  const sb = fakeSupabase({ signUp: { data: { user, session: null }, error: null } });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.match((await acct.signUp('a@example.com', 'secret1')).error, /confirm/);
});

test('signUp with an email that already has an account says to sign in', async () => {
  const sb = fakeSupabase({ signUp: { data: {}, error: { code: 'user_already_exists' } } });
  const acct = A.createAccount({ supabase: sb, config, cloudStore: {} });
  assert.match((await acct.signUp('a@example.com', 'secret1')).error, /Sign in instead/);
});

test('email-limit and request-limit errors get different messages', () => {
  // First tester (Nov 30) saw "wait a minute" when the real cause was the hourly email limit.
  const email = A.friendlyError({ code: 'over_email_send_rate_limit' });
  assert.doesNotMatch(email, /minute/);
  assert.match(email, /email/);
  assert.match(A.friendlyError({ code: 'over_request_rate_limit' }), /Wait a minute/);
});

test('signing in before confirming the email says what to do', () => {
  assert.match(A.friendlyError({ code: 'email_not_confirmed' }), /open the link/);
});

test('an unknown error gets a general message, never the raw server text', () => {
  assert.equal(A.friendlyError({ code: 'something_new', message: '<b>raw</b>' }), 'Something went wrong. Please try again.');
});

test('currentUser returns the session user, or null when signed out', async () => {
  const signedOut = A.createAccount({ supabase: fakeSupabase(), config, cloudStore: {} });
  assert.equal(await signedOut.currentUser(), null);
  const signedIn = A.createAccount({ supabase: fakeSupabase({ getSession: { data: { session: { user } }, error: null } }), config, cloudStore: {} });
  assert.deepEqual(await signedIn.currentUser(), user);
});

test('openStore loads the signed-in user\'s data with the same client', async () => {
  let got = null;
  const cloudStore = { load: async (opts) => { got = opts; return 'store'; } };
  const acct = A.createAccount({ supabase: fakeSupabase(), config, cloudStore });
  const onError = () => {};
  assert.equal(await acct.openStore(user, onError), 'store');
  assert.equal(got.client, acct.client);
  assert.equal(got.userId, 'u1');
  assert.equal(got.onError, onError);
});

test('deviceProfiles lists saved profiles that still have their record', () => {
  const local = memLocal({
    'flexweek:profiles': JSON.stringify([{ id: 'a', nickname: 'Ana' }, { id: 'b', nickname: 'Ben' }, { id: 7 }]),
    'flexweek:profile:a': '{}',
  });
  assert.deepEqual(A.deviceProfiles(local), [{ id: 'a', nickname: 'Ana' }]);
});

test('deviceProfiles is empty for a new device or a broken list', () => {
  assert.deepEqual(A.deviceProfiles(memLocal()), []);
  assert.deepEqual(A.deviceProfiles(memLocal({ 'flexweek:profiles': '{not json' })), []);
  assert.deepEqual(A.deviceProfiles(memLocal({ 'flexweek:profiles': '{"a":1}' })), []);
});

test('isEmptyAccount looks only at FlexWeek keys', () => {
  assert.equal(A.isEmptyAccount({ keys: () => [] }), true);
  assert.equal(A.isEmptyAccount({ keys: () => ['other'] }), true);
  assert.equal(A.isEmptyAccount({ keys: () => ['flexweek:current'] }), false);
});
