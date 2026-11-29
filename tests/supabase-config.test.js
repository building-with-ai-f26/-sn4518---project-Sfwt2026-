'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const config = require('../docs/app/supabase-config.js');

test('Supabase config has a base project URL and a publishable key', () => {
  assert.match(config.url, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
  assert.match(config.publishableKey, /^sb_publishable_/);
});

test('no secret or service_role key anywhere in the published docs/ folder', () => {
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|html|css|md|json|txt)$/.test(entry.name)) files.push(full);
    }
  })(path.join(__dirname, '..', 'docs'));

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /sb_secret_[A-Za-z0-9_-]{8,}/, `secret key in ${file}`);
    // Legacy anon/service_role keys are JWTs; the app uses only the sb_publishable_ key.
    assert.doesNotMatch(text, /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, `JWT-style key in ${file}`);
  }
});
