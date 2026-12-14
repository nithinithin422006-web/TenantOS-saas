'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { str, strList, HttpError } = require('../validate');
const { catalog, effectivePermissions, requirePermission, assertHolds, ORG } = require('../permissions');

module.exports = () => {
  const router = express.Router();
  const manage = requirePermission('roles:manage');

  async function input(req) {
    const name = str(req.body?.name, 'name', { max: 60 });
    const permissions = strList(req.body?.permissions, 'permissions', 200);
    const known = new Set((await catalog(req.db)).map((p) => p.key));
    if (permissions.some((p) => !known.has(p))) throw new HttpError(400, 'Unknown permission');
    return { name, permissions };
  }

  // Readable by role managers and by anyone who manages members somewhere (they need the list).
  router.get('/roles', async (req, res) => {
    let allowed = (await effectivePermissions(req.db, req.user, ORG)).has('roles:manage');
    if (!allowed) {
      for (const m of await req.db.collection('memberships').find({ userId: req.user._id }).toArray()) {
        if ((await effectivePermissions(req.db, req.user, m.workspaceId)).has('members:manage')) allowed = true;
      }
    }
    if (!allowed) throw new HttpError(403, 'Missing permission: roles:manage');
    const roles = await req.db.collection('roles').find({}).sort({ name: 1 }).toArray();
    res.json({
      roles: roles.map((r) => ({ id: r._id, name: r.name, permissions: r.permissions })),
      catalog: await catalog(req.db),
    });
  });

  router.post('/roles', manage, async (req, res) => {
    const role = await input(req);
    assertHolds(req.permissions, role.permissions);
    const _id = crypto.randomUUID();
    await req.db.collection('roles').insertOne({ _id, ...role });
    res.status(201).json({ id: _id, ...role });
  });

  async function existingRole(req) {
    const role = await req.db.collection('roles').findOne({ _id: req.params.roleId });
    if (!role) throw new HttpError(404, 'Role not found');
    assertHolds(req.permissions, role.permissions);
    return role;
  }

  router.put('/roles/:roleId', manage, async (req, res) => {
    const current = await existingRole(req);
    const role = await input(req);
    assertHolds(req.permissions, role.permissions);
    await req.db.collection('roles').updateOne({ _id: current._id }, { $set: role });
    res.json({ id: current._id, ...role });
  });

  router.delete('/roles/:roleId', manage, async (req, res) => {
    const current = await existingRole(req);
    if (await req.db.collection('memberships').countDocuments({ roleIds: current._id })) {
      throw new HttpError(409, 'Remove this role from its members first');
    }
    await req.db.collection('roles').deleteOne({ _id: current._id });
    res.json({ ok: true });
  });

  // Custom permissions defined by the customer's admin. Always namespaced "custom:".
  router.post('/permissions', manage, async (req, res) => {
    const label = str(req.body?.label, 'label', { max: 60 });
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) throw new HttpError(400, 'Invalid label');
    // Only an owner holds a brand-new permission, so only an owner may create one.
    if (!req.user.isOwner) throw new HttpError(403, 'Only the owner can define new permissions');
    await req.db.collection('permissions').insertOne({ _id: `custom:${slug}`, label });
    res.status(201).json({ key: `custom:${slug}`, label });
  });

  return router;
};
