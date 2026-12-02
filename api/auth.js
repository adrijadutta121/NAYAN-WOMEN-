const crypto = require('crypto');
const { hasDatabase, sql } = require('../lib/db');

function json(res, status, body) {
  res.status(status).json(body);
}

function sign(payload) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', process.env.JWT_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verify(token) {
  if (!token || !process.env.JWT_SECRET) return null;
  const [encoded, signature] = token.split('.');
  const expected = crypto.createHmac('sha256', process.env.JWT_SECRET).update(encoded).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  if (payload.exp < Date.now()) return null;
  return payload;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  const [kind, salt, derived] = stored.split('$');
  if (kind !== 'scrypt') return false;
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(derived, 'hex'));
}

module.exports = async function handler(req, res) {
  if (!hasDatabase()) return json(res, 503, { error: 'Authentication is unavailable until DATABASE_URL is configured.' });
  const action = req.query.action;

  if (req.method === 'POST' && action === 'register') {
    const { fullName, email, phone, password } = req.body || {};
    if (!fullName || !email || !password) return json(res, 400, { error: 'Full name, email and password are required.' });
    if (String(password).length < 10) return json(res, 400, { error: 'Password must contain at least 10 characters.' });
    const normalizedEmail = String(email).trim().toLowerCase();
    try {
      await sql`
        INSERT INTO users (full_name, email, phone, password_hash)
        VALUES (${String(fullName).trim().slice(0, 120)}, ${normalizedEmail},
                ${phone ? String(phone).trim().slice(0, 30) : null},
                ${hashPassword(String(password))})
      `;
      return json(res, 201, { message: 'Account created. You may now log in.' });
    } catch (error) {
      if (String(error.message).toLowerCase().includes('duplicate')) {
        return json(res, 409, { error: 'An account with this email already exists.' });
      }
      console.error('Registration failed');
      return json(res, 500, { error: 'The account could not be created.' });
    }
  }

  if (req.method === 'POST' && action === 'login') {
    const { email, password } = req.body || {};
    if (!email || !password) return json(res, 400, { error: 'Email and password are required.' });
    try {
      const users = await sql`
        SELECT id, full_name, role, password_hash, account_status
        FROM users WHERE email = ${String(email).trim().toLowerCase()}
      `;
      if (!users.length || users[0].account_status !== 'active' || !verifyPassword(String(password), users[0].password_hash)) {
        return json(res, 401, { error: 'Invalid email or password.' });
      }
      const token = sign({ sub: users[0].id, role: users[0].role, exp: Date.now() + 60 * 60 * 1000 });
      res.setHeader('Set-Cookie', `ns_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600`);
      return json(res, 200, { name: users[0].full_name, role: users[0].role });
    } catch (error) {
      console.error('Login failed');
      return json(res, 500, { error: 'Login could not be completed.' });
    }
  }

  if (req.method === 'POST' && action === 'logout') {
    res.setHeader('Set-Cookie', 'ns_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return json(res, 200, { message: 'Logged out.' });
  }

  res.setHeader('Allow', 'POST');
  return json(res, 405, { error: 'Method not allowed' });
};
