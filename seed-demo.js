'use strict';
// Two demo companies for local development only.
const crypto = require('node:crypto');
const { loadConfig } = require('../src/config');
const { createDatabases } = require('../src/db');
const { provisionTenant } = require('../src/provision');
const { TYPES } = require('../src/business');
const demo = require('./demo-data');

(async () => {
  const config = loadConfig();
  if (config.appDomain !== 'localhost') throw new Error('Demo data is for APP_DOMAIN=localhost only');
  const databases = await createDatabases(config);
  const password = 'demo-password-123';
  try {
    for (const [slug, { name, type, items, records }] of Object.entries(demo)) {
      const { dbName, workspaceId } = await provisionTenant({ databases, config }, { slug, name, type, ownerEmail: `owner@${slug}.test`, ownerPassword: password });
      const db = await databases.tenantDb(await databases.control.collection('tenants').findOne({ dbName }));
      const add = (collection, row) => db.collection(collection).insertOne({ _id: crypto.randomUUID(), workspaceId, ...row });
      const ids = {};
      for (const item of items) {
        const _id = crypto.randomUUID();
        ids[item.name] = _id;
        await add(TYPES[type].items, { _id, ...item });
      }
      for (const record of records) {
        const _id = crypto.randomUUID();
        if (type === 'car-rental') {
          record.carId = ids[record.carName];
          if (['confirmed', 'picked-up'].includes(record.status)) {
            for (let t = Date.parse(record.from); t < Date.parse(record.to); t += 86_400_000) {
              await db.collection('carDays').insertOne({ _id: crypto.randomUUID(), carId: record.carId, bookingId: _id, day: new Date(t).toISOString().slice(0, 10) });
            }
          }
        }
        await add(TYPES[type].records, { _id, ...record });
      }
      console.log(`${name}: http://${slug}.localhost:5173  staff: /#admin  owner@${slug}.test / ${password}`);
    }
  } finally {
    await databases.close();
  }
})().catch((err) => { console.error(err.message); process.exit(1); });
