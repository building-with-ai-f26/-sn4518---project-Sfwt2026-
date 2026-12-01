/*
 * Workout history: what each person actually did, saved on this device only (localStorage).
 * - dateOf:      the calendar date of a weekday in a week (Monday '2026-11-16' + 4 → Friday '2026-11-20').
 * - readResult:  turns one exercise's three boxes (Sets, Reps, Weight in lb or kg) into a result to save,
 *                into nothing (skipped: Reps and Weight both 0 or blank), or into an error message.
 *                Weight is always saved in lb (full precision), whichever unit it was typed in.
 * - toLb / fromLb / formatWeight: lb <-> kg, and "135 lb (61.2 kg)" for showing a saved weight.
 * - createHistoryStore: one history per person, under its own key, plus the numbers typed but not saved yet.
 *     flexweek:history:<profileId>      → { version: 1, days: { '<date>': { week, day, savedAt, exercises: [{ id, name, sets, reps, weight }] } } }
 *     flexweek:draft:<profileId>:<date> → { '<exerciseId>': { sets, reps, weight } }  (the boxes' text, as typed,
 *                                          in the person's current weight unit)
 *     flexweek:weightUnit:<profileId>   → 'lb' or 'kg' (the lb/kg switch; unset = follow the profile's units)
 * A saved day is final: saveDay never overwrites a date that is already saved.
 * History is kept by exercise, so swapping an exercise or editing the base workout never erases it.
 */
(function (root) {
  'use strict';

  const VERSION = 1;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const LIMITS = {
    sets: { min: 1, max: 20, whole: true, label: 'Sets' },
    reps: { min: 0, max: 100, whole: true, label: 'Reps' },
    weight: { min: 0, max: 2000, whole: false, label: 'Weight (lb)' },
  };

  // Weights are saved in lb. The lb/kg switch only changes what people type and see.
  const KG_PER_LB = 0.45359237;
  const WEIGHT_UNITS = ['lb', 'kg'];
  const WEIGHT_KG = { min: 0, max: Math.floor(LIMITS.weight.max * KG_PER_LB), whole: false, label: 'Weight (kg)' }; // 907 kg
  const toLb = (n, unit) => (unit === 'kg' ? n / KG_PER_LB : n);
  const fromLb = (lb, unit) => (unit === 'kg' ? lb * KG_PER_LB : lb);
  const round1 = (n) => Math.round(n * 10) / 10;
  // A saved weight (lb) in the chosen unit first, the other in brackets: "135 lb (61.2 kg)". Zero shows just "0 kg".
  function formatWeight(lb, unit = 'lb') {
    const main = unit === 'kg' ? 'kg' : 'lb';
    const other = main === 'kg' ? 'lb' : 'kg';
    const text = `${round1(fromLb(lb, main))} ${main}`;
    return lb > 0 ? `${text} (${round1(fromLb(lb, other))} ${other})` : text;
  }

  function dateOf(week, day) {
    const [y, m, d] = week.split('-').map(Number);
    const date = new Date(y, m - 1, d + day);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function summarizeActivity(days, today, currentWeek, types) {
    const firstDay = dateOf(today, -29);
    const counts = Object.fromEntries(types.map((type) => [type, 0]));
    const weeks = [-21, -14, -7, 0].map((offset) => ({
      start: dateOf(currentWeek, offset),
      end: dateOf(currentWeek, offset + 7),
      logged: 0,
    }));
    let unspecified = 0;
    for (const day of days) {
      if (day.date > today) continue;
      const week = weeks.find(({ start, end }) => day.date >= start && day.date < end);
      if (week) week.logged += 1;
      if (day.date < firstDay) continue;
      const workoutTypes = Array.isArray(day.workoutTypes) ? day.workoutTypes : [];
      const known = new Set(workoutTypes.filter((type) => Object.hasOwn(counts, type)));
      if (!known.size) unspecified += 1;
      for (const type of known) counts[type] += 1;
    }
    return { counts, unspecified, weeks };
  }

  // Reads one box. Blank gives `blank`; anything else must be a number inside the field's limits.
  function readBox(typed, field, blank, rule = LIMITS[field]) {
    const raw = typed && typed[field] != null ? String(typed[field]).trim() : '';
    if (raw === '') return { ok: true, value: blank };
    const n = Number(raw);
    if (!Number.isFinite(n) || n < rule.min || n > rule.max || (rule.whole && !Number.isInteger(n))) {
      return { ok: false, error: `${rule.label} must be ${rule.whole ? 'a whole number' : 'a number'} from ${rule.min} to ${rule.max}.` };
    }
    return { ok: true, value: n };
  }

  // typed: { sets, reps, weight } as typed ('' when blank), with weight in `unit` ('lb' or 'kg').
  // A blank Sets box means the planned number of sets.
  // Returns { ok: true, result: { sets, reps, weight (lb) } }, { ok: true, result: null } when skipped, or { ok: false, error }.
  function readResult(typed, plannedSets, unit = 'lb') {
    const reps = readBox(typed, 'reps', 0);
    if (!reps.ok) return reps;
    const weight = readBox(typed, 'weight', 0, unit === 'kg' ? WEIGHT_KG : LIMITS.weight);
    if (!weight.ok) return weight;
    if (reps.value === 0 && weight.value === 0) return { ok: true, result: null };
    const sets = readBox(typed, 'sets', plannedSets);
    if (!sets.ok) return sets;
    return { ok: true, result: { sets: sets.value, reps: reps.value, weight: toLb(weight.value, unit) } };
  }

  const validEntry = (e) => e && typeof e.id === 'string' && typeof e.name === 'string' &&
    [e.sets, e.reps, e.weight].every(Number.isFinite);

  function createHistoryStore(storage) {
    const key = (profileId) => `flexweek:history:${profileId}`;
    const draftKey = (profileId, date) => `flexweek:draft:${profileId}:${date}`;
    const unitKey = (profileId) => `flexweek:weightUnit:${profileId}`;

    // A missing or unreadable history reads as empty, so the app keeps working.
    function read(profileId) {
      try {
        const h = JSON.parse(storage.getItem(key(profileId)) || 'null');
        if (h && h.version === VERSION && h.days && typeof h.days === 'object' && !Array.isArray(h.days)) return h;
      } catch (_) { /* unreadable: treat as empty */ }
      return { version: VERSION, days: {} };
    }

    // The saved day for a date, or null when that date was not logged.
    const validDay = (d) => d && Array.isArray(d.exercises) ? { ...d, exercises: d.exercises.filter(validEntry) } : null;

    function loadDay(profileId, date) {
      return validDay(read(profileId).days[date]);
    }

    // Newest workout dates first; never infer an old workout's type from today's plan.
    function listDays(profileId) {
      const days = read(profileId).days;
      return Object.keys(days).filter((date) => DATE.test(date))
        .sort().reverse().flatMap((date) => {
          const day = validDay(days[date]);
          return day ? [{ ...day, date }] : [];
        });
    }

    // Saves one finished day: { week, day, exercises: [{ id, name, sets, reps, weight }] }.
    // Returns false and writes nothing when the date is already saved (final), the date is malformed,
    // or no exercise is valid.
    function saveDay(profileId, date, day) {
      const h = read(profileId);
      const exercises = (day.exercises || []).filter(validEntry)
        .map(({ id, name, sets, reps, weight }) => ({ id, name, sets, reps, weight }));
      if (!DATE.test(date) || h.days[date] || !exercises.length) return false;
      h.days[date] = { week: day.week, day: day.day, savedAt: new Date().toISOString(), exercises };
      if (Array.isArray(day.workoutTypes)) {
        h.days[date].workoutTypes = day.workoutTypes.filter((type) => typeof type === 'string');
      }
      storage.setItem(key(profileId), JSON.stringify(h));
      return true;
    }

    // The latest saved result for one exercise (by workout date), or null when it was never logged.
    function lastResult(profileId, exerciseId) {
      const days = read(profileId).days;
      const dates = Object.keys(days).filter((d) => DATE.test(d)).sort().reverse();
      for (const date of dates) {
        const found = Array.isArray(days[date].exercises) &&
          days[date].exercises.find((e) => e.id === exerciseId && validEntry(e));
        if (found) return { date, sets: found.sets, reps: found.reps, weight: found.weight };
      }
      return null;
    }

    // Numbers typed for a date but not saved yet, so a reload doesn't lose them.
    function loadDraft(profileId, date) {
      try {
        const d = JSON.parse(storage.getItem(draftKey(profileId, date)) || 'null');
        return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
      } catch (_) { return {}; }
    }
    function saveDraft(profileId, date, draft) {
      storage.setItem(draftKey(profileId, date), JSON.stringify(draft));
    }
    function clearDraft(profileId, date) {
      storage.removeItem(draftKey(profileId, date));
    }

    // The lb/kg switch, per person. null when never chosen (the app then follows the profile's units).
    function loadUnit(profileId) {
      const unit = storage.getItem(unitKey(profileId));
      return WEIGHT_UNITS.includes(unit) ? unit : null;
    }
    function saveUnit(profileId, unit) {
      if (WEIGHT_UNITS.includes(unit)) storage.setItem(unitKey(profileId), unit);
    }
    // The unit to show: the saved choice, else the profile's units (cm/kg -> kg, ft/lb or unknown -> lb).
    function preferredUnit(profileId) {
      const saved = loadUnit(profileId);
      if (saved) return saved;
      try {
        const rec = JSON.parse(storage.getItem(`flexweek:profile:${profileId}`) || 'null'); // profile.js's key
        return rec && rec.profile && rec.profile.units === 'metric' ? 'kg' : 'lb';
      } catch (_) { return 'lb'; }
    }

    return { loadDay, listDays, saveDay, lastResult, loadDraft, saveDraft, clearDraft, loadUnit, saveUnit, preferredUnit };
  }

  const api = { LIMITS, WEIGHT_UNITS, dateOf, readResult, toLb, fromLb, formatWeight, createHistoryStore, summarizeActivity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlexWeekHistory = api;
})(typeof window !== 'undefined' ? window : globalThis);
