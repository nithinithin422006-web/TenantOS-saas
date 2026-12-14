'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { email, strList, HttpError } = require('../validate');
const { requirePermission, assertHolds } = require('../permissions');
const { hashPassword } = require('../auth');

module.exports = () => {
  const router = express.Router();
  const base = '/workspaces/:workspaceId/members';

  router.get(base, requirePermission('members:read', { allowOrg: true }), async (req, res) => {
    const memberships = await req.db.collection('memberships').find({ workspaceId: req.workspace._id }).toArray();
    const users = await req.db.collection('users').find({ _id: { $in: memberships.map((m) => m.userId) } }).toArray();
    const emails = new Map(users.map((u) => [u._id, u.email]));
    res.json(memberships.map((m) => ({ userId: m.userId, email: emails.get(m.userId), roleIds: m.roleIds })));
  });

  async function rolesById(req, ids) {
    const roles = await req.db.collection('roles').find({ _id: { $in: ids } }).toArray();
    return { roles, permissions: roles.flatMap((r) => r.permissions) };
  }

  /** Set a person's roles in this workspace. An empty list removes them from it. */
  router.put(base, requirePermission('members:manage', { allowOrg: true }), async (req, res) => {
    const address = email(req.body?.email);
    const roleIds = strList(req.body?.roleIds, 'roleIds');
    const next = await rolesById(req, roleIds);
    if (next.roles.length !== roleIds.length) throw new HttpError(400, 'Unknown role');
    assertHolds(req.permissions, next.permissions);

    let user = await req.db.collection('users').findOne({ email: address });
    const where = user && { userId: user._id, workspaceId: req.workspace._id };
    const current = where && (await req.db.collection('memberships').findOne(where));
    // Also stops a junior admin from stripping someone who outranks them.
    if (current) assertHolds(req.permissions, (await rolesById(req, current.roleIds)).permissions);

    if (!roleIds.length) {
      if (current) await req.db.collection('memberships').deleteOne(where);
      return res.json({ ok: true });
    }
    let temporaryPassword;
    if (!user) {
      // Replace with an emailed invite link before going to production.
      temporaryPassword = crypto.randomBytes(12).toString('base64url');
      user = { _id: crypto.randomUUID(), email: address, passwordHash: await hashPassword(temporaryPassword) };
      await req.db.collection('users').insertOne(user);
    }
    await req.db.collection('memberships').updateOne(
      { userId: user._id, workspaceId: req.workspace._id },
      { $set: { roleIds } },
      { upsert: true },
    );
    res.json({ ok: true, temporaryPassword });
  });

  return router;
};
