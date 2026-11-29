'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, encode, decode, localProfileKeys, importProfile } = require('../docs/app/cloudstore.js');
const { createStore, validateProfile } = require('../docs/app/profile.js');
const { createHistoryStore } = require('../docs/app/history.js');

/*
 * A fake Supabase client: just enough of supabase-js for cloudstore.js, backed by
 * a Map. `signedIn` plays the part of Row Level Security: like the real policies,
 * it only shows and accepts rows whose user_id matches the signed-in user.
 * Tests never touch the network.
 */
function fakeSupabase({ signedIn }) {
  const rows = new Map(); // `${user_id}|${key}` -> { user_id, key, value }
  const calls = [];
  const failNext = { select: 0, upsert: 0, delete: 0 };
  const result = (data, error) => Promise.resolve({ data, error: error || null });
  const fail = (op) => (failNext[op] > 0 ? (failNext[op]--, { message: `fake ${op} failure` }) : null);

  function from(table) {
    assert.equal(table, 'user_data');
    return {
      select(cols) {
        const q = { cols, filters: {}, range: [0, Infinity] };
        const chain = {
          eq(col, val) { q.filters[col] = val; return chain; },
          order() { return chain; },
          range(a, b) {
            q.range = [a, b];
            calls.push({ op: 'select', range: [a, b] });
            const err = fail('select');
            if (err) return result(null, err);
            const visible = [...rows.values()]
              .filter((r) => r.user_id === signedIn && r.user_id === q.filters.user_id)
              .sort((x, y) => x.key.localeCompare(y.key))
              .slice(a, b + 1)
              .map(({ key, value }) => ({ key, value }));
            return result(visible);
          },
        };
        return chain;
      },
      upsert(list, opts) {
        calls.push({ op: 'upsert', rows: list.map((r) => ({ ...r })), opts });
        const err = fail('upsert');
        if (err) return result(null, err);
        if (list.some((r) => r.user_id !== signedIn)) return result(null, { message: 'new row violates row-level security policy' });
        for (const r of list) rows.set(`${r.user_id}|${r.key}`, structuredClone(r));
        return result(null);
      },
      delete() {
        const filters = {};
        const chain = {
          eq(col, val) { filters[col] = val; return chain; },
          in(col, keys) {
            calls.push({ op: 'delete', keys: [...keys] });
            const err = fail('delete');
            if (err) return result(null, err);
            if (filters.user_id === signedIn) for (const k of keys) rows.delete(`${signedIn}|${k}`);
            return result(null);
          },
        };
        return chain;
      },
    };
  }
  return { from, rows, calls, failNext };
}

const seed = (db, userId, key, value) => db.rows.set(`${userId}|${key}`, { user_id: userId, key, value });

test('encode/decode: JSON is stored parsed, plain text stays text, both round-trip', () => {
  assert.deepEqual(encode('{"a":[1,2]}'), { a: [1, 2] });
  assert.equal(decode({ a: [1, 2] }), '{"a":[1,2]}');
  assert.equal(encode('p_123'), 'p_123'); // flexweek:current is a bare id, not JSON
  assert.equal(decode('p_123'), 'p_123');
  assert.equal(decode(encode('"quoted"')), '"quoted"');
  assert.equal(decode(encode('42')), '42');
  assert.equal(decode(encode('null')), 'null');
});

test('load fetches only the signed-in user\'s rows and answers getItem from memory', async () => {
  const db = fakeSupabase({ signedIn: 'user-a' });
  seed(db, 'user-a', 'flexweek:current', 'p1');
  seed(db, 'user-a', 'flexweek:profiles', [{ id: 'p1' }]);
  seed(db, 'user-b', 'flexweek:current', 'someone-else');

  const store = await load({ client: db, userId: 'user-a' });
  assert.equal(store.getItem('flexweek:current'), 'p1');
  assert.equal(store.getItem('flexweek:profiles'), '[{"id":"p1"}]');
  assert.equal(store.getItem('missing'), null);
  assert.deepEqual(store.keys().sort(), ['flexweek:current', 'flexweek:profiles']);
});

test('load reads past the 1000-row page limit', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  for (let i = 0; i < 1500; i++) seed(db, 'u', `flexweek:draft:p:${String(i).padStart(4, '0')}`, { i });
  const store = await load({ client: db, userId: 'u' });
  assert.equal(store.keys().length, 1500);
  assert.deepEqual(db.calls.filter((c) => c.op === 'select').map((c) => c.range), [[0, 999], [1000, 1999]]);
});

test('load rejects when Supabase fails, instead of pretending the account is empty', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  db.failNext.select = 1;
  await assert.rejects(load({ client: db, userId: 'u' }), /Could not load your saved data/);
  await assert.rejects(load({ userId: 'u' }), /needs a Supabase client/);
  await assert.rejects(load({ client: db }), /needs the signed-in user id/);
});

test('setItem is readable at once and saved to Supabase as jsonb', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const store = await load({ client: db, userId: 'u' });
  store.setItem('flexweek:week:p1', '{"days":[1,3]}');
  store.setItem('flexweek:current', 'p1');
  assert.equal(store.getItem('flexweek:week:p1'), '{"days":[1,3]}');
  assert.equal(await store.flush(), true);
  assert.deepEqual(db.rows.get('u|flexweek:week:p1').value, { days: [1, 3] });
  assert.equal(db.rows.get('u|flexweek:current').value, 'p1');
  assert.equal(store.pendingCount(), 0);
});

test('quick changes to one key are merged into a single write of the newest value', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const store = await load({ client: db, userId: 'u' });
  store.setItem('k', '{"n":1}');
  store.setItem('k', '{"n":2}');
  store.setItem('k', '{"n":3}');
  await store.flush();
  const upserts = db.calls.filter((c) => c.op === 'upsert');
  assert.equal(upserts.length, 1);
  assert.deepEqual(upserts[0].rows, [{ user_id: 'u', key: 'k', value: { n: 3 } }]);
  assert.deepEqual(upserts[0].opts, { onConflict: 'user_id,key' });
});

test('removeItem deletes the row; set-then-remove sends only the delete', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  seed(db, 'u', 'flexweek:draft:p1:2026-11-23', { x: 1 });
  const store = await load({ client: db, userId: 'u' });
  store.removeItem('flexweek:draft:p1:2026-11-23');
  store.setItem('temp', '1');
  store.removeItem('temp');
  assert.equal(store.getItem('flexweek:draft:p1:2026-11-23'), null);
  await store.flush();
  assert.equal(db.rows.size, 0);
  assert.equal(db.calls.filter((c) => c.op === 'upsert').length, 0);
});

test('a failed write is reported, kept, and sent on the next flush', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const errors = [];
  const store = await load({ client: db, userId: 'u', onError: (e) => errors.push(e) });
  db.failNext.upsert = 1;
  store.setItem('k', '{"v":1}');
  assert.equal(await store.flush(), false);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /fake upsert failure/);
  assert.deepEqual(errors[0].keys, ['k']);
  assert.equal(store.pendingCount(), 1);
  assert.equal(store.getItem('k'), '{"v":1}'); // the user still sees their change
  assert.equal(await store.flush(), true);
  assert.deepEqual(db.rows.get('u|k').value, { v: 1 });
});

test('a failed write never overwrites a newer change made while it was in flight', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const store = await load({ client: db, userId: 'u', onError: () => {} });
  db.failNext.upsert = 1;
  store.setItem('k', '{"v":"old"}');
  const first = store.flush();
  store.setItem('k', '{"v":"new"}'); // arrives while the failing send is in flight
  await first;
  await store.flush();
  assert.deepEqual(db.rows.get('u|k').value, { v: 'new' });
  assert.equal(store.getItem('k'), '{"v":"new"}');
});

test('rows rejected by Row Level Security are reported, not silently dropped', async () => {
  const db = fakeSupabase({ signedIn: 'user-a' });
  const errors = [];
  // A store loaded with the wrong user id (a bug) cannot write into someone else's account.
  const store = await load({ client: db, userId: 'user-b', onError: (e) => errors.push(e) });
  store.setItem('flexweek:current', 'p1');
  assert.equal(await store.flush(), false);
  assert.match(errors[0].message, /row-level security/);
  assert.equal(db.rows.size, 0);
});

test('the real profile and history stores work unchanged on top of the cloud store', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const first = await load({ client: db, userId: 'u' });
  const profiles = createStore(first);
  const form = { units: 'metric', age: '29', heightCm: '180', weightKg: '81', bodyFatPct: '', goal: 'get_stronger', nickname: 'Sam' };
  const valid = validateProfile(form);
  assert.ok(valid.ok, JSON.stringify(valid.errors));
  const saved = profiles.saveProfile(valid.profile);
  profiles.setCurrentId(saved.id);
  createHistoryStore(first).saveDay(saved.id, '2026-11-23', {
    week: '2026-11-23', day: 0,
    exercises: [{ id: 'Barbell_Bench_Press', name: 'Barbell Bench Press', sets: 3, reps: 8, weight: 135 }],
  });
  assert.equal(await first.flush(), true);

  // Sign in again (e.g. on another device): a fresh load sees the same data.
  const second = await load({ client: db, userId: 'u' });
  const again = createStore(second);
  assert.equal(again.getCurrentId(), saved.id);
  assert.equal(again.loadProfile(saved.id).profile.nickname, 'Sam');
  assert.deepEqual(again.listProfiles().map((p) => p.id), [saved.id]);
  assert.deepEqual(createHistoryStore(second).listDays(saved.id).map((d) => d.date), ['2026-11-23']);
});

// A localStorage stand-in with length and key(i), like the browser's.
function fakeLocal(entries) {
  const data = new Map(Object.entries(entries));
  return {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

const deviceWithTwoProfiles = () => fakeLocal({
  'flexweek:profiles': JSON.stringify([{ id: 'pA', nickname: 'Sam' }, { id: 'pB', nickname: 'Alex' }]),
  'flexweek:current': 'pB',
  'flexweek:profile:pA': JSON.stringify({ schemaVersion: 1, id: 'pA', profile: { nickname: 'Sam', goal: 'get_stronger' } }),
  'flexweek:profile:pB': JSON.stringify({ schemaVersion: 1, id: 'pB', profile: { nickname: 'Alex' } }),
  'flexweek:week:pA': '{"week":[1,3,5]}',
  'flexweek:history:pA': '{"days":{}}',
  'flexweek:workouts:pA:2026-11-23': '{"week":"2026-11-23"}',
  'flexweek:draft:pA:2026-11-24': '{"x":1}',
  'flexweek:week:pB': '{"week":[2]}',
  'flexweek:history:pAB': '{"not":"pA"}', // a different id that merely starts with pA
  'other-site:thing': 'x',
});

test('localProfileKeys finds exactly one profile\'s keys', () => {
  assert.deepEqual(localProfileKeys(deviceWithTwoProfiles(), 'pA'), [
    'flexweek:draft:pA:2026-11-24',
    'flexweek:history:pA',
    'flexweek:profile:pA',
    'flexweek:week:pA',
    'flexweek:workouts:pA:2026-11-23',
  ]);
});

test('importProfile copies one chosen profile into an empty account and leaves the device untouched', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const local = deviceWithTwoProfiles();
  const before = new Map(local.data);
  const cloud = await load({ client: db, userId: 'u' });

  assert.deepEqual(importProfile(cloud, local, 'pA'), { imported: 5 });
  assert.equal(await cloud.flush(), true);

  const saved = [...db.rows.values()].map((r) => r.key).sort();
  assert.deepEqual(saved, [
    'flexweek:current', 'flexweek:draft:pA:2026-11-24', 'flexweek:history:pA', 'flexweek:profile:pA',
    'flexweek:profiles', 'flexweek:week:pA', 'flexweek:workouts:pA:2026-11-23',
  ]);
  assert.deepEqual(db.rows.get('u|flexweek:profiles').value, [{ id: 'pA', nickname: 'Sam' }]);
  assert.equal(db.rows.get('u|flexweek:current').value, 'pA');
  assert.deepEqual(local.data, before);

  // The real profile store sees one profile, already selected.
  const profiles = createStore(await load({ client: db, userId: 'u' }));
  assert.deepEqual(profiles.listProfiles(), [{ id: 'pA', nickname: 'Sam' }]);
  assert.equal(profiles.getCurrentId(), 'pA');
});

test('importProfile never overwrites an account that already has data', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  seed(db, 'u', 'flexweek:current', 'pCloud');
  const cloud = await load({ client: db, userId: 'u' });
  assert.deepEqual(importProfile(cloud, deviceWithTwoProfiles(), 'pA'), { imported: 0, skipped: 'account-not-empty' });
  assert.equal(cloud.pendingCount(), 0);
  assert.equal(cloud.getItem('flexweek:current'), 'pCloud');
});

test('importProfile skips a missing or unreadable profile', async () => {
  const db = fakeSupabase({ signedIn: 'u' });
  const cloud = await load({ client: db, userId: 'u' });
  const local = deviceWithTwoProfiles();
  local.setItem('flexweek:profile:pBad', 'not json');
  assert.deepEqual(importProfile(cloud, local, 'pZ'), { imported: 0, skipped: 'profile-not-found' });
  assert.deepEqual(importProfile(cloud, local, 'pBad'), { imported: 0, skipped: 'profile-not-found' });
  assert.deepEqual(importProfile(cloud, local, ''), { imported: 0, skipped: 'no-profile' });
  assert.equal(cloud.pendingCount(), 0);
});
