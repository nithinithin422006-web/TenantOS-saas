'use strict';
const crypto = require('node:crypto');
const { SLUG, RESERVED } = require('./tenancy');
const { hashPassword } = require('./auth');
const { ORG } = require('./permissions');
const { TYPES, defaultRoles } = require('./business');

/** Creates a company: its registry entry, its own database, indexes, default roles and owner. */
async function provisionTenant({ databases, config }, { slug, name, type, ownerEmail, ownerPassword, domains = [] }) {
  if (!SLUG.test(slug) || RESERVED.has(slug)) throw new Error(`Invalid or reserved slug: ${slug}`);
  if (!ownerPassword || ownerPassword.length < 10) throw new Error('Owner password needs at least 10 characters');
  if (!Object.hasOwn(TYPES, type)) throw new Error(`Type must be one of: ${Object.keys(TYPES).join(', ')}`);
  const tenants = databases.control.collection('tenants');
  if (await tenants.findOne({ slug })) throw new Error(`Tenant ${slug} already exists`);

  const dbName = `tenant_${crypto.randomBytes(8).toString('hex')}`; // never derived from user input
  const record = { _id: crypto.randomUUID(), slug, name, type, dbName, status: 'provisioning' };
  const custom = domains.map((d) => d.toLowerCase());
  if (custom.some((d) => d === config.appDomain || d.endsWith(`.${config.appDomain}`))) {
    throw new Error('Custom domains must be outside APP_DOMAIN');
  }
  if (custom.length) record.domains = custom; // omitted when empty so the sparse index ignores it
  await tenants.insertOne(record);
  if (config.perTenantUsers) {
    record.dbSecret = await databases.createTenantUser(dbName);
    await tenants.updateOne({ _id: record._id }, { $set: { dbSecret: record.dbSecret } });
  }

  const db = await databases.tenantDb(record);
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('roles').createIndex({ name: 1 }, { unique: true });
  await db.collection('memberships').createIndex({ userId: 1, workspaceId: 1 }, { unique: true });
  await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  await db.collection('meta').insertOne({ _id: 'business', type });
  // One car can only be held once per day: this index is what prevents double booking.
  if (type === 'car-rental') await db.collection('carDays').createIndex({ carId: 1, day: 1 }, { unique: true });

  const roles = defaultRoles(type).map(([roleName, permissions]) => ({ _id: crypto.randomUUID(), name: roleName, permissions }));
  for (const role of roles) await db.collection('roles').insertOne(role);

  const owner = { _id: crypto.randomUUID(), email: ownerEmail.toLowerCase(), isOwner: true, passwordHash: await hashPassword(ownerPassword) };
  await db.collection('users').insertOne(owner);
  const workspace = { _id: crypto.randomUUID(), name: 'Main branch' };
  await db.collection('workspaces').insertOne(workspace);
  await db.collection('memberships').insertOne({ userId: owner._id, workspaceId: ORG, roleIds: [roles[0]._id] });

  await tenants.updateOne({ _id: record._id }, { $set: { status: 'active' } });
  return { dbName, workspaceId: workspace._id, roles: Object.fromEntries(roles.map((r) => [r.name, r._id])) };
}

module.exports = { provisionTenant };
