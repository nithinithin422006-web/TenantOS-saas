'use strict';
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { resolveTenant } = require('./tenancy');
const { requireUser, sameOriginWrites } = require('./auth');

function createApp({ databases, config }) {
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(resolveTenant({ databases, config })); // 1. which company?
  api.use(express.json({ limit: '32kb' }));
  api.use(sameOriginWrites);
  api.use(require('./routes/auth').publicRoutes(config));
  api.use(require('./routes/store')()); // customer pages: no staff login
  api.use(requireUser(config)); // 2. which user? (everything below is private)
  api.use(require('./routes/auth').privateRoutes()); // 3. may they? (per route)
  api.use(require('./routes/roles')());
  api.use(require('./routes/workspaces')());
  api.use(require('./routes/members')());
  api.use(require('./routes/billing')());
  api.use(require('./routes/operations')());
  api.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use('/api', api);

  const dist = path.join(__dirname, '../../web/dist');
  if (fs.existsSync(dist)) app.use(express.static(dist));

  app.use((err, req, res, next) => {
    const status = err.status || (err.code === 11000 ? 409 : 500);
    if (status === 500) console.error(err);
    const message = status === 500 ? 'Something went wrong' : err.code === 11000 ? 'That already exists' : err.message;
    res.status(status).json({ error: message });
  });
  return app;
}

module.exports = { createApp };
