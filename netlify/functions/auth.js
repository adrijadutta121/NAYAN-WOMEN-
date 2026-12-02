const { json, parseBody, db, hashPassword, verifyPassword, sign, clearSessionCookie, sessionCookie, enforceMutationRateLimit } = require('./_shared');

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  const blocked = enforceMutationRateLimit(event);
  if (blocked) return json(blocked.statusCode, { error: blocked.message });
  let body;
  try { body = parseBody(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }
  const action = event.queryStringParameters?.action;
  if (!process.env.DATABASE_URL) return json(503, { error: 'Authentication is unavailable until DATABASE_URL is configured.' });
  const sql = db();

  try {
    if (action === 'register') {
      const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 120) : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 30) : null;
      const password = typeof body.password === 'string' ? body.password : '';
      if (!fullName || !email || !password) return json(400, { error: 'Full name, email and password are required.' });
      if (password.length < 10) return json(400, { error: 'Password must contain at least 10 characters.' });
      try {
        await sql`INSERT INTO users (full_name,email,phone,password_hash) VALUES (${fullName},${email},${phone},${hashPassword(password)})`;
      } catch (error) {
        if (String(error.message).toLowerCase().includes('duplicate')) return json(409, { error: 'An account with this email already exists.' });
        throw error;
      }
      return json(201, { message: 'Account created. You may now log in.' });
    }
    if (action === 'login') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const users = await sql`SELECT id,full_name,role,password_hash,account_status FROM users WHERE email=${email}`;
      if (!users.length || users[0].account_status !== 'active' || !verifyPassword(password, users[0].password_hash)) {
        return json(401, { error: 'Invalid email or password.' });
      }
      if (!process.env.JWT_SECRET) return json(503, { error: 'JWT_SECRET is not configured.' });
      const token = sign({ sub: users[0].id, role: users[0].role, exp: Date.now() + 3600000 });
      return json(200, { name: users[0].full_name, role: users[0].role }, { 'Set-Cookie': sessionCookie(token) });
    }
    if (action === 'logout') return json(200, { message: 'Logged out.' }, { 'Set-Cookie': clearSessionCookie() });
    return json(400, { error: 'Unknown authentication action.' });
  } catch (error) {
    console.error('Authentication operation failed');
    return json(500, { error: 'The authentication operation could not be completed.' });
  }
};
