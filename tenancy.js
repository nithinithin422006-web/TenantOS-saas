'use strict';
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED = new Set(['www', 'api', 'admin', 'app', 'static', 'mail']);

function parseHost(header) {
  if (typeof header !== 'string') return null;
  const match = /^([a-z0-9.-]+?)\.?(?::\d{1,5})?$/i.exec(header);
  return match ? match[1].toLowerCase() : null;
}

/** <slug>.APP_DOMAIN -> slug lookup; anything else -> verified custom domain lookup. */
function tenantQuery(host, appDomain) {
  if (!host || host === appDomain) return null;
  if (host.endsWith(`.${appDomain}`)) {
    const slug = host.slice(0, -(appDomain.length + 1));
    return SLUG.test(slug) && !RESERVED.has(slug) ? { slug } : null;
  }
  return { domains: host };
}

function resolveTenant({ databases, config }) {
  return async (req, res, next) => {
    // Only the Host header decides the tenant. Never a body field, query or custom header.
    const query = tenantQuery(parseHost(req.headers.host), config.appDomain);
    const tenant = query && (await databases.control.collection('tenants').findOne(query));
    if (!tenant) return res.status(404).json({ error: 'Unknown workspace address' });
    if (tenant.status !== 'active') return res.status(403).json({ error: 'This account is suspended' });
    req.tenant = Object.freeze({ slug: tenant.slug, name: tenant.name, type: tenant.type });
    req.db = await databases.tenantDb(tenant); // routes only ever see this handle
    next();
  };
}

module.exports = { resolveTenant, tenantQuery, parseHost, SLUG, RESERVED };
