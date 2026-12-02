/* Fictional showcase data. Each visit gets a fresh, browser-only store. */
(function (root) {
  'use strict';

  function createShowcaseStore(now = new Date()) {
    const data = new Map();
    const storage = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, String(value)),
      removeItem: (key) => data.delete(key),
    };
    const profiles = root.FlexWeekProfile.createStore(storage);
    const baseWeeks = root.FlexWeekBaseWeek;
    const history = root.FlexWeekHistory;
    const logs = history.createHistoryStore(storage);
    const workoutWeek = root.FlexWeekWorkoutWeek;
    const { id } = profiles.saveProfile({
      nickname: 'Mr. TrialUser', units: 'imperial', age: 25,
      heightCm: 178, weightKg: 77, bodyFatPct: null, goal: 'build_mass',
    });
    profiles.setCurrentId(id);

    const basePlan = baseWeeks.defaultWeek(4);
    baseWeeks.createWeekStore(storage).saveWeek(id, basePlan);
    const plan = root.FlexWeek.adjustWeek({
      basePlan, daysAvailable: 4, activities: [], equipment: 'full', preserveDays: true,
    });
    const { addReason, ...curl } = root.FlexWeek.addExercise('Incline_Dumbbell_Curl', 'full');
    for (const { day, type } of basePlan) {
      if (type === 'upper') plan.week[day].sessions[0].exercises.push(curl);
    }
    workoutWeek.createWorkoutStore(storage).save(id, {
      version: 1, week: workoutWeek.calendar(now).week, equipment: 'full', basePlan, result: plan,
    });
    // Keep 104 consecutive workouts, ending with the current Monday and Tuesday.
    for (let weeksAgo = 26; weeksAgo >= 0; weeksAgo--) {
      const then = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weeksAgo * 7);
      const { week } = workoutWeek.calendar(then);
      for (const { day } of basePlan) {
        if ((weeksAgo === 26 && day < 2) || (weeksAgo === 0 && day >= 2)) continue;
        const sessions = plan.week[day].sessions;
        const progression = 5 * Math.floor((26 - weeksAgo) / 4);
        const lighterWeek = weeksAgo > 0 && weeksAgo % 7 === 0 ? 10 : 0;
        const exercises = sessions.flatMap((session) =>
          session.exercises.map(({ id, name, sets }, index) => ({
            id, name, sets,
            reps: index < 2 ? 8 : 12,
            weight: (index < 2 ? 85 : 20) + progression - lighterWeek,
          })));
        logs.saveDay(id, history.dateOf(week, day), {
          week, day, workoutTypes: sessions.map((session) => session.type), exercises,
        });
      }
    }
    return storage;
  }

  root.FlexWeekShowcase = { createShowcaseStore };
})(typeof window !== 'undefined' ? window : globalThis);
