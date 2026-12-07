/*
 * FlexWeek — the app moved to its own address (Build 5).
 *
 * The same files are published to both hosts. On the old GitHub Pages host, which
 * shares browser storage with every other class site, this removes the old
 * sign-in token and forwards to the new address. Anywhere else it does nothing.
 *
 * Works in the browser (runs on load) and in Node (require) for tests.
 */
(function (root) {
  'use strict';

  const OLD_HOST = 'building-with-ai-f26.github.io';
  const NEW_APP = 'https://flexweek.pages.dev/';
  // Where supabase-js kept the session: sb-<project ref>-auth-token.
  const TOKEN_KEY = 'sb-hakuxlpcuwmsekvmrmju-auth-token';

  function moveFromOldAddress(page) {
    if (!page.location || page.location.hostname !== OLD_HOST) return false;
    try {
      page.localStorage.removeItem(TOKEN_KEY); // only the token; other saved items stay
    } catch (e) {
      // Storage can be blocked by the browser. Still forward.
    }
    // replace(), so the Back button doesn't return to the old page and bounce again.
    page.location.replace(NEW_APP + page.location.search + page.location.hash);
    return true;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { moveFromOldAddress, OLD_HOST, NEW_APP, TOKEN_KEY };
  } else {
    moveFromOldAddress(root);
  }
})(typeof window !== 'undefined' ? window : globalThis);
