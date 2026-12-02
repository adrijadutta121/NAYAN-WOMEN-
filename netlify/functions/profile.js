const { json, parseBody, db, getSession, enforceMutationRateLimit } = require('./_shared');

const fields = ['name', 'age', 'institution', 'state', 'city'];

exports.handler = async event => {
  const session = getSession(event);
  if (!session) return json(401, { error: 'Sign in to access your profile.' });
  if (!process.env.DATABASE_URL) return json(503, { error: 'Profile storage is not configured.' });
  const sql = db();

  if (event.httpMethod === 'GET') {
    try {
      const rows = await sql`SELECT profile_information FROM users WHERE id=${session.sub}`;
      if (!rows.length) return json(404, { error: 'Profile not found.' });
      return json(200, { profile: rows[0].profile_information || {} });
    } catch (error) {
      console.error('Profile retrieval failed');
      return json(500, { error: 'Profile could not be loaded.' });
    }
  }

  if (event.httpMethod !== 'PUT') return json(405, { error: 'Method not allowed' }, { Allow: 'GET, PUT' });
  const blocked = enforceMutationRateLimit(event);
  if (blocked) return json(blocked.statusCode, { error: blocked.message });
  let body;
  try { body = parseBody(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }

  const profile = {};
  for (const field of fields) {
    if (field === 'age') {
      const age = body.age === '' || body.age === null || body.age === undefined ? null : Number(body.age);
      if (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) {
        return json(400, { error: 'Age must be a whole number between 1 and 120.' });
      }
      if (age !== null) profile.age = age;
      continue;
    }
    const value = typeof body[field] === 'string' ? body[field].trim() : '';
    const maxLength = field === 'institution' ? 200 : 120;
    if (value.length > maxLength) return json(400, { error: `${field} is too long.` });
    if (value) profile[field] = value;
  }

  try {
    const rows = await sql`
      UPDATE users SET profile_information=${JSON.stringify(profile)}::jsonb,updated_at=NOW()
      WHERE id=${session.sub}
      RETURNING profile_information
    `;
    if (!rows.length) return json(404, { error: 'Profile not found.' });
    return json(200, { profile: rows[0].profile_information });
  } catch (error) {
    console.error('Profile update failed');
    return json(500, { error: 'Profile could not be saved.' });
  }
};
