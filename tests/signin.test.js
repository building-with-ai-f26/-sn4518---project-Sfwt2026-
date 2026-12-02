const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const P = require('../docs/app/profile.js');
const BW = require('../docs/app/baseweek.js');

// Runs the sign-in + onboarding inline script (the one that boots the app) against a
// fake page, the real account.js / cloudstore.js / profile.js / baseweek.js, and a fake
// Supabase whose user_data table is a Map.

const VALID = { units: 'metric', age: '29', heightCm: '180', weightKg: '81', bodyFatPct: '', goal: 'get_stronger', nickname: 'Ana' };

function memStorage(data = new Map()) {
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k),
    get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null };
}

// A saved profile with a base week, written with the real stores so the format matches.
function seedProfile(storage) {
  const rec = P.createStore(storage).saveProfile(P.validateProfile(VALID).profile);
  BW.createWeekStore(storage).saveWeek(rec.id, [{ type: 'upper', day: 0 }]);
  return rec.id;
}

// Fake supabase-js: auth answers set by the test; user_data rows keyed by key.
function fakeSupabase({ user = null, rows = new Map(), failLoad = false, failWrites = false } = {}) {
  const calls = [];
  function builder(table) {
    const q = { filters: {} };
    const api = {
      select() { q.op = 'select'; return api; },
      eq(col, v) { q.filters[col] = v; return api; },
      order() { return api; },
      range() { return api; },
      in(col, keys) { q.keys = keys; return api; },
      delete() { q.op = 'delete'; return api; },
      upsert(list) { q.op = 'upsert'; q.list = list; return api; },
      then(resolve) {
        calls.push([q.op, table]);
        if (q.op === 'select') {
          if (failLoad) return resolve({ data: null, error: { message: 'offline' } });
          return resolve({ data: [...rows].map(([key, value]) => ({ key, value })), error: null });
        }
        if (failWrites) return resolve({ error: { message: 'offline' } });
        if (q.op === 'upsert') q.list.forEach((r) => rows.set(r.key, r.value));
        if (q.op === 'delete') q.keys.forEach((k) => rows.delete(k));
        return resolve({ error: null });
      },
    };
    return api;
  }
  const state = { user };
  return {
    calls, rows, state,
    createClient() {
      return {
        from: builder,
        auth: {
          async getSession() { return { data: { session: state.user ? { user: state.user } : null }, error: null }; },
          async signInWithPassword({ email }) { calls.push(['signIn', email]); state.user = { id: 'u1', email }; return { data: { user: state.user, session: {} }, error: null }; },
          async signUp({ email }) { calls.push(['signUp', email]); state.user = { id: 'u1', email }; return { data: { user: state.user, session: {} }, error: null }; },
          async signOut() { calls.push(['signOut']); state.user = null; return { error: null }; },
        },
      };
    },
  };
}

function element() {
  return {
    innerHTML: '', textContent: '', value: '', hidden: false, disabled: false, listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelectorAll: () => [], querySelector: () => element(),
    classList: { toggle() {}, add() {}, remove() {} },
    focus() {}, reset() {}, close() {}, open: false,
    setAttribute() {},
  };
}

async function loadPage({ supabase, local = memStorage(), withPlanner = false, search = '' }) {
  const html = fs.readFileSync(require.resolve('../docs/app/index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const script = scripts.find((s) => s.includes('FlexWeekAccount'));
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) {
      const e = element();
      // The profile form's named fields, which fillForm() sets.
      if (id === 'profile-form') ['units', 'nickname', 'age', 'heightCm', 'heightFt', 'heightIn', 'weightKg', 'weightLb', 'bodyFatPct'].forEach((f) => { e[f] = { value: '' }; });
      elements.set(id, e);
    }
    return elements.get(id);
  };
  const plans = [];
  let reloaded = 0;
  const window = {
    supabase,
    localStorage: local,
    location: { search, reload() { reloaded += 1; } },
    addEventListener() {},
    FlexWeekSupabaseConfig: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_test' },
    FlexWeekAccount: require('../docs/app/account.js'),
    FlexWeekCloudStore: require('../docs/app/cloudstore.js'),
    FlexWeekProfile: P,
    FlexWeekBaseWeek: BW,
  };
  const context = vm.createContext({
    window, document: { getElementById: el, addEventListener() {}, visibilityState: 'visible' },
    FormData: class { entries() { return []; } },
    URLSearchParams,
    SESSION_TYPES: {}, H: {},
    setBasePlan: (week, id, storage) => plans.push({ week, id, storage }),
  });
  if (withPlanner) {
    Object.assign(window, {
      FlexWeek: require('../docs/app/coach.js'),
      FlexWeekWorkoutWeek: require('../docs/app/workoutweek.js'),
      FlexWeekCatalog: require('../docs/app/exercises.js'),
      FlexWeekWger: require('../docs/app/wger.js'),
      FlexWeekHistory: require('../docs/app/history.js'),
    });
    vm.runInContext(fs.readFileSync(require.resolve('../docs/app/showcase.js'), 'utf8'), context);
    vm.runInContext(scripts.find((s) => s.includes('function setBasePlan')), context);
  }
  vm.runInContext(script, context);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  const visible = () => ['showcase', 'signin', 'status', 'picker', 'profile', 'week', 'main'].filter((s) => !el('screen-' + s).hidden);
  return { el, plans, visible, settle, local, window, reloaded: () => reloaded };
}

test('showcase opens a four-day plan with 26 weeks of isolated sample history without Supabase', async () => {
  const local = memStorage();
  const page = await loadPage({ local, withPlanner: true, search: '?demo=showcase' });
  assert.deepEqual(page.visible(), ['showcase']);
  page.el('showcase-continue').listeners.click();
  assert.deepEqual(page.visible(), ['main']);
  assert.match(page.el('who').innerHTML, /Mr\. TrialUser/);
  assert.match(page.el('week-context').textContent, /Sample data/);
  assert.equal(page.el('sign-out').hidden, true);
  assert.equal(local.length, 0);
  const store = page.window.FlexWeekShowcase.createShowcaseStore(new Date(2026, 11, 2));
  const id = P.createStore(store).getCurrentId();
  assert.equal(BW.createWeekStore(store).loadWeek(id).length, 4);
  const days = page.window.FlexWeekHistory.createHistoryStore(store).listDays(id);
  assert.equal(days.length, 104);
  assert.equal(days.filter((day) => day.exercises.some((e) => e.id === 'Incline_Dumbbell_Curl')).length, 52);
  store.setItem('demo-edit', 'local change');
  assert.equal(page.window.FlexWeekShowcase.createShowcaseStore().getItem('demo-edit'), null);
});

test('signed out: the app opens on the sign-in screen and loads no data', async () => {
  const supabase = fakeSupabase();
  const page = await loadPage({ supabase });
  assert.deepEqual(page.visible(), ['signin']);
  assert.equal(supabase.calls.filter(([op]) => op === 'select').length, 0);
});

test('Adjust current week opens the dated editor and saves through the planner', async () => {
  const seeded = memStorage();
  const id = seedProfile(seeded);
  const rows = new Map([...seeded.data].map(([key, value]) => [key, JSON.parse(value)]));
  rows.set('flexweek:current', id);
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, rows }), withPlanner: true });
  assert.deepEqual(page.visible(), ['main']);
  page.el('adjust-week').listeners.click();
  assert.deepEqual(page.visible(), ['week']);
  assert.equal(page.el('week-title').textContent, 'Adjust current week');
  assert.equal(page.el('wk-count-note').hidden, true);
  assert.equal((page.el('wk-rows').innerHTML.match(/data-adjust-day/g) || []).length, 7);
  const change = (day, value) => page.el('wk-rows').listeners.change({ target: { dataset: { adjustDay: String(day) }, value } });
  change(0, '');
  change(1, 'legs');
  page.el('week-form').listeners.submit({ preventDefault() {} });
  assert.deepEqual(page.visible(), ['main']);
  assert.match(page.el('workout-day').innerHTML, /data-pick-day="1"[^>]*class="scheduled"[^>]*>\s*<span>Tue \d+<\/span><small>Legs/);
  assert.match(page.el('plan').innerHTML, /Mon.*Upper/);
  page.el('edit-week').listeners.click();
  assert.equal(page.el('wk-count-note').hidden, false);
  assert.equal(page.el('week-save').textContent, 'Save base workout');
});

test('Edit base workout lists all seven days in order; tapping a day turns it on or off', async () => {
  const seeded = memStorage();
  const id = seedProfile(seeded); // base week: Upper on Monday only
  const rows = new Map([...seeded.data].map(([key, value]) => [key, JSON.parse(value)]));
  rows.set('flexweek:current', id);
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, rows }) });
  assert.deepEqual(page.visible(), ['main']);
  page.el('edit-week').listeners.click();
  assert.deepEqual(page.visible(), ['week']);
  assert.equal(page.el('week-title').textContent, 'Edit base workout');
  const html = () => page.el('wk-rows').innerHTML;
  // Every day, Monday first and Sunday last, weekends included.
  const days = [...html().matchAll(/data-base-toggle="(\d)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(days, [0, 1, 2, 3, 4, 5, 6]);
  assert.match(html(), /Sat<\/button>/);
  assert.match(html(), /Sun<\/button>/);
  // Only training days get a dropdown; rest days have none.
  assert.equal((html().match(/data-base-day=/g) || []).length, 1);
  assert.equal((html().match(/Rest day</g) || []).length, 6);
  assert.equal(page.el('wk-count-note').textContent, '1 training day');

  const tap = (day) => page.el('wk-rows').listeners.click({ target: { dataset: { baseToggle: String(day) } } });
  tap(5); // Saturday on
  assert.match(html(), /data-base-day="5"/);
  page.el('wk-rows').listeners.change({ target: { dataset: { baseDay: '5' }, value: 'legs' } });
  tap(0); // Monday off
  assert.doesNotMatch(html(), /data-base-day="0"/);
  assert.equal(page.el('wk-count-note').textContent, '1 training day');
  tap(0); // Monday back on keeps its last type
  assert.match(html(), /data-base-day="0"[^>]*>[^]*?value="upper" selected/);
  tap(0); // and off again
  page.el('week-form').listeners.submit({ preventDefault() {} });
  assert.deepEqual(page.visible(), ['main']);
  assert.deepEqual(page.plans.at(-1).week, [{ type: 'legs', day: 5 }]);
});

test('the base workout cannot be saved with every day on rest', async () => {
  const seeded = memStorage();
  const id = seedProfile(seeded);
  const rows = new Map([...seeded.data].map(([key, value]) => [key, JSON.parse(value)]));
  rows.set('flexweek:current', id);
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, rows }) });
  page.el('edit-week').listeners.click();
  page.el('wk-rows').listeners.click({ target: { dataset: { baseToggle: '0' } } });
  assert.match(page.el('wk-count-note').textContent, /No training days yet/);
  const before = page.plans.length;
  page.el('week-form').listeners.submit({ preventDefault() {} });
  assert.deepEqual(page.visible(), ['week']);
  assert.match(page.el('wk-errors').innerHTML, /at least one day/);
  assert.equal(page.plans.length, before, 'nothing saved');
});

test('a new person sets up the base workout starting from Mon, Wed and Fri', async () => {
  const seeded = memStorage();
  const rec = P.createStore(seeded).saveProfile(P.validateProfile(VALID).profile); // profile, no base week yet
  const rows = new Map([...seeded.data].map(([key, value]) => [key, JSON.parse(value)]));
  rows.set('flexweek:current', rec.id);
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, rows }) });
  assert.deepEqual(page.visible(), ['week']);
  assert.equal(page.el('week-title').textContent, 'Set up your base workout');
  const on = [...page.el('wk-rows').innerHTML.matchAll(/data-base-day="(\d)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(on, [0, 2, 4]);
  assert.equal(page.el('wk-count-note').textContent, '3 training days');
});

test('signing in loads the account and opens the planner with the account\'s data', async () => {
  const rows = new Map();
  const seeded = memStorage();
  const id = seedProfile(seeded);
  for (const [k, v] of seeded.data) rows.set(k, JSON.parse(v));
  rows.set('flexweek:current', id);
  const supabase = fakeSupabase({ rows });
  const page = await loadPage({ supabase });
  page.el('si-email').value = 'a@example.com';
  page.el('si-password').value = 'secret1';
  page.el('signin-form').listeners.submit({ preventDefault() {} });
  await page.settle();
  await page.settle();
  assert.deepEqual(supabase.calls[0], ['signIn', 'a@example.com']);
  assert.deepEqual(page.visible(), ['main']);
  assert.equal(page.plans.length, 1);
  assert.equal(page.plans[0].id, id);
  assert.equal(typeof page.plans[0].storage.flush, 'function', 'the planner gets the cloud store, not localStorage');
  assert.equal(page.el('si-password').value, '', 'the password box is cleared');
});

test('a wrong form shows the message and stays on sign-in', async () => {
  const page = await loadPage({ supabase: fakeSupabase() });
  page.el('si-email').value = 'nope';
  page.el('signin-form').listeners.submit({ preventDefault() {} });
  await page.settle();
  assert.deepEqual(page.visible(), ['signin']);
  assert.equal(page.el('signin-error').hidden, false);
  assert.equal(page.el('signin-error').textContent, 'Enter your email address.');
});

test('a new, empty account with nothing on the device starts at the profile form', async () => {
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' } }) });
  assert.deepEqual(page.visible(), ['profile']);
});

test('a new account on a device with saved profiles offers the import, and importing copies only that profile', async () => {
  const local = memStorage();
  const id = seedProfile(local);
  const supabase = fakeSupabase({ user: { id: 'u1' } });
  const page = await loadPage({ supabase, local });
  assert.deepEqual(page.visible(), ['picker']);
  assert.match(page.el('picker-list').innerHTML, /Ana/);
  page.el('picker-list').listeners.click({ target: { closest: () => ({ dataset: { pick: id } }) } });
  await page.settle();
  await page.settle();
  assert.deepEqual(page.visible(), ['main']);
  assert.equal(supabase.rows.get('flexweek:current'), id);
  assert.ok(supabase.rows.has(`flexweek:profile:${id}`));
  assert.ok(supabase.rows.has(`flexweek:week:${id}`));
  assert.ok(local.data.has(`flexweek:profile:${id}`), 'nothing on the device is deleted');
});

test('"Start fresh instead" skips the import', async () => {
  const local = memStorage();
  seedProfile(local);
  const supabase = fakeSupabase({ user: { id: 'u1' } });
  const page = await loadPage({ supabase, local });
  page.el('picker-new').listeners.click();
  assert.deepEqual(page.visible(), ['profile']);
  assert.equal(supabase.rows.size, 0);
});

test('an account that already has data is never offered the import', async () => {
  const local = memStorage();
  seedProfile(local);
  const rows = new Map();
  const seeded = memStorage();
  const id = seedProfile(seeded);
  for (const [k, v] of seeded.data) rows.set(k, JSON.parse(v));
  rows.set('flexweek:current', id);
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, rows }), local });
  assert.deepEqual(page.visible(), ['main']);
});

test('when the data cannot load, the app says so and offers Try again instead of an empty account', async () => {
  const page = await loadPage({ supabase: fakeSupabase({ user: { id: 'u1' }, failLoad: true }) });
  assert.deepEqual(page.visible(), ['status']);
  assert.match(page.el('status-text').textContent, /Couldn't load your data/);
  assert.equal(page.el('status-retry').hidden, false);
  assert.equal(page.el('status-signout').hidden, false);
});

test('Sign out waits for unsaved changes; if they cannot be sent it stays signed in and says why', async () => {
  // The import writes to the account; the fake server refuses every write.
  const local = memStorage();
  const id = seedProfile(local);
  const supabase = fakeSupabase({ user: { id: 'u1' }, failWrites: true });
  const page = await loadPage({ supabase, local });
  page.el('picker-list').listeners.click({ target: { closest: () => ({ dataset: { pick: id } }) } });
  await page.settle();
  assert.equal(page.el('workout-storage-error').hidden, false, 'the failed save is reported');
  await page.el('sign-out').listeners.click();
  assert.equal(page.reloaded(), 0);
  assert.equal(supabase.calls.some(([op]) => op === 'signOut'), false);
  assert.match(page.el('workout-storage-error').textContent, /sign out again/);
});

test('Sign out with everything saved signs out and reloads the page', async () => {
  const supabase = fakeSupabase({ user: { id: 'u1' } });
  const page = await loadPage({ supabase });
  await page.el('sign-out').listeners.click();
  assert.equal(supabase.calls.some(([op]) => op === 'signOut'), true);
  assert.equal(page.reloaded(), 1);
});
