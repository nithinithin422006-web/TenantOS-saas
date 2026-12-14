'use strict';
// Staff routes. Each query is scoped to the branch whose permission was checked.
const crypto = require('node:crypto');
const express = require('express');
const { str, HttpError } = require('../validate');
const { requirePermission } = require('../permissions');
const { TYPES } = require('../business');

const out = ({ _id, workspaceId, ...rest }) => ({ id: _id, ...rest });

function price(value) {
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) throw new HttpError(400, 'Price must be a whole number of rupees');
  return value;
}

module.exports = () => {
  const router = express.Router();
  const ws = '/workspaces/:workspaceId';

  // A car company has no /orders or /menu, and a food company has no /bookings or /fleet:
  // its roles never contain those permissions, so requirePermission refuses them.
  for (const [type, { items, records, flow }] of Object.entries(TYPES)) {
    router.get(`${ws}/${items}`, requirePermission(`${items}:read`), async (req, res) => {
      res.json((await req.db.collection(items).find({ workspaceId: req.workspace._id }).sort({ name: 1 }).toArray()).map(out));
    });

    router.post(`${ws}/${items}`, requirePermission(`${items}:edit`), async (req, res) => {
      const doc = {
        _id: crypto.randomUUID(), workspaceId: req.workspace._id, active: true,
        name: str(req.body?.name, 'name', { max: 60 }), tag: str(req.body?.tag, 'category', { max: 30 }), price: price(req.body?.price),
      };
      if (type === 'car-rental') {
        const seats = req.body.seats;
        if (!Number.isInteger(seats) || seats < 2 || seats > 20) throw new HttpError(400, 'Invalid seats');
        doc.seats = seats;
      }
      await req.db.collection(items).insertOne(doc);
      res.status(201).json(out(doc));
    });

    router.put(`${ws}/${items}/:id`, requirePermission(`${items}:edit`), async (req, res) => {
      const where = { _id: req.params.id, workspaceId: req.workspace._id };
      if (!(await req.db.collection(items).findOne(where))) throw new HttpError(404, 'Not found');
      if (typeof req.body?.active !== 'boolean') throw new HttpError(400, 'Invalid availability');
      await req.db.collection(items).updateOne(where, { $set: { active: req.body.active, price: price(req.body.price) } });
      res.json({ ok: true });
    });

    router.get(`${ws}/${records}`, requirePermission(`${records}:read`), async (req, res) => {
      const rows = await req.db.collection(records).find({ workspaceId: req.workspace._id }).sort({ createdAt: 1 }).toArray();
      res.json(rows.reverse().map(out));
    });

    router.put(`${ws}/${records}/:id`, requirePermission(`${records}:edit`), async (req, res) => {
      const where = { _id: req.params.id, workspaceId: req.workspace._id };
      const current = await req.db.collection(records).findOne(where);
      if (!current) throw new HttpError(404, 'Not found');
      const status = str(req.body?.status, 'status');
      if (!flow[current.status].includes(status)) throw new HttpError(409, `Cannot change ${current.status} to ${status}`);
      // Matching on the old status too means two staff clicking at once cannot both succeed.
      const changed = await req.db.collection(records).updateOne({ ...where, status: current.status }, { $set: { status } });
      if (!changed.matchedCount) throw new HttpError(409, 'Someone else just updated this. Refresh and try again.');
      // Returned or cancelled cars become bookable again.
      if (type === 'car-rental' && (status === 'cancelled' || status === 'returned')) {
        await req.db.collection('carDays').deleteMany({ bookingId: current._id });
      }
      res.json({ ok: true });
    });
  }

  return router;
};
