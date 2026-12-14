'use strict';
const express = require('express');
const { str, email, HttpError } = require('../validate');
const { requirePermission } = require('../permissions');

const PLANS = ['free', 'team', 'business'];

module.exports = () => {
  const router = express.Router();
  const path = '/workspaces/:workspaceId/billing';

  router.get(path, requirePermission('billing:read'), async (req, res) => {
    const doc = await req.db.collection('billing').findOne({ _id: req.workspace._id });
    res.json({ plan: doc?.plan || 'free', billingEmail: doc?.billingEmail || '', companyName: doc?.companyName || '' });
  });

  router.put(path, requirePermission('billing:edit'), async (req, res) => {
    const plan = str(req.body?.plan, 'plan');
    if (!PLANS.includes(plan)) throw new HttpError(400, 'Invalid plan');
    const update = {
      plan,
      billingEmail: email(req.body?.billingEmail),
      companyName: str(req.body?.companyName, 'company name'),
    };
    await req.db.collection('billing').updateOne({ _id: req.workspace._id }, { $set: update }, { upsert: true });
    res.json(update);
  });

  return router;
};
