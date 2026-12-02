const crypto = require('crypto');
const { neon } = require('@neondatabase/serverless');

function json(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  };
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

function getCookie(event, name) {
  const cookies = event.headers?.cookie || event.headers?.Cookie || '';
  const match = cookies.split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`) );
  return match ? match.slice(name.length + 1) : null;
}

function sign(payload) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', process.env.JWT_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verify(token) {
  if (!token || !process.env.JWT_SECRET) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', process.env.JWT_SECRET).update(data).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    return payload.exp && payload.exp >= Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  const [kind, salt, derived] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !derived) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const actual = Buffer.from(derived, 'hex');
  return actual.length === candidate.length && crypto.timingSafeEqual(actual, candidate);
}

function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL);
}

function sessionCookie(token, secure = process.env.APP_BASE_URL?.startsWith('https://')) {
  const attributes = ['Path=/','HttpOnly','SameSite=Lax',`Max-Age=${60 * 60}`];
  if (secure) attributes.push('Secure');
  return `ns_session=${token}; ${attributes.join('; ')}`;
}

function clearSessionCookie(secure = process.env.APP_BASE_URL?.startsWith('https://')) {
  const attributes = ['Path=/','HttpOnly','SameSite=Lax','Max-Age=0'];
  if (secure) attributes.push('Secure');
  return `ns_session=; ${attributes.join('; ')}`;
}

function getSession(event) {
  return verify(getCookie(event, 'ns_session'));
}

const mutationWindows = new Map();
function enforceMutationRateLimit(event, limit = 20, windowMs = 15 * 60 * 1000) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(event.httpMethod)) return null;
  const origin = event.headers?.origin || event.headers?.Origin;
  const host = event.headers?.host || event.headers?.Host;
  if (origin && host) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host !== host) return Object.assign(new Error('Cross-origin mutation is not allowed'), { statusCode: 403 });
    } catch {
      return Object.assign(new Error('Invalid request origin'), { statusCode: 403 });
    }
  }
  const ip = event.headers['x-nf-client-connection-ip'] || event.headers['client-ip'] || event.headers['x-forwarded-for']?.split(',')[0] || 'unknown';
  const key = `${ip}:${event.path || ''}`;
  const now = Date.now();
  const state = mutationWindows.get(key);
  if (!state || now - state.start >= windowMs) {
    mutationWindows.set(key, { start: now, count: 1 });
    return null;
  }
  state.count++;
  if (state.count > limit) return Object.assign(new Error('Too many requests. Please try again later.'), { statusCode: 429 });
  return null;
}

module.exports = { json, parseBody, getCookie, sign, verify, hashPassword, verifyPassword, db, sessionCookie, clearSessionCookie, getSession, enforceMutationRateLimit };
