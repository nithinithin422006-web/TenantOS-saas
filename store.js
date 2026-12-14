'use strict';
// Public customer routes. They expose only what a customer needs and compute every price on the server.
const crypto = require('node:crypto');
const express = require('express');
const { str, HttpError } = require('../validate');
const { TYPES } = require('../business');

const DAY = 86_400_000;

function date(value) {
  const v = str(value, 'date', { max: 10 });
  const parsed = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== v) throw new HttpError(400, 'Invalid date');
  return v;
}

function phone(value) {
  const v = str(value, 'phone number', { max: 20 });
  if (!/^\+?[0-9 ()-]{7,20}$/.test(v)) throw new HttpError(400, 'Invalid phone number');
  return v;
}

module.exports = () => {
  const router = express.Router();
  const hits = new Map(); // in-memory limiter; use Redis if you run several instances

  function limit(req) {
    const key = `${req.tenant.slug}:${req.ip}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.until < now) entry = { count: 0, until: now + 15 * 60_000 };
    if (++entry.count > 30) throw new HttpError(429, 'Too many requests. Try again later.');
    hits.set(key, entry);
  }

  const only = (type) => (req) => { if (req.tenant.type !== type) throw new HttpError(404, 'Not found'); };
  const carRental = only('car-rental');
  const foodDelivery = only('food-delivery');

  async function branch(req) {
    const found = await req.db.collection('workspaces').findOne({ _id: str(req.body?.workspaceId, 'branch') });
    if (!found) throw new HttpError(404, 'Branch not found');
    return found;
  }

  router.get('/store', async (req, res) => {
    const branches = await req.db.collection('workspaces').find({}).sort({ name: 1 }).toArray();
    const items = await req.db.collection(TYPES[req.tenant.type].items).find({ active: true }).sort({ price: 1 }).toArray();
    res.json({
      branches: branches.map((b) => ({ id: b._id, name: b.name })),
      items: items.map((i) => ({ id: i._id, workspaceId: i.workspaceId, name: i.name, tag: i.tag, price: i.price, seats: i.seats })),
    });
  });

  router.post('/store/bookings', async (req, res) => {
    carRental(req);
    limit(req);
    const { _id: workspaceId } = await branch(req);
    const car = await req.db.collection('fleet').findOne({ _id: str(req.body.itemId, 'car'), workspaceId, active: true });
    if (!car) throw new HttpError(404, 'Car not available');
    const from = date(req.body.from);
    const to = date(req.body.to);
    const start = Date.parse(from);
    const days = (Date.parse(to) - start) / DAY;
    if (days < 1 || days > 30) throw new HttpError(400, 'Book between 1 and 30 days');
    // One day of slack for customers in time zones behind UTC.
    if (start < Date.now() - 2 * DAY || start > Date.now() + 365 * DAY) throw new HttpError(400, 'Choose a pickup date within the next year');

    const booking = {
      _id: crypto.randomUUID(), workspaceId, carId: car._id, carName: car.name,
      customer: str(req.body.customer, 'name', { max: 60 }), phone: phone(req.body.phone),
      from, to, total: days * car.price, status: 'confirmed', createdAt: new Date().toISOString(),
    };
    // Claim each day first. The unique index makes this safe when two customers click at once.
    try {
      for (let d = 0; d < days; d += 1) {
        await req.db.collection('carDays').insertOne({
          _id: crypto.randomUUID(), carId: car._id, bookingId: booking._id, day: new Date(start + d * DAY).toISOString().slice(0, 10),
        });
      }
      await req.db.collection('bookings').insertOne(booking);
    } catch (err) {
      await req.db.collection('carDays').deleteMany({ bookingId: booking._id });
      if (err.code === 11000) throw new HttpError(409, 'This car is already booked for those dates');
      throw err;
    }
    res.status(201).json({ reference: booking._id.slice(0, 8), total: booking.total });
  });

  router.post('/store/orders', async (req, res) => {
    foodDelivery(req);
    limit(req);
    const { _id: workspaceId } = await branch(req);
    const lines = req.body.items;
    if (!Array.isArray(lines) || !lines.length || lines.length > 30) throw new HttpError(400, 'Your cart is empty');
    const items = [];
    for (const line of lines) {
      const id = str(line?.id, 'item');
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 20) throw new HttpError(400, 'Invalid quantity');
      const dish = await req.db.collection('menu').findOne({ _id: id, workspaceId, active: true });
      if (!dish) throw new HttpError(404, 'An item in your cart is no longer available');
      items.push({ id, name: dish.name, qty: line.qty, price: dish.price });
    }
    const order = {
      _id: crypto.randomUUID(), workspaceId, items,
      customer: str(req.body.customer, 'name', { max: 60 }), phone: phone(req.body.phone),
      address: str(req.body.address, 'address', { max: 200, min: 5 }),
      total: items.reduce((sum, i) => sum + i.qty * i.price, 0), status: 'new', createdAt: new Date().toISOString(),
    };
    await req.db.collection('orders').insertOne(order);
    res.status(201).json({ reference: order._id.slice(0, 8), total: order.total });
  });

  return router;
};
