'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { str } = require('../validate');
const { requirePermission } = require('../permissions');

module.exports = () => {
  const router = express.Router();
  router.post('/workspaces', requirePermission('workspaces:manage'), async (req, res) => {
    const doc = { _id: crypto.randomUUID(), name: str(req.body?.name, 'name', { max: 60 }) };
    await req.db.collection('workspaces').insertOne(doc);
    res.status(201).json({ id: doc._id, name: doc.name });
  });
  return router;
};
