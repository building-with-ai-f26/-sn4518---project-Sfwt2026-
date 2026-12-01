/*
 * FlexWeek — accounts: sign in, create an account, sign out, and open the
 * signed-in user's saved data (cloudstore.js).
 *
 * Sign-in is email + password through Supabase Auth. "Confirm email" is off in
 * the Supabase project (since 2026-12-01: the free built-in email only reaches
 * the project team), so sign-up signs the person straight in. If it is ever
 * switched back on, signUp asks them to confirm and sign in. Each account
 * holds one FlexWeek profile.
 *
 * supabase-js keeps the session (an access token that renews itself) in this
 * browser's localStorage, so a reload stays signed in. See SECURITY.md for the
 * shared-origin risk this carries.
 *
 * `supabase` is the supabase-js library (window.supabase, loaded from a pinned
 * CDN script in index.html) or a fake one in tests/account.test.js.
 * Works in the browser (window.FlexWeekAccount) and in Node (require) for tests.
 */
(function (root) {
  'use strict';

  const MIN_PASSWORD = 6; // Supabase's default minimum.

  // Supabase Auth error codes -> what to tell the person. Anything else gets a general message.
  const MESSAGES = {
    invalid_credentials: 'Wrong email or password. New to FlexWeek? Tap Create account instead.',
    user_already_exists: 'An account with this email already exists. Sign in instead.',
    email_exists: 'An account with this email already exists. Sign in instead.',
    weak_password: `Password must be at least ${MIN_PASSWORD} characters.`,
    email_address_invalid: 'That email address is not valid.',
    validation_failed: 'Check the email address and password.',
    // Only happens if "Confirm email" is switched back on. Testers on Nov 29-30 got "Something went wrong" here.
    email_not_confirmed: 'Confirm your email first: open the link we sent you, then sign in.',
    over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
    // The email service hit its hourly limit: waiting a minute won't help, so don't promise it will.
    over_email_send_rate_limit: 'We could not send the sign-up email right now. Please try again later.',
  };

  function friendlyError(error) {
    if (!error) return null;
    if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
    if (/fetch|network/i.test(String(error.message || error))) return 'Could not reach the server. Check your internet connection.';
    return 'Something went wrong. Please try again.';
  }

  /** Checks the form before anything is sent. Returns an error message, or null when it looks fine. */
  function checkCredentials(email, password) {
    const e = String(email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return 'Enter your email address.';
    if (String(password || '').length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
    return null;
  }

  /**
   * Profiles saved in this browser before accounts existed, for the one-time import.
   * Reads flexweek:profiles from `local` (window.localStorage). Returns [{ id, nickname }].
   */
  function deviceProfiles(local) {
    let list = null;
    try { list = JSON.parse(local.getItem('flexweek:profiles')); } catch (e) { return []; }
    if (!Array.isArray(list)) return [];
    return list.filter((p) => p && typeof p.id === 'string' && local.getItem(`flexweek:profile:${p.id}`) !== null)
      .map((p) => ({ id: p.id, nickname: String(p.nickname || 'Profile') }));
  }

  /** True when the account has no FlexWeek data yet (a new account, or one that never saved). */
  function isEmptyAccount(cloud) {
    return !cloud.keys().some((k) => k.startsWith('flexweek:'));
  }

  function createAccount({ supabase, config, cloudStore }) {
    if (!supabase || typeof supabase.createClient !== 'function') throw new Error('supabase-js did not load');
    const client = supabase.createClient(config.url, config.publishableKey);

    async function currentUser() {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      return data && data.session ? data.session.user : null;
    }

    // Both return { user } on success or { error: message } for the form.
    async function signIn(email, password) {
      const problem = checkCredentials(email, password);
      if (problem) return { error: problem };
      try {
        const { data, error } = await client.auth.signInWithPassword({ email: String(email).trim(), password });
        if (error) return { error: friendlyError(error) };
        return { user: data.user };
      } catch (err) {
        return { error: friendlyError(err) };
      }
    }

    async function signUp(email, password) {
      const problem = checkCredentials(email, password);
      if (problem) return { error: problem };
      try {
        const { data, error } = await client.auth.signUp({ email: String(email).trim(), password });
        if (error) return { error: friendlyError(error) };
        // With "Confirm email" on, sign-up returns no session until the link is clicked, so the person can't continue yet.
        if (!data.session) return { error: 'Check your email to confirm the account, then sign in.' };
        return { user: data.user };
      } catch (err) {
        return { error: friendlyError(err) };
      }
    }

    async function signOut() {
      await client.auth.signOut();
    }

    /** The signed-in user's data as a getItem/setItem/removeItem store (see cloudstore.js). */
    function openStore(user, onError) {
      return cloudStore.load({ client, userId: user.id, onError });
    }

    return { client, currentUser, signIn, signUp, signOut, openStore };
  }

  const api = { MIN_PASSWORD, friendlyError, checkCredentials, deviceProfiles, isEmptyAccount, createAccount };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlexWeekAccount = api;
})(typeof window !== 'undefined' ? window : globalThis);
