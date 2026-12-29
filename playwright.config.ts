import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/journeys',
  fullyParallel: false,
  workers: 1, // the journeys share case 90001; files in parallel sweep and count each other's bills
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3100',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
