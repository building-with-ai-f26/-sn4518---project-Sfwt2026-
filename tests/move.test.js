const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { moveFromOldAddress, OLD_HOST, NEW_APP, TOKEN_KEY } = require('../docs/app/move.js');
const config = require('../docs/app/supabase-config.js');

function fakePage(hostname, { search = '', hash = '' } = {}) {
  const saved = new Map([[TOKEN_KEY, 'session'], ['flexweek:profiles', 'old profile']]);
  const visits = [];
  return {
    saved, visits,
    location: { hostname, search, hash, replace: (url) => visits.push(url) },
    localStorage: { removeItem: (key) => saved.delete(key) },
  };
}

test('the old address forwards to the new one and keeps the showcase link working', () => {
  const page = fakePage(OLD_HOST, { search: '?demo=showcase' });
  assert.equal(moveFromOldAddress(page), true);
  assert.deepEqual(page.visits, [NEW_APP + '?demo=showcase']);
});

test('the old address removes the sign-in token and nothing else', () => {
  const page = fakePage(OLD_HOST);
  moveFromOldAddress(page);
  assert.deepEqual([...page.saved.keys()], ['flexweek:profiles']);
});

test('the new address and local runs stay put and keep their token', () => {
  for (const host of ['flexweek.pages.dev', '0b9e028c.flexweek.pages.dev', '127.0.0.1', 'localhost', '']) {
    const page = fakePage(host);
    assert.equal(moveFromOldAddress(page), false, host);
    assert.deepEqual(page.visits, [], host);
    assert.equal(page.saved.get(TOKEN_KEY), 'session', host);
  }
});

test('blocked browser storage does not stop the forward', () => {
  const page = fakePage(OLD_HOST);
  page.localStorage = { removeItem: () => { throw new Error('blocked'); } };
  moveFromOldAddress(page);
  assert.deepEqual(page.visits, [NEW_APP]);
});

test('the token name matches the Supabase project the app uses', () => {
  const ref = new URL(config.url).hostname.split('.')[0];
  assert.equal(TOKEN_KEY, `sb-${ref}-auth-token`);
});

test('the app page runs the forward before analytics or sign-in load', () => {
  const html = fs.readFileSync(require.resolve('../docs/app/index.html'), 'utf8');
  const move = html.indexOf('<script src="move.js"></script>');
  assert.ok(move > 0);
  assert.ok(move < html.indexOf('<!-- PostHog -->'));
  assert.ok(move < html.indexOf('supabase-js@'));
});
