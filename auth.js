'use strict';
const express = require('express');
const auth = require('../auth');
const { email, str, HttpError } = require('../validate');
const { effectivePermissions, ORG } = require('../permissions');

function publicRoutes(config) {
  const router = express.Router();
  const attempts = new Map(); // in-memory limiter; use Redis if you run several instances
  let dummyHash;

  router.get('/tenant', (req, res) => res.json(req.tenant));

  router.post('/login', async (req, res) => {
    const address = email(req.body?.email);
    const password = str(req.body?.password, 'password', { max: 200 });
    const key = `${req.tenant.slug}:${address}`;
    const now = Date.now();
    let entry = attempts.get(key);
    if (!entry || entry.until < now) entry = { count: 0, until: now + 15 * 60_000 };
    if (entry.count >= 10) throw new HttpError(429, 'Too many attempts. Try again later.');
    entry.count += 1; // counted before the slow hash, so parallel guesses are limited too
    attempts.set(key, entry);

    const user = await req.db.collection('users').findOne({ email: address });
    dummyHash ||= auth.hashPassword('not-a-real-password'); // same timing for unknown emails
    const ok = await auth.verifyPassword(password, user ? user.passwordHash : await dummyHash);
    if (!user || !ok) throw new HttpError(401, 'Wrong email or password');
    attempts.delete(key);
    await auth.startSession(req, res, user._id, config);
    res.json({ ok: true });
  });

  router.post('/logout', async (req, res) => {
    await auth.endSession(req, res, config);
    res.json({ ok: true });
  });
  return router;
}

function privateRoutes() {
  const router = express.Router();
  // What this user can see and do, workspace by workspace. The UI uses it to hide controls.
  router.get('/me', async (req, res) => {
    const orgPermissions = await effectivePermissions(req.db, req.user, ORG);
    const all = await req.db.collection('workspaces').find({}).sort({ name: 1 }).toArray();
    const workspaces = [];
    for (const w of all) {
      const permissions = await effectivePermissions(req.db, req.user, w._id);
      if (permissions.size) workspaces.push({ id: w._id, name: w.name, permissions: [...permissions] });
    }
    res.json({
      tenant: req.tenant,
      user: { id: req.user._id, email: req.user.email, isOwner: !!req.user.isOwner },
      orgPermissions: [...orgPermissions],
      workspaces,
    });
  });
  return router;
}

module.exports = { publicRoutes, privateRoutes };
