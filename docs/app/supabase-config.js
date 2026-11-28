/*
 * FlexWeek — Supabase connection settings, read by cloudstore.js.
 *
 * These two values are PUBLIC by design. The publishable key only identifies the
 * project: every browser that opens the app receives it, the same way the
 * PostHog project key sits in the page <head>. Data is protected by the Row
 * Level Security policies in supabase/schema.sql, not by keeping this key hidden.
 *
 * NEVER put the secret key (sb_secret_...) or the service_role key here or
 * anywhere else in docs/. Those bypass Row Level Security, and everything in
 * docs/ is published by GitHub Pages.
 *
 * url is the project's base URL, without /rest/v1/ (the client adds that itself).
 *
 * Works in the browser (window.FlexWeekSupabaseConfig) and in Node (require) for tests.
 */
(function (root) {
  'use strict';

  const config = Object.freeze({
    url: 'https://hakuxlpcuwmsekvmrmju.supabase.co',
    publishableKey: 'sb_publishable_14JswmDBFkrLKU7udjsTjw_h6S3jx7T',
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = config;
  else root.FlexWeekSupabaseConfig = config;
})(typeof window !== 'undefined' ? window : globalThis);
