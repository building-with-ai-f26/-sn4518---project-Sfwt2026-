const test = require('node:test');
const assert = require('node:assert/strict');
const { dateOf, readResult, createHistoryStore, summarizeActivity } = require('../docs/app/history.js');
const H = require('../docs/app/history.js');

const memory = () => {
  const data = new Map();
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
};
const bench = { id: 'Barbell_Bench_Press', name: 'Barbell Bench Press' };
const dbBench = { id: 'Dumbbell_Bench_Press', name: 'Dumbbell Bench Press' };

test('activity charts count types in the last 30 days and saved dates in four Monday weeks', () => {
  const days = [
    { date: '2026-10-26', workoutTypes: ['lower'] },
    { date: '2026-10-27', workoutTypes: ['upper'] },
    { date: '2026-11-02', workoutTypes: ['upper', 'upper', 'lower'] },
    { date: '2026-11-08', workoutTypes: ['lower'] },
    { date: '2026-11-09' },
    { date: '2026-11-23', workoutTypes: ['upper'] },
    { date: '2026-11-25', workoutTypes: 'unknown' },
    { date: '2026-11-26', workoutTypes: ['lower'] },
  ];
  const stats = summarizeActivity(days, '2026-11-25', '2026-11-23', ['upper', 'lower', 'full']);
  assert.deepEqual(stats.counts, { upper: 3, lower: 2, full: 0 });
  assert.equal(stats.unspecified, 2);
  assert.deepEqual(stats.weeks.map(({ start, logged }) => [start, logged]), [
    ['2026-11-02', 2], ['2026-11-09', 1], ['2026-11-16', 0], ['2026-11-23', 2],
  ]);
});

test('history list orders dates, isolates profiles and preserves workout types without guessing legacy types', () => {
  const storage = memory();
  const store = createHistoryStore(storage);
  const day = { week: '2026-11-16', day: 0, exercises: [{ ...bench, sets: 3, reps: 8, weight: 135 }] };
  store.saveDay('a', '2026-11-16', day);
  store.saveDay('a', '2026-11-20', { ...day, day: 4, workoutTypes: ['upper'] });
  store.saveDay('b', '2026-11-21', day);
  const list = store.listDays('a');
  assert.deepEqual(list.map((d) => d.date), ['2026-11-20', '2026-11-16']);
  assert.deepEqual(list[0].workoutTypes, ['upper']);
  assert.equal(list[1].workoutTypes, undefined);
  assert.deepEqual(store.listDays('unknown'), []);
  storage.setItem('flexweek:history:broken', '{');
  assert.deepEqual(store.listDays('broken'), []);
});

test('dateOf gives the date of the picked weekday, across month and year ends', () => {
  assert.equal(dateOf('2026-11-16', 0), '2026-11-16');
  assert.equal(dateOf('2026-11-16', 4), '2026-11-20');
  assert.equal(dateOf('2026-11-30', 2), '2026-12-02');
  assert.equal(dateOf('2026-12-28', 6), '2027-01-03');
});

test('reps and weight both 0 or blank skip the exercise; either above 0 is saved', () => {
  assert.deepEqual(readResult({ sets: '', reps: '', weight: '' }, 3), { ok: true, result: null });
  assert.deepEqual(readResult({ sets: '4', reps: '0', weight: '0' }, 3), { ok: true, result: null });
  assert.deepEqual(readResult({ reps: '8', weight: '135' }, 3), { ok: true, result: { sets: 3, reps: 8, weight: 135 } }, 'blank Sets means the planned sets');
  assert.deepEqual(readResult({ sets: '4', reps: '12', weight: '' }, 3), { ok: true, result: { sets: 4, reps: 12, weight: 0 } }, 'bodyweight: reps only');
  assert.deepEqual(readResult({ sets: '2', reps: '', weight: '47.5' }, 3), { ok: true, result: { sets: 2, reps: 0, weight: 47.5 } });
});

test('impossible numbers are rejected with a message', () => {
  for (const typed of [{ reps: '8.5' }, { reps: '-1' }, { reps: '101' }, { weight: '2001' }, { weight: 'abc' },
    { sets: '0', reps: '8' }, { sets: '2.5', reps: '8' }, { sets: '21', reps: '8' }]) {
    const r = readResult(typed, 3);
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.match(r.error, /must be/);
  }
});

test('each person has their own history, and a saved day is final', () => {
  const storage = memory();
  const store = createHistoryStore(storage);
  const day = { week: '2026-11-16', day: 4, exercises: [{ ...bench, sets: 3, reps: 8, weight: 135 }] };
  assert.equal(store.saveDay('a', '2026-11-20', day), true);
  assert.equal(store.loadDay('a', '2026-11-20').exercises[0].weight, 135);
  assert.equal(store.loadDay('b', '2026-11-20'), null, 'another person sees nothing');
  assert.equal(store.lastResult('b', bench.id), null);
  const again = { ...day, exercises: [{ ...bench, sets: 3, reps: 8, weight: 999 }] };
  assert.equal(store.saveDay('a', '2026-11-20', again), false, 'the same date cannot be saved twice');
  assert.equal(store.loadDay('a', '2026-11-20').exercises[0].weight, 135);
  assert.equal(store.saveDay('a', '2026-11-21', { ...day, exercises: [] }), false, 'an empty day is not saved');
  assert.equal(store.saveDay('a', 'Friday', day), false);
});

test('lastResult finds the latest logged date for that exercise, whatever the order of saving', () => {
  const store = createHistoryStore(memory());
  store.saveDay('a', '2026-11-20', { week: '2026-11-16', day: 4, exercises: [{ ...bench, sets: 3, reps: 8, weight: 145 }] });
  store.saveDay('a', '2026-11-16', { week: '2026-11-16', day: 0, exercises: [{ ...bench, sets: 3, reps: 8, weight: 135 }, { ...dbBench, sets: 3, reps: 10, weight: 50 }] });
  assert.deepEqual(store.lastResult('a', bench.id), { date: '2026-11-20', sets: 3, reps: 8, weight: 145 });
  assert.deepEqual(store.lastResult('a', dbBench.id), { date: '2026-11-16', sets: 3, reps: 10, weight: 50 });
  assert.equal(store.lastResult('a', 'Pull-Up'), null);
});

test('unreadable history reads as empty instead of breaking the app', () => {
  const storage = memory();
  const store = createHistoryStore(storage);
  for (const bad of ['{', '[]', '{"version":2,"days":{}}', '{"version":1,"days":[]}']) {
    storage.setItem('flexweek:history:a', bad);
    assert.equal(store.loadDay('a', '2026-11-20'), null);
    assert.equal(store.lastResult('a', bench.id), null);
  }
  storage.setItem('flexweek:history:a', JSON.stringify({ version: 1, days: {
    '2026-11-20': { exercises: [{ ...bench, sets: 3, reps: 'eight', weight: 135 }] },
    '2026-11-19': { exercises: 'nope' },
    '2026-11-18': { exercises: [{ ...bench, sets: 3, reps: 6, weight: 155 }] },
  } }));
  assert.deepEqual(store.lastResult('a', bench.id), { date: '2026-11-18', sets: 3, reps: 6, weight: 155 }, 'bad entries are skipped');
  assert.deepEqual(store.loadDay('a', '2026-11-20').exercises, []);
});

test('typed numbers are kept as a draft per person and date until cleared', () => {
  const storage = memory();
  const store = createHistoryStore(storage);
  assert.deepEqual(store.loadDraft('a', '2026-11-20'), {});
  store.saveDraft('a', '2026-11-20', { [bench.id]: { sets: '', reps: '8', weight: '135' } });
  assert.deepEqual(store.loadDraft('a', '2026-11-20'), { [bench.id]: { sets: '', reps: '8', weight: '135' } });
  assert.deepEqual(store.loadDraft('b', '2026-11-20'), {});
  assert.deepEqual(store.loadDraft('a', '2026-11-19'), {});
  store.clearDraft('a', '2026-11-20');
  assert.deepEqual(store.loadDraft('a', '2026-11-20'), {});
  storage.setItem('flexweek:draft:a:2026-11-20', '{');
  assert.deepEqual(store.loadDraft('a', '2026-11-20'), {});
});

test('lb/kg: weights are saved in lb and shown in the chosen unit with the other in brackets', () => {
  assert.equal(H.formatWeight(135, 'lb'), '135 lb (61.2 kg)');
  assert.equal(H.formatWeight(135, 'kg'), '61.2 kg (135 lb)');
  assert.equal(H.formatWeight(H.toLb(60, 'kg'), 'kg'), '60 kg (132.3 lb)');
  assert.equal(H.formatWeight(0, 'kg'), '0 kg', 'bodyweight: no brackets');
  assert.equal(H.formatWeight(100), '100 lb (45.4 kg)', 'lb when no unit is given');
  assert.equal(H.fromLb(H.toLb(42.5, 'kg'), 'kg'), 42.5);
  assert.equal(H.toLb(100, 'lb'), 100);
});

test('readResult reads the Weight box in the chosen unit, with that unit\'s limit', () => {
  const kg = H.readResult({ reps: '5', weight: '60' }, 3, 'kg');
  assert.equal(kg.ok, true);
  assert.ok(Math.abs(kg.result.weight - 132.277) < 0.001);
  assert.deepEqual(H.readResult({ reps: '5', weight: '60' }, 3).result, { sets: 3, reps: 5, weight: 60 }, 'lb by default');
  assert.deepEqual(H.readResult({ reps: '5', weight: '950' }, 3, 'kg'), { ok: false, error: 'Weight (kg) must be a number from 0 to 907.' });
  assert.equal(H.readResult({ reps: '5', weight: '950' }, 3, 'lb').ok, true);
});

test('the lb/kg choice is saved per person; unset, it follows the profile\'s units', () => {
  const data = new Map();
  const s = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  const store = H.createHistoryStore(s);
  assert.equal(store.preferredUnit('a'), 'lb', 'no profile: lb');
  data.set('flexweek:profile:a', JSON.stringify({ profile: { units: 'metric' } }));
  data.set('flexweek:profile:b', JSON.stringify({ profile: { units: 'imperial' } }));
  assert.equal(store.preferredUnit('a'), 'kg');
  assert.equal(store.preferredUnit('b'), 'lb');
  store.saveUnit('a', 'lb');
  store.saveUnit('b', 'stone'); // ignored
  assert.equal(store.preferredUnit('a'), 'lb', 'a saved choice wins');
  assert.equal(store.loadUnit('b'), null);
  data.set('flexweek:weightUnit:b', 'grams');
  assert.equal(store.preferredUnit('b'), 'lb', 'an unreadable choice falls back');
});
