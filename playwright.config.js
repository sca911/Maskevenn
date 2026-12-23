'use strict';
const { defineConfig } = require('@playwright/test');

// Bruker Chrome som er installert på maskinen, i samme størrelse som en vanlig Android-telefon.
module.exports = defineConfig({
  testDir: 'test/nettleser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30000,
  expect: { timeout: 5000 },
  reporter: 'list',
  use: {
    channel: 'chrome',
    viewport: { width: 412, height: 800 },
    hasTouch: true,
    isMobile: true,
    locale: 'nb-NO',
    timezoneId: 'Europe/Oslo',
    actionTimeout: 5000,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
});
