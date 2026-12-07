const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Runs the planner's inline script against a small fake page, on a fixed Friday.
// Pass the `data` of an earlier page to reopen the app on the same device.
function loadPlanner(data = new Map(), clock = new Date(2026, 10, 13, 12)) {
  const html = fs.readFileSync(require.resolve('../docs/app/index.html'), 'utf8');
  // Skip the PostHog analytics snippet; run the planner's own inline script.
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1]).find((s) => !s.includes('posthog'));
  const elements = new Map();
  const documentListeners = {};
  const document = {
    hidden: false,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', hidden: false, listeners: {}, attributes: {},
        addEventListener(type, listener) { this.listeners[type] = listener; },
        setAttribute(k, v) { this.attributes[k] = v; } });
      return elements.get(id);
    },
    addEventListener(type, listener) { documentListeners[type] = listener; },
  };
  const WW = require('../docs/app/workoutweek.js');
  const storage = { getItem: (k) => data.get(k) || null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  const context = vm.createContext({ document, storage, window: {
    addEventListener() {},
    FlexWeek: require('../docs/app/coach.js'),
    FlexWeekWorkoutWeek: { ...WW, calendar: () => WW.calendar(clock),
      canEdit: (week, selected, day) => WW.canEdit(week, selected, day, clock) },
    FlexWeekCatalog: require('../docs/app/exercises.js'),
    FlexWeekWger: require('../docs/app/wger.js'), // set up on load; never called here
    FlexWeekHistory: require('../docs/app/history.js'),
  } });
  vm.runInContext(script, context);
  vm.runInContext("setBasePlan([{ type: 'upper', day: 0 }, { type: 'lower', day: 2 }, { type: 'full', day: 4 }], 'a', storage);", context);
  const el = (id) => elements.get(id) || document.getElementById(id);
  return {
    el, data, documentListeners,
    week: () => el('week').innerHTML,
    days: () => (el('week').innerHTML.match(/class="day"/g) || []).length,
    result: () => vm.runInContext('JSON.stringify(currentResult)', context),
    click: (id) => el(id).listeners.click(),
    pickDay: (day) => el('workout-day').listeners.click({ target: { closest: () => ({ dataset: { pickDay: String(day) } }) } }),
    run: (code) => vm.runInContext(code, context),
    // Typing in one of an exercise's boxes, and pressing "Save Logged Day".
    type: (exerciseId, field, value) => el('week').listeners.input({ target: { dataset: { logField: field, logExercise: exerciseId }, value } }),
    save: (day) => el('week').listeners.click({ target: {
      closest: (selector) => (selector === '[data-save-day]' ? { dataset: { saveDay: String(day) } } : null) } }),
    swap: (day, exercise, id) => el('week').listeners.click({ target: {
      closest: (selector) => selector === '[data-swap-day]' ? {
        dataset: { swapDay: String(day), swapSession: '0', swapExercise: String(exercise) }, value: id } : null } }),
    // Picking from "+ Add exercise…", and pressing an exercise's "✕ Remove".
    add: (day, id) => el('week').listeners.change({ target: { dataset: { addDay: String(day), addSession: '0' }, value: id } }),
    remove: (day, exercise) => el('week').listeners.click({ target: {
      closest: (selector) => (selector === '[data-remove]' ? { dataset: { remove: `${day}-0-${exercise}` } } : null) } }),
  };
}

const FRIDAY = '2026-11-13'; // day 4 of the fixed week of 2026-11-09
const fridayExercises = (page) => JSON.parse(page.result()).week[4].sessions[0].exercises;
const changeType = (page, day, type) => page.el('week').listeners.change({ target: { dataset: { typeDay: String(day) }, value: type } });
const history = (page) => JSON.parse(page.data.get('flexweek:history:a') || 'null');

test('exercise history shows the selected exercise’s saved logs and charts their weights in date order', () => {
  const data = new Map();
  const page = loadPlanner(data);
  const [lift, other] = fridayExercises(page);
  const store = require('../docs/app/history.js').createHistoryStore({
    getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value),
  });
  const result = (exercise, sets, reps, weight) => ({ id: exercise.id, name: exercise.name, sets, reps, weight });
  store.saveDay('a', '2026-10-30', { exercises: [result(lift, 3, 10, 90), result(other, 5, 12, 999)] });
  store.saveDay('a', '2026-11-06', { exercises: [result(lift, 4, 8, 100)] });
  store.saveDay('b', '2026-11-12', { exercises: [result(lift, 3, 10, 777)] });
  page.click('mode-log');
  page.type(lift.id, 'weight', '888');
  assert.match(page.week(), /data-info="4-0-0"[^>]*>i<\/button><button[^>]*data-exercise-history="4-0-0"/);
  const dialog = page.el('exercise-history');
  dialog.showModal = () => { dialog.open = true; };
  const plot = page.el('exercise-weight-plot');
  plot.width = 768;
  plot.height = 256;
  const dots = [];
  plot.getContext = () => ({
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    arc: (x, y) => dots.push([x, y]),
  });
  page.run("globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#000' })");
  const open = (index) => page.el('week').listeners.click({ target: {
    closest: (selector) => selector === '[data-exercise-history]' ? { dataset: { exerciseHistory: `4-0-${index}` } } : null,
  } });
  open(0);
  assert.equal(dialog.open, true);
  assert.equal(page.el('exercise-history-title').textContent, lift.name + ' history');
  const html = page.el('exercise-history-data').innerHTML;
  const table = html.slice(html.indexOf('<tbody>'));
  assert.match(table, /2026-11-06.*<td>4<\/td><td>8<\/td><td>100 lb.*2026-10-30.*<td>3<\/td><td>10<\/td><td>90 lb/);
  assert.doesNotMatch(html, /999|777|888/);
  assert.deepEqual(dots.map(([x]) => x), [12, 756]);
  assert.ok(dots[0][1] > dots[1][1], 'the heavier weight plots higher');
  open(2);
  assert.match(page.el('exercise-history-data').innerHTML, /No saved logs/);
});

test('current-week adjustment adds, drops and changes days, preserves logged days, and expires Monday', () => {
  const page = loadPlanner();
  page.click('mode-log');
  page.type(fridayExercises(page)[0].id, 'reps', '8');
  page.save(4);
  const before = JSON.parse(page.result());
  const savedHistory = history(page);
  const types = (p) => JSON.parse(p.result()).week.map((d) => d.sessions[0]?.type || '');

  assert.equal(page.run("saveWeekAdjustment('2026-11-09', ['', 'push', 'legs', '', 'pull', '', ''])"), '');
  assert.deepEqual(types(page), ['', 'push', 'legs', '', 'full', '', '']);
  assert.deepEqual(JSON.parse(page.result()).week[4], before.week[4]);
  assert.deepEqual(history(page), savedHistory);
  assert.match(page.el('plan').innerHTML, /Mon/);
  assert.doesNotMatch(page.el('plan').innerHTML, /Tue/);
  assert.deepEqual(types(loadPlanner(page.data)), types(page));

  const monday = loadPlanner(page.data, new Date(2026, 10, 16, 12));
  assert.deepEqual(types(monday), ['upper', '', 'lower', '', 'full', '', '']);
  assert.match(monday.run("saveWeekAdjustment('2026-11-09', Array(7).fill(''))"), /new week/);
  assert.deepEqual(types(monday), ['upper', '', 'lower', '', 'full', '', '']);
});

test('current-week adjustment keeps exercises on unchanged days and can clear the schedule', () => {
  const page = loadPlanner();
  page.click('mode-modify');
  page.remove(4, 0);
  const modified = JSON.parse(page.result()).week[4];
  assert.equal(page.run("saveWeekAdjustment('2026-11-09', ['', '', '', '', 'full', '', ''])"), '');
  assert.deepEqual(JSON.parse(page.result()).week[4], modified);
  assert.equal(page.run("saveWeekAdjustment('2026-11-09', Array(7).fill(''))"), '');
  assert.ok(JSON.parse(loadPlanner(page.data).result()).week.every((day) => day.sessions.length === 0));
});

test('rest-day shortcut waits for a type, then opens individual edits and saves for this week', () => {
  const page = loadPlanner();
  assert.equal(page.el('mode-add-day').hidden, true);
  page.pickDay(1);
  assert.equal(page.el('mode-add-day').hidden, false);
  assert.equal(page.el('mode-modify').hidden, true);
  const before = page.result();
  page.click('mode-add-day');
  assert.match(page.week(), /Modify entire day/);
  assert.match(page.week(), /<option value="" disabled selected>Choose a workout type/);
  assert.doesNotMatch(page.week(), /Edit individual exercises/);
  assert.equal(page.result(), before);
  page.click('day-back');
  assert.equal(page.result(), before);
  page.click('mode-add-day');
  changeType(page, 1, 'push');
  assert.match(page.week(), /Modify entire day[\s\S]*Edit individual exercises/);
  assert.match(page.week(), /data-add-day="1"/);
  assert.equal(JSON.parse(loadPlanner(page.data).result()).week[1].sessions[0].type, 'push');
  assert.deepEqual(JSON.parse(loadPlanner(page.data, new Date(2026, 10, 16, 12)).result()).week[1].sessions, []);
  page.click('day-done');
  assert.equal(page.el('mode-add-day').hidden, true);
  assert.equal(page.el('mode-modify').hidden, false);
});

test('only the marker legend remains above the planner, shown on the day preview and hidden while logging', () => {
  const page = loadPlanner();
  assert.equal(page.el('week-key').hidden, false);
  const html = fs.readFileSync(require.resolve('../docs/app/index.html'), 'utf8');
  assert.doesNotMatch(html, /week-strip-days|renderWeekStrip|This week<\/h2>/); // the seven "This week" tiles are gone

  page.pickDay(4);
  page.click('mode-log');
  assert.equal(page.el('week-key').hidden, true);
  page.type(fridayExercises(page)[0].id, 'reps', '8');
  page.save(4);
  page.click('day-back');
  assert.equal(page.el('week-key').hidden, false);
});

test('Base workout card lists the routine days; the picked day sits on the photo with its board', () => {
  const page = loadPlanner();
  const items = page.el('plan').innerHTML.split('<li').slice(1);
  // Base plan: Upper Mon, Lower Wed, Full Body Fri.
  assert.deepEqual(items.map((i) => (i.match(/base-list-day">([^<]*)</) || [])[1]), ['Mon', 'Wed', 'Fri']);
  assert.match(items[1], /Lower/);
  assert.doesNotMatch(page.el('plan').innerHTML, /<button/);

  // The fixed test day is Friday: the photo panel shows it as today, with its board and a count.
  assert.match(page.el('day-tag').textContent, /^Today · Friday/);
  assert.equal(page.el('day-title').textContent, 'Full Body');
  assert.match(page.el('day-meta').textContent, /^\d+ exercises$/);
  assert.match(page.el('day-hero').className, /on-photo has-board/);
  assert.match(page.week(), /Today's board/);

  // Another day: no "Today", the board is named after it. Logging drops the photo.
  page.pickDay(0);
  assert.match(page.el('day-tag').textContent, /^Monday/);
  assert.match(page.week(), /Monday's board/);
  page.pickDay(4);
  page.click('mode-log');
  assert.equal(page.el('day-hero').className, 'day-hero');
  page.type(fridayExercises(page)[0].id, 'reps', '8');
  page.save(4);
  page.click('day-back');
  assert.equal(page.el('day-meta').textContent, 'Logged ✓');
});

test('Your week day buttons: scheduled workout days are marked, and the picked day is the pressed one', () => {
  const page = loadPlanner();
  const buttons = () => page.el('workout-day').innerHTML.split('<button').slice(1);
  assert.deepEqual(buttons().map((b) => /class="scheduled"/.test(b)), [true, false, true, false, true, false, false]);
  page.pickDay(1);
  assert.deepEqual(buttons().map((b) => /aria-pressed="true"/.test(b)), [false, true, false, false, false, false, false]);
});

test('whole-day type replacement uses defaults, clears edits and drafts, survives reload and expires with the week', () => {
  const page = loadPlanner();
  const original = JSON.parse(page.result());
  page.click('mode-modify');
  page.remove(4, 0);
  page.click('mode-log');
  page.type(fridayExercises(page)[0].id, 'reps', '12');
  page.click('mode-modify');
  page.click('mode-modify');
  changeType(page, 4, 'legs');
  const result = JSON.parse(page.result());
  const defaults = require('../docs/app/coach.js').adjustWeek({ basePlan: [{ type: 'legs', day: 4 }], daysAvailable: 1, equipment: 'full', preserveDays: true });
  assert.deepEqual(result.week[4].sessions, defaults.week[4].sessions);
  assert.deepEqual(result.week[0], original.week[0]);
  assert.equal(page.data.has('flexweek:draft:a:2026-11-13'), false);
  assert.equal(result.changes.filter((c) => c.day === 4).length, 1);
  assert.match(page.el('changes').innerHTML, /Changed Fri to Legs/);
  const reopened = loadPlanner(page.data);
  assert.equal(JSON.parse(reopened.result()).week[4].sessions[0].type, 'legs');
  reopened.click('mode-log');
  assert.doesNotMatch(reopened.week(), /value="12"/);
  assert.doesNotMatch(reopened.week(), /data-type-day/);
  reopened.run("workoutStore = WW.createWorkoutStore(storage); workoutStore.load = () => null; openWorkout();");
  assert.equal(JSON.parse(reopened.result()).week[4].sessions[0].type, 'full', 'a week without a saved record uses the base');
});

test('type changes refuse logged, unselected, invalid and log-mode requests', () => {
  const page = loadPlanner();
  page.click('mode-modify');
  assert.match(page.week(), /data-type-day="4"/);
  for (const [day, type] of [[1, 'legs'], [0, 'legs'], [4, 'invalid']]) {
    const before = page.result();
    changeType(page, day, type);
    assert.equal(page.result(), before);
  }
  page.click('mode-log');
  const before = page.result();
  changeType(page, 4, 'legs');
  assert.equal(page.result(), before);
  page.type(fridayExercises(page)[0].id, 'reps', '8');
  page.save(4);
  const saved = page.result();
  const savedHistory = page.data.get('flexweek:history:a');
  page.click('mode-modify');
  changeType(page, 4, 'legs');
  assert.equal(page.result(), saved);
  assert.equal(page.data.get('flexweek:history:a'), savedHistory);
  assert.doesNotMatch(page.week(), /data-type-day/);
});

test('saving base workout discards temporary types even when base is unchanged; logged days stay final', () => {
  const page = loadPlanner();
  const base = "[{ type: 'upper', day: 0 }, { type: 'lower', day: 2 }, { type: 'full', day: 4 }]";
  page.click('mode-modify');
  changeType(page, 4, 'legs');
  page.run(`setBasePlan(${base}, 'a', storage, true);`);
  assert.equal(JSON.parse(page.result()).week[4].sessions[0].type, 'full');
  page.click('mode-modify');
  assert.doesNotMatch(page.el('changes').innerHTML, /Changed Fri/);
  page.pickDay(4);
  page.click('mode-modify');
  changeType(page, 4, 'pull');
  page.run("setBasePlan([{ type: 'push', day: 0 }, { type: 'lower', day: 2 }, { type: 'full', day: 4 }], 'a', storage);");
  assert.equal(JSON.parse(page.result()).week[4].sessions[0].type, 'full', 'changed base detected on reopening');
  page.pickDay(4);
  page.click('mode-modify');
  changeType(page, 4, 'legs');
  page.click('mode-log');
  page.type(fridayExercises(page)[0].id, 'reps', '8');
  page.save(4);
  page.run(`setBasePlan(${base}, 'a', storage, true);`);
  assert.equal(JSON.parse(page.result()).week[4].sessions[0].type, 'legs');
});

test('the planner opens on a date preview with separate start and edit actions', () => {
  const page = loadPlanner();
  assert.equal((page.el('workout-day').innerHTML.match(/data-pick-day/g) || []).length, 7);
  assert.match(page.el('workout-day').innerHTML, /data-pick-day="4" aria-pressed="true"/);
  assert.doesNotMatch(page.week(), /data-swap-day|data-log-field/);
  assert.equal(page.el('day-actions').hidden, false);
  page.pickDay(1);
  assert.equal(page.el('day-actions').hidden, false);
  assert.equal(page.el('mode-log').hidden, true);
  assert.equal(page.el('mode-add-day').hidden, false);
  assert.match(page.el('day-meta').textContent, /Nothing scheduled/);
  assert.equal(page.week(), ''); // no board on a rest day
});

test('log view allows swapping and adding while keeping drafts tied to the original exercises', () => {
  const page = loadPlanner();
  page.click('mode-modify');
  changeType(page, 4, 'push');
  page.click('day-done');
  page.click('mode-log');
  assert.equal(page.days(), 1);
  assert.equal(page.el('changes-card').hidden, true);
  assert.match(page.week(), /data-swap-day="4"/);
  assert.match(page.week(), /<h3>Barbell Bench Press<\/h3><button[^>]*data-swap-toggle="swap-4-0-0"[^>]*aria-expanded="false"/);
  assert.match(page.week(), /id="swap-4-0-0" class="swap-options" hidden/);
  const options = page.el('swap-4-0-0');
  options.hidden = true;
  options.querySelector = () => ({ focus() {} });
  const toggle = page.el('swap-button');
  toggle.dataset = { swapToggle: 'swap-4-0-0' };
  const clickSwap = () => page.el('week').listeners.click({ target: {
    closest: (selector) => selector === '[data-swap-toggle]' ? toggle : null } });
  clickSwap();
  assert.equal(options.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  clickSwap();
  assert.equal(options.hidden, true);
  assert.match(page.week(), /data-add-day="4"/);
  assert.doesNotMatch(page.week(), /data-remove|data-type-day/);
  assert.match(page.week(), /class="info-btn"/);
  const [exercise, retained] = fridayExercises(page);
  const catalog = require('../docs/app/exercises.js').EXERCISES;
  const replacement = catalog.find((e) => e.name === 'Back Squat');
  const added = catalog.find((e) => e.name === 'Pull-Up');
  const menu = page.week().match(/id="swap-4-0-0"[^>]*>([\s\S]*?)<\/div>/)[1];
  const [compatible] = menu.trim().split('</details>');
  assert.match(compatible, /^<details><summary>Compatible push exercises<\/summary>[\s\S]*Incline/);
  assert.doesNotMatch(compatible, /Back Squat|Pull-Up/);
  assert.match(menu, /<summary>Quadriceps<\/summary>(?:(?!<\/details>)[\s\S])*Back Squat/);
  assert.ok(!menu.includes(`value="${retained.id}"`));
  page.type(exercise.id, 'reps', '8');
  page.type(retained.id, 'reps', '12');
  page.swap(4, 0, retained.id);
  assert.equal(fridayExercises(page)[0].id, exercise.id);
  page.swap(4, 0, replacement.id);
  page.add(4, added.id);
  page.remove(4, 1);
  assert.equal(fridayExercises(page)[0].id, replacement.id);
  assert.equal(fridayExercises(page)[1].id, retained.id);
  assert.equal(fridayExercises(page).at(-1).id, added.id);
  assert.doesNotMatch(page.week(), /value="8"/);
  assert.match(page.week(), /value="12"/);
  page.swap(4, 0, exercise.id);
  page.documentListeners.visibilitychange();
  page.click('day-back');
  assert.match(page.el('day-tag').textContent, /Friday/);
  page.click('mode-modify');
  assert.doesNotMatch(page.week(), /data-log-field/);
  assert.match(page.week(), /data-swap-day="4"/);
  page.click('day-done');
  page.click('mode-log');
  assert.match(page.week(), /value="8"/);
  page.save(4);
  assert.doesNotMatch(page.week(), /data-swap-day|data-add-day/);
});

test('logging shows Sets, Reps and Weight boxes with "–" the first time, and a Save button', () => {
  const page = loadPlanner();
  assert.doesNotMatch(page.week(), /data-log-field|data-save-day/, 'Modify mode has no boxes');
  page.click('mode-log');
  const [first] = fridayExercises(page);
  for (const field of ['sets', 'reps', 'weight']) {
    assert.match(page.week(), new RegExp(`data-log-field="${field}" data-log-exercise="${first.id}" value="" placeholder="–"`));
  }
  assert.match(page.week(), /data-save-day="4"/);
  page.pickDay(1); // rest day: nothing to save
  assert.doesNotMatch(page.week(), /data-save-day/);
});

test('the grey placeholder is the last logged result of the exercise now in the row, also after a swap', () => {
  const data = new Map();
  let page = loadPlanner(data);
  const [first] = fridayExercises(page);
  const choice = require('../docs/app/coach.js').exerciseAlternatives(first.id, 'full')[0];
  data.set('flexweek:history:a', JSON.stringify({ version: 1, days: {
    '2026-11-02': { exercises: [{ id: choice.id, name: choice.name, sets: 4, reps: 6, weight: 95 }] },
  } }));
  page = loadPlanner(data);
  page.click('mode-log');
  assert.match(page.week(), new RegExp(`data-log-exercise="${first.id}" value="" placeholder="–"`));
  page.click('mode-modify');
  page.swap(4, 0, choice.id);
  page.click('mode-log');
  assert.equal(fridayExercises(page)[0].id, choice.id);
  assert.match(page.week(), new RegExp(`data-log-field="sets" data-log-exercise="${choice.id}" value="" placeholder="4"`));
  assert.match(page.week(), new RegExp(`data-log-field="reps" data-log-exercise="${choice.id}" value="" placeholder="6"`));
  assert.match(page.week(), new RegExp(`data-log-field="weight" data-log-exercise="${choice.id}" value="" placeholder="95"`));
});

test('typed numbers survive a reload, and saving stores only exercises with reps or weight above 0', () => {
  const data = new Map();
  let page = loadPlanner(data);
  page.click('mode-log');
  const [a, b, c] = fridayExercises(page);
  page.type(a.id, 'reps', '8');
  page.type(a.id, 'weight', '135');
  page.type(b.id, 'sets', '4');
  page.type(b.id, 'reps', '12'); // bodyweight: no weight
  page.type(c.id, 'reps', '0');
  page.type(c.id, 'weight', '0'); // both 0: skipped
  page = loadPlanner(data); // reopen the app
  page.click('mode-log');
  assert.match(page.week(), new RegExp(`data-log-field="weight" data-log-exercise="${a.id}" value="135"`));
  page.save(4);
  const day = history(page).days[FRIDAY];
  assert.deepEqual(day.exercises, [
    { id: a.id, name: a.name, sets: a.sets, reps: 8, weight: 135 }, // blank Sets: the planned sets
    { id: b.id, name: b.name, sets: 4, reps: 12, weight: 0 },
  ]);
  assert.equal(day.day, 4);
  assert.equal(data.has(`flexweek:draft:a:${FRIDAY}`), false, 'the draft is cleared');
});

test('a saved day is final: no boxes, no Save button and no swaps, in both modes', () => {
  const page = loadPlanner();
  page.click('mode-log');
  const [a, b] = fridayExercises(page);
  page.type(a.id, 'reps', '8');
  page.type(a.id, 'weight', '135');
  page.save(4);
  assert.match(page.week(), /Logged ✓/);
  assert.match(page.week(), /3 sets × 8 reps · 135 lb/);
  assert.match(page.week(), /Skipped/);
  assert.match(page.week(), new RegExp(`saved for ${FRIDAY} and is final`));
  assert.doesNotMatch(page.week(), /data-log-field|data-save-day|data-swap-day="4"/);
  const before = page.result();
  const choice = require('../docs/app/coach.js').exerciseAlternatives(b.id, 'full')[0];
  page.swap(4, 1, choice.id);
  assert.equal(page.result(), before, 'a swap aimed at the saved day is refused');
  page.save(4);
  assert.equal(history(page).days[FRIDAY].exercises.length, 1, 'saving again changes nothing');
  page.click('day-back');
  assert.equal(page.el('mode-log').textContent, 'View saved workout');
  page.click('mode-log');
  assert.match(page.week(), /Logged ✓/);
  assert.doesNotMatch(page.week(), /data-swap-day="4"/);
});

test('bad numbers or an empty day show a message and save nothing', () => {
  const page = loadPlanner();
  page.click('mode-log');
  const [a] = fridayExercises(page);
  page.save(4);
  assert.match(page.week(), /Enter Reps or Weight for at least one exercise/);
  page.type(a.id, 'reps', '8.5');
  page.save(4);
  assert.match(page.week(), new RegExp(`${a.name}: Reps must be a whole number from 0 to 100\.`));
  assert.equal(history(page), null);
  page.type(a.id, 'reps', '8');
  page.save(4);
  assert.equal(history(page).days[FRIDAY].exercises[0].reps, 8);
  assert.doesNotMatch(page.week(), /role="alert"/);
});

test('editing the base workout never changes a logged day', () => {
  const page = loadPlanner();
  page.click('mode-log');
  const logged = fridayExercises(page);
  page.type(logged[0].id, 'reps', '8');
  page.save(4);
  page.run("setBasePlan([{ type: 'upper', day: 0 }, { type: 'lower', day: 2 }, { type: 'lower', day: 4 }], 'a', storage);");
  assert.deepEqual(fridayExercises(page), logged, 'Friday stays as it was done');
  page.run("setBasePlan([{ type: 'upper', day: 0 }, { type: 'legs', day: 2 }, { type: 'full', day: 4 }], 'a', storage);");
  assert.equal(JSON.parse(page.result()).week[2].sessions[0].type, 'legs', 'days not logged still follow the base workout');
});

test('only editing shows Remove buttons and Add on the selected day', () => {
  const page = loadPlanner(); // Friday is selected
  for (const mode of ['mode-modify']) {
    page.click(mode);
    assert.match(page.week(), /data-remove="4-0-0"/, mode);
    assert.match(page.week(), /data-add-day="4" data-add-session="0"/, mode);
    assert.doesNotMatch(page.week(), /data-remove="0-|data-add-day="0"/, 'other days stay read-only');
  }
  page.pickDay(1); // rest day: adding there would create a new workout day (a later step)
  assert.doesNotMatch(page.week(), /data-add-day|data-remove/);
  page.pickDay(4);
  page.click('mode-modify');
  const ids = fridayExercises(page).map((e) => e.id);
  const menu = page.week().slice(page.week().indexOf('data-add-day'));
  assert.ok(ids.every((id) => !menu.includes(`value="${id}"`)), 'exercises already in the day are not offered');
  assert.match(menu, /<optgroup label="Chest">/);
});

test('adding in Edit makes the exercise available when logging', () => {
  const page = loadPlanner();
  page.click('mode-log');
  const curl = require('../docs/app/exercises.js').EXERCISES.find((e) => e.name === 'Barbell Curl');
  const before = fridayExercises(page).length;
  page.click('mode-modify');
  page.add(4, curl.id);
  const after = fridayExercises(page);
  assert.equal(after.length, before + 1);
  assert.deepEqual(after.at(-1), { id: curl.id, name: 'Barbell Curl', group: 'upper', sets: 3, addReason: 'Added by you.' });
  page.click('mode-log');
  assert.match(page.week(), new RegExp(`data-log-field="reps" data-log-exercise="${curl.id}"`));
  page.click('mode-modify');
  assert.match(page.week(), /Added by you\./);
  assert.ok(!page.week().slice(page.week().indexOf('data-add-day')).includes(`value="${curl.id}"`), 'no second copy offered');
  page.click('mode-modify');
  page.add(4, curl.id);
  assert.equal(fridayExercises(page).length, before + 1, 'adding it twice is refused');
  const saved = JSON.parse(page.data.get('flexweek:workouts:a:2026-11-09')).result;
  assert.equal(saved.week[4].sessions[0].exercises.at(-1).id, curl.id, 'saved for this week');
  assert.deepEqual(saved.changes.filter((c) => c.kind === 'manual').map((c) => c.text), ['Added Barbell Curl to Fri Full Body.']);
  page.click('mode-modify');
  assert.match(page.el('changes').innerHTML, /Your edit<\/span>Added Barbell Curl to Fri Full Body\./);
});

test('removing keeps at least one exercise, and add/remove of the same exercise cancel out', () => {
  const page = loadPlanner();
  const [first, ...rest] = fridayExercises(page);
  page.click('mode-modify');
  page.remove(4, 0);
  assert.deepEqual(fridayExercises(page).map((e) => e.id), rest.map((e) => e.id));
  assert.match(page.el('changes').innerHTML, new RegExp(`Removed ${first.name} from Fri Full Body\.`));
  page.add(4, first.id); // put it back
  const manual = () => JSON.parse(page.result()).changes.filter((c) => c.kind === 'manual');
  assert.deepEqual(manual(), [], 'adding back what was removed leaves no edit listed');
  while (fridayExercises(page).length > 1) page.remove(4, 0);
  assert.doesNotMatch(page.week(), /data-remove="4-/, 'the last exercise has no Remove button');
  const last = page.result();
  page.click('mode-modify');
  page.remove(4, 0);
  assert.equal(page.result(), last, 'and removing it anyway is refused');
});

test('a logged day refuses adds and removes; base workout edits keep hand edits on unchanged days', () => {
  const page = loadPlanner();
  const curl = require('../docs/app/exercises.js').EXERCISES.find((e) => e.name === 'Barbell Curl');
  page.click('mode-modify');
  page.add(4, curl.id);
  page.run("setBasePlan([{ type: 'upper', day: 0 }, { type: 'legs', day: 2 }, { type: 'full', day: 4 }], 'a', storage);");
  assert.equal(fridayExercises(page).at(-1).id, curl.id, 'Friday is still Full Body, so the added curl stays');
  assert.match(page.el('changes').innerHTML, /Added Barbell Curl to Fri Full Body\./);
  page.pickDay(4);
  page.click('mode-log');
  page.type(curl.id, 'reps', '10');
  page.save(4);
  const done = page.result();
  page.add(4, require('../docs/app/exercises.js').EXERCISES.find((e) => e.name === 'Hammer Curl').id);
  page.click('mode-modify');
  page.remove(4, 0);
  assert.equal(page.result(), done);
  assert.doesNotMatch(page.week(), /data-remove|data-add-day/);
});

test('saved workout text from storage is shown as text, never run as HTML', () => {
  // Another page on the same github.io origin could write this device's FlexWeek storage.
  const first = loadPlanner();
  const key = 'flexweek:workouts:a:2026-11-09';
  const record = JSON.parse(first.data.get(key));
  const attack = '<img src=x onerror=alert(1)>';
  record.result.week[4].sessions[0].exercises[0].name = attack;
  record.result.week[4].sessions[0].exercises[0].swapReason = attack;
  record.result.week[4].sessions[0].label = attack;
  record.result.week[4].activities = [attack];
  record.result.changes.push({ kind: 'manual', day: 4, text: attack });
  record.result.notes.push(attack);
  first.data.set(key, JSON.stringify(record));
  const page = loadPlanner(first.data);
  page.click('mode-modify');
  const shown = page.week() + page.el('changes').innerHTML;
  assert.doesNotMatch(shown, /<img/);
  assert.match(shown, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

// Pressing lb or kg on the logging screen.
const pressUnit = (page, unit, id) => page.el('week').listeners.click({ target: {
  closest: (selector) => (selector === '[data-weight-unit]' ? { dataset: { weightUnit: unit, unitExercise: id } } : null) } });

test('each exercise keeps its draft unit across reloads and mixed units save in lb', () => {
  const page = loadPlanner();
  page.click('mode-log');
  const id = fridayExercises(page)[0].id;
  const second = fridayExercises(page)[1].id;
  assert.match(page.week(), /Weight \(lb\)/);
  assert.match(page.week(), /data-weight-unit="lb"[^>]*aria-pressed="true"/);
  page.type(id, 'reps', '5');
  page.type(id, 'weight', '100');
  page.type(second, 'reps', '8');
  page.type(second, 'weight', '75');
  const draft = () => JSON.parse(page.data.get(`flexweek:draft:a:${FRIDAY}`))[id];

  pressUnit(page, 'kg', id);
  assert.match(page.week(), /Weight \(kg\)/);
  assert.match(page.week(), /data-weight-unit="kg"[^>]*aria-pressed="true"/);
  assert.equal(draft().weight, '45.36', 'the typed 100 lb is now shown in kg');
  assert.deepEqual(JSON.parse(page.data.get(`flexweek:draft:a:${FRIDAY}`))[second], { reps: '8', weight: '75', unit: 'lb' });
  pressUnit(page, 'lb', id);
  assert.equal(draft().weight, '100', 'and back without drifting');

  pressUnit(page, 'kg', id);
  const reopened = loadPlanner(page.data);
  reopened.click('mode-log');
  assert.match(reopened.week(), /data-weight-unit="kg"[^>]*aria-pressed="true"/, 'the choice is remembered');
  assert.match(reopened.week(), /data-weight-unit="lb"[^>]*aria-pressed="true"/);
  reopened.save(4);
  const [saved, savedSecond] = history(reopened).days[FRIDAY].exercises;
  assert.ok(Math.abs(saved.weight - 100) < 0.01, `saved in lb: ${saved.weight}`);
  assert.equal(savedSecond.weight, 75);
  assert.match(reopened.week(), /100 lb \(45\.4 kg\)/);
  assert.doesNotMatch(reopened.week(), /data-unit-exercise/);
  assert.equal(reopened.data.has(`flexweek:draft:a:${FRIDAY}`), false, 'no draft is written for a saved day');
});

test('the lb/kg switch starts on kg for a cm/kg profile, and Last logged shows both units', () => {
  const data = new Map([['flexweek:profile:a', JSON.stringify({ profile: { units: 'metric' } })]]);
  const page = loadPlanner(data);
  page.click('mode-log');
  assert.match(page.week(), /Weight \(kg\)/);
  const id = fridayExercises(page)[0].id;
  page.type(id, 'reps', '8');
  page.type(id, 'weight', '60');
  page.save(4);
  assert.ok(Math.abs(history(page).days[FRIDAY].exercises[0].weight - 132.277) < 0.01, '60 kg is saved as lb');

  // A week later the same exercise shows last time's weight in kg, with lb in brackets.
  const next = loadPlanner(page.data, new Date(2026, 10, 20, 12));
  next.click('mode-log');
  assert.match(next.week(), /Last logged · 3 sets × 8 reps · 60 kg \(132\.3 lb\)|Last logged · \d+ sets × 8 reps · 60 kg \(132\.3 lb\)/);
  assert.match(next.week(), /placeholder="60"/);
});

test('a kg weight over the limit is refused with the kg limit', () => {
  const data = new Map([['flexweek:weightUnit:a', 'kg']]);
  const page = loadPlanner(data);
  page.click('mode-log');
  const id = fridayExercises(page)[0].id;
  page.type(id, 'reps', '5');
  page.type(id, 'weight', '950');
  page.save(4);
  assert.match(page.week(), /Weight \(kg\) must be a number from 0 to 907/);
  assert.equal(history(page), null);
});
