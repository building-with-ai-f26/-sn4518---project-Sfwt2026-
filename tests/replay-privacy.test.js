// PostHog session replay must keep personal data hidden: every input, plus every
// place the page shows a person's own data as text. App labels stay readable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(require.resolve('../docs/app/index.html'), 'utf8');
const mask = (html.match(/var REPLAY_MASK = '([^']+)'/) || [])[1];

test('replay masks every input', () => {
  assert.match(html, /session_recording: \{ maskAllInputs: true, maskTextSelector: REPLAY_MASK \}/);
});

test('replay masks every element that shows personal data as text', () => {
  assert.ok(mask, 'REPLAY_MASK not found');
  const selectors = mask.split(',').map((s) => s.trim());
  for (const needed of ['#who', '#bmi', '#picker-list', '#history-list', '#history-dialog-title',
    '#history-dialog-type', '#history-dialog-results', '.logged-result', '.last-result']) {
    assert.ok(selectors.includes(needed), `${needed} must stay masked in replays`);
  }
});

test('every masked selector still exists in the page, so a rename cannot unmask it', () => {
  for (const s of mask.split(',').map((x) => x.trim())) {
    const found = s.startsWith('#') ? html.includes(`id="${s.slice(1)}"`) : html.includes(`class="${s.slice(1)}"`);
    assert.ok(found, `${s} is in REPLAY_MASK but not in the page`);
  }
});

test('replay blocks the calendar marks that show which days were logged', () => {
  assert.match(html, /<tbody id="history-list" class="ph-no-capture">/);
});

test('replay blocks personal workout chart data', () => {
  assert.match(html, /id="history-type-bars" class="history-bars ph-no-capture"/);
  assert.match(html, /class="history-trend ph-no-capture"/);
});
