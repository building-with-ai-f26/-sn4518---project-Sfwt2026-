/*
 * FlexWeek — cloud storage: the signed-in user's saved data in Supabase.
 *
 * The app's stores (profile.js, baseweek.js, workoutweek.js, history.js) read and
 * write through a plain getItem/setItem/removeItem object, and they do it
 * synchronously. This file gives them that same object, backed by the
 * public.user_data table (supabase/schema.sql), so none of them have to change:
 *
 *   1. load()     fetches all of the user's rows once, at sign-in, into memory.
 *   2. getItem    answers from memory (instant, works offline after loading).
 *   3. setItem /  update memory right away, then queue the change and send it to
 *      removeItem Supabase in the background. Several quick changes to the same
 *                 key are merged, so only the newest value is sent.
 *   4. flush()    sends whatever is queued and resolves when it is done. A failed
 *                 send stays queued (unless a newer change replaced it), is
 *                 reported to onError, and is retried on the next flush.
 *
 * One row per key: { user_id, key, value }. `value` is jsonb. The stores save JSON
 * text, so it is stored parsed (readable in the Supabase table editor) and turned
 * back into text on load. Text that is not JSON (flexweek:current holds a bare
 * profile id) is stored as a jsonb string and given back unchanged.
 *
 * Who can see a row is decided by Row Level Security in the database, not here.
 * user_id is still sent and filtered on so queries use the primary key.
 *
 * `client` is a supabase-js client (or the fake one in tests/cloudstore.test.js).
 * Works in the browser (window.FlexWeekCloudStore) and in Node (require) for tests.
 */
(function (root) {
  'use strict';

  const TABLE = 'user_data';
  const PAGE = 1000; // Supabase returns at most 1000 rows per request by default.

  // Text from a store -> jsonb value.
  function encode(text) {
    const s = String(text);
    try {
      const v = JSON.parse(s);
      // A JSON string literal would come back without its quotes; keep it as text instead.
      return typeof v === 'string' ? s : v;
    } catch (e) {
      return s;
    }
  }

  // jsonb value -> the text a store expects.
  function decode(value) {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }

  async function loadRows(client, userId) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client
        .from(TABLE)
        .select('key, value')
        .eq('user_id', userId)
        .order('key')
        .range(from, from + PAGE - 1);
      if (error) throw new Error('Could not load your saved data: ' + (error.message || error));
      rows.push(...(data || []));
      if (!data || data.length < PAGE) return rows;
    }
  }

  /**
   * Loads the user's saved data and returns the storage object.
   * Rejects if the first load fails, so the app can show an error instead of an
   * empty account (which would look like lost data).
   */
  async function load({ client, userId, onError } = {}) {
    if (!client || typeof client.from !== 'function') throw new Error('load() needs a Supabase client');
    if (!userId) throw new Error('load() needs the signed-in user id');
    const report = typeof onError === 'function' ? onError : () => {};

    const cache = new Map();
    for (const row of await loadRows(client, userId)) cache.set(row.key, decode(row.value));

    // key -> { op: 'set', value } | { op: 'remove' }. Insertion order = order of changes.
    const pending = new Map();
    let running = null;

    function queue(key, change) {
      pending.delete(key); // move to the end so the newest change is sent last
      pending.set(key, change);
    }

    async function sendBatch(batch) {
      const sets = [];
      const removes = [];
      for (const [key, change] of batch) {
        if (change.op === 'set') sets.push({ user_id: userId, key, value: change.value });
        else removes.push(key);
      }
      if (sets.length) {
        const { error } = await client.from(TABLE).upsert(sets, { onConflict: 'user_id,key' });
        if (error) throw Object.assign(new Error(error.message || String(error)), { keys: sets.map((r) => r.key) });
      }
      if (removes.length) {
        const { error } = await client.from(TABLE).delete().eq('user_id', userId).in('key', removes);
        if (error) throw Object.assign(new Error(error.message || String(error)), { keys: removes });
      }
    }

    async function drain() {
      while (pending.size) {
        const batch = new Map(pending);
        pending.clear();
        try {
          await sendBatch(batch);
        } catch (err) {
          // Put back what failed, unless a newer change to that key arrived meanwhile.
          for (const [key, change] of batch) if (!pending.has(key)) pending.set(key, change);
          report(err);
          return false;
        }
      }
      return true;
    }

    /** Sends queued changes. Resolves true when everything is saved, false if a send failed. */
    function flush() {
      if (!running) running = drain().finally(() => { running = null; });
      // A change queued while a send is in flight is picked up by the same drain loop.
      return running;
    }

    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      Promise.resolve().then(() => { scheduled = false; flush(); });
    }

    return {
      getItem(key) {
        return cache.has(key) ? cache.get(key) : null;
      },
      setItem(key, value) {
        const text = String(value);
        cache.set(key, text);
        queue(key, { op: 'set', value: encode(text) });
        schedule();
      },
      removeItem(key) {
        cache.delete(key);
        queue(key, { op: 'remove' });
        schedule();
      },
      flush,
      /** Number of keys with changes not yet confirmed by Supabase. */
      pendingCount() {
        return pending.size;
      },
      keys() {
        return [...cache.keys()];
      },
    };
  }

  /*
   * One-time import of a profile saved on this device into a new account.
   * Each account holds one profile, so only the chosen profile is copied:
   *   flexweek:profile:<id>, flexweek:week:<id>, flexweek:history:<id>,
   *   flexweek:workouts:<id>:<week>, flexweek:draft:<id>:<date>
   * plus a one-entry flexweek:profiles list and flexweek:current = <id>.
   * Other profiles on the device are left out. Nothing on the device is deleted.
   */
  function profileKeyBelongs(key, profileId) {
    return key === `flexweek:profile:${profileId}`
      || key === `flexweek:week:${profileId}`
      || key === `flexweek:history:${profileId}`
      || key.startsWith(`flexweek:workouts:${profileId}:`)
      || key.startsWith(`flexweek:draft:${profileId}:`);
  }

  /** Keys in `local` (window.localStorage: has length and key(i)) that belong to one profile. */
  function localProfileKeys(local, profileId) {
    const keys = [];
    for (let i = 0; i < local.length; i++) {
      const key = local.key(i);
      if (key !== null && profileKeyBelongs(key, profileId)) keys.push(key);
    }
    return keys.sort();
  }

  /**
   * Copies one local profile into `cloud` (a store from load()). Refuses if the
   * account already has FlexWeek data, so it can never overwrite it.
   * Returns { imported: number of keys copied, skipped?: reason }. Call cloud.flush() after.
   */
  function importProfile(cloud, local, profileId) {
    if (!profileId) return { imported: 0, skipped: 'no-profile' };
    if (cloud.keys().some((k) => k.startsWith('flexweek:'))) return { imported: 0, skipped: 'account-not-empty' };
    const recordText = local.getItem(`flexweek:profile:${profileId}`);
    let record = null;
    try { record = JSON.parse(recordText); } catch (e) { /* treated as missing below */ }
    if (!record || !record.profile) return { imported: 0, skipped: 'profile-not-found' };

    const keys = localProfileKeys(local, profileId);
    for (const key of keys) cloud.setItem(key, local.getItem(key));
    cloud.setItem('flexweek:profiles', JSON.stringify([{ id: profileId, nickname: record.profile.nickname || 'Profile 1' }]));
    cloud.setItem('flexweek:current', profileId);
    return { imported: keys.length };
  }

  const api = { TABLE, encode, decode, load, localProfileKeys, importProfile };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlexWeekCloudStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
