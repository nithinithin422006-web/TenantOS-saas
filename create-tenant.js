'use strict';
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { loadConfig } = require('../src/config');
const { createDatabases } = require('../src/db');
const { provisionTenant } = require('../src/provision');

(async () => {
  const { values } = parseArgs({ options: {
    slug: { type: 'string' }, name: { type: 'string' }, type: { type: 'string' }, email: { type: 'string' }, domain: { type: 'string', multiple: true },
  } });
  if (!values.slug || !values.name || !values.type || !values.email) {
    throw new Error('Usage: npm run create-tenant -- --slug acme --name "Acme" --type car-rental|food-delivery --email owner@acme.com [--domain acme.com]');
  }
  const config = loadConfig();
  const databases = await createDatabases(config);
  const ownerPassword = process.env.OWNER_PASSWORD || crypto.randomBytes(12).toString('base64url');
  try {
    await provisionTenant({ databases, config }, { slug: values.slug, name: values.name, type: values.type, ownerEmail: values.email, ownerPassword, domains: values.domain });
    console.log(`Created http://${values.slug}.${config.appDomain}\nOwner: ${values.email}\nPassword: ${ownerPassword}`);
  } finally {
    await databases.close();
  }
})().catch((err) => { console.error(err.message); process.exit(1); });
