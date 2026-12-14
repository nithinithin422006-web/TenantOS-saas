'use strict';
const { HttpError } = require('./validate');
const { TYPES } = require('./business');

const ORG = '*'; // membership that applies to every workspace

async function catalog(db) {
  // Each tenant database records what kind of business it is.
  const { type } = await db.collection('meta').findOne({ _id: 'business' });
  const custom = await db.collection('permissions').find({}).toArray();
  return [...TYPES[type].permissions, ...custom.map((p) => ({ key: p._id, label: p.label, scope: 'workspace', custom: true }))];
}

/** Computed from the database on every request, so revoking a role takes effect immediately. */
async function effectivePermissions(db, user, workspaceId = ORG) {
  if (user.isOwner) return new Set((await catalog(db)).map((p) => p.key));
  const scopes = workspaceId === ORG ? [ORG] : [ORG, workspaceId];
  const memberships = await db.collection('memberships').find({ userId: user._id, workspaceId: { $in: scopes } }).toArray();
  const roleIds = memberships.flatMap((m) => m.roleIds);
  if (!roleIds.length) return new Set();
  const roles = await db.collection('roles').find({ _id: { $in: roleIds } }).toArray();
  return new Set(roles.flatMap((r) => r.permissions));
}

/**
 * Route guard. With :workspaceId in the path it checks that workspace, otherwise organisation-wide.
 * allowOrg lets the path use "*" (all workspaces), which then needs the permission organisation-wide.
 */
function requirePermission(key, { allowOrg = false } = {}) {
  return async (req, res, next) => {
    const workspaceId = req.params.workspaceId || ORG;
    if (req.params.workspaceId === ORG && allowOrg) {
      req.workspace = { _id: ORG };
    } else if (req.params.workspaceId) {
      // Looked up in this tenant's database, so another tenant's id is simply "not found".
      req.workspace = await req.db.collection('workspaces').findOne({ _id: workspaceId });
      if (!req.workspace) throw new HttpError(404, 'Workspace not found');
    }
    req.permissions = await effectivePermissions(req.db, req.user, workspaceId);
    if (!req.permissions.has(key)) throw new HttpError(403, `Missing permission: ${key}`);
    next();
  };
}

/** Nobody can grant, edit or remove access that they do not hold themselves. */
function assertHolds(held, wanted) {
  const missing = wanted.filter((p) => !held.has(p));
  if (missing.length) throw new HttpError(403, `You cannot manage permissions you do not hold: ${missing.join(', ')}`);
}

module.exports = { ORG, catalog, effectivePermissions, requirePermission, assertHolds };
