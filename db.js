'use strict';
// The ONLY file that may open a database. A test enforces this.
const crypto = require('node:crypto');
const { MongoClient } = require('mongodb');

function encrypt(text, keyHex) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function decrypt(blob, keyHex) {
  const [iv, tag, data] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

async function createDatabases(config) {
  const shared = new MongoClient(config.mongoUrl);
  await shared.connect();
  const control = shared.db(config.controlDb);
  await control.collection('tenants').createIndex({ slug: 1 }, { unique: true });
  // Multikey unique index: one custom domain can never point at two tenants.
  await control.collection('tenants').createIndex({ domains: 1 }, { unique: true, sparse: true });

  const tenantClients = new Map(); // dbName -> Promise<MongoClient>

  async function tenantDb(tenant) {
    if (!tenant.dbSecret) {
      // Fail closed: never fall back to the admin connection when isolation is required.
      if (config.perTenantUsers) throw new Error(`Tenant ${tenant.slug} has no database credentials`);
      return shared.db(tenant.dbName);
    }
    if (!tenantClients.has(tenant.dbName)) {
      const client = new MongoClient(config.mongoUrl, {
        auth: { username: tenant.dbName, password: decrypt(tenant.dbSecret, config.masterKey) },
        authSource: tenant.dbName,
        maxPoolSize: 10,
        maxIdleTimeMS: 60_000,
      });
      const pending = client.connect().then(() => client);
      pending.catch(() => tenantClients.delete(tenant.dbName));
      tenantClients.set(tenant.dbName, pending);
    }
    return (await tenantClients.get(tenant.dbName)).db(tenant.dbName);
  }

  /** Used only by provisioning. Returns the encrypted password of the new scoped user. */
  async function createTenantUser(dbName) {
    const password = crypto.randomBytes(32).toString('base64url');
    await shared.db(dbName).command({
      createUser: dbName,
      pwd: password,
      roles: [{ role: 'readWrite', db: dbName }],
    });
    return encrypt(password, config.masterKey);
  }

  async function close() {
    for (const pending of tenantClients.values()) await (await pending).close();
    await shared.close();
  }

  return { control, tenantDb, createTenantUser, adminDb: (name) => shared.db(name), close };
}

module.exports = { createDatabases };
