import { defineConfig } from 'cf/config';

// Assets only: the built site, no Worker code.
export default defineConfig({
  accountId: 'ef1db00eff7bafcb12e7acb5754d1377',
  worker: {
    name: 'gut-run-marketing',
    compatibilityDate: '2026-10-01',
    // The Worker's only hostname; a deploy reconciles custom domains and keeps DNS + cert.
    domains: ['gut.run'],
    // Served on its own domain only: not on workers.dev, and with no preview URLs.
    workersDev: false,
    previewUrls: false,
    assets: {
      notFoundHandling: '404-page',
    },
  },
});
