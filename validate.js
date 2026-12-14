'use strict';
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Type checks stop operator injection such as { "email": { "$ne": null } }.
function str(value, name, { max = 120, min = 1 } = {}) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) {
    throw new HttpError(400, `Invalid ${name}`);
  }
  return value.trim();
}

function email(value) {
  const v = str(value, 'email', { max: 200 }).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(v)) throw new HttpError(400, 'Invalid email');
  return v;
}

function strList(value, name, max = 50) {
  if (!Array.isArray(value) || value.length > max) throw new HttpError(400, `Invalid ${name}`);
  return [...new Set(value.map((v) => str(v, name)))];
}

module.exports = { HttpError, str, email, strList };
