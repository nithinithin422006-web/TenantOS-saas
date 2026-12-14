'use strict';
function loadConfig(env = process.env) {
  const config = {
    mongoUrl: env.MONGO_URL || 'mongodb://localhost:27017',
    controlDb: env.CONTROL_DB || 'saas_control',
    appDomain: (env.APP_DOMAIN || 'localhost').toLowerCase(),
    port: Number(env.PORT || 4000),
    secureCookies: env.SECURE_COOKIES === 'true',
    perTenantUsers: env.PER_TENANT_DB_USERS === 'true',
    masterKey: env.MASTER_KEY || '',
  };
  if (config.perTenantUsers && !/^[0-9a-f]{64}$/i.test(config.masterKey)) {
    throw new Error('MASTER_KEY must be 64 hex characters when PER_TENANT_DB_USERS=true');
  }
  return config;
}
module.exports = { loadConfig };
