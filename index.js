'use strict';
const { loadConfig } = require('./config');
const { createDatabases } = require('./db');
const { createApp } = require('./app');

(async () => {
  const config = loadConfig();
  const databases = await createDatabases(config);
  createApp({ databases, config }).listen(config.port, () =>
    console.log(`API on http://<tenant>.${config.appDomain}:${config.port}`));
})().catch((err) => { console.error(err); process.exit(1); });
