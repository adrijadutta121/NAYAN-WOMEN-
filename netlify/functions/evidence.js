const crypto = require('crypto');
const { json, parseBody, db, getSession } = require('./_shared');

const allowed = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png']
};
const maxBytes = 10 * 1024 * 1024;

function storageConfigured() {
  return Boolean(process.env.DBBYTE_API_KEY && process.env.DBBYTE_BUCKET &&
    process.env.DBBYTE_API_BASE_URL);
}

function dbByteHeaders(extra = {}) {
  return { Authorization: `Bearer ${process.env.DBBYTE_API_KEY}`, ...extra };
}

async function dbByteRequest(path, options = {}) {
  const response = await fetch(`${process.env.DBBYTE_API_BASE_URL || 'https://api.dbbyte.com'}${path}`, options);
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : await response.arrayBuffer();
  if (!response.ok) {
    const message = typeof body === 'object' && body && 'error' in body ? body.error : 'DBByte storage request failed';
    throw Object.assign(new Error(message), { statusCode: response.status });
  }
  return body;
}

exports.handler = async event => {
  const method = event.httpMethod;
  if (!process.env.DATABASE_URL) return json(503, { error: 'DATABASE_URL is not configured.' });
  if (!storageConfigured()) return json(503, { error: 'Private evidence storage is not configured. Set DBBYTE_API_KEY, DBBYTE_BUCKET and DBBYTE_API_BASE_URL.' });
  const sql = db();
  const session = getSession(event);
  try {
    if (method === 'POST') {
      if (event.isBase64Encoded || event.headers['content-type']?.includes('multipart/form-data')) {
        return json(400, { error: 'Evidence files must use the upload preparation endpoint and then be sent as multipart form data.' });
      }
      let body;
      try { body = parseBody(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }
      const complaintId = typeof body.complaintId === 'string' ? body.complaintId : '';
      const filename = typeof body.filename === 'string' ? body.filename.trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200) : '';
      const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
      const size = Number(body.size);
      const category = typeof body.category === 'string' ? body.category : '';
      const capturedAt = typeof body.capturedAt === 'string' && body.capturedAt
        ? body.capturedAt
        : null;
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '';
      if (!complaintId || !filename || !allowed[mimeType] || !Number.isSafeInteger(size) || size <= 0 || size > maxBytes) {
        return json(400, { error: 'Invalid complaint, file name, MIME type or upload size.' });
      }
      if (!['digital', 'medical', 'audio', 'official', 'witness'].includes(category)) {
        return json(400, { error: 'Select a valid evidence category.' });
      }
      if (capturedAt && !/^\d{4}-\d{2}-\d{2}$/.test(capturedAt)) {
        return json(400, { error: 'Enter a valid evidence date.' });
      }
      let complaint;
      if (session?.sub) {
        complaint = await sql`SELECT id FROM complaints WHERE id=${complaintId} AND user_id=${session.sub}`;
      } else {
        const token = event.headers['x-ns-access-token'] || event.headers['X-Ns-Access-Token'] ||
          (typeof body.accessToken === 'string' ? body.accessToken : '');
        if (!token) return json(403, { error: 'Private access authorization is required.' });
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        complaint = await sql`SELECT id FROM complaints WHERE id=${complaintId} AND private_access_hash=${hash}`;
      }
      if (!complaint.length) return json(403, { error: 'Evidence upload is not authorized for this complaint.' });
      const key = `evidence/${crypto.randomUUID()}-${allowed[mimeType][0]}-${filename}`;
      const metadata = await sql`
        INSERT INTO evidence_files (complaint_id,original_filename,storage_key,mime_type,file_size,uploaded_by,evidence_category,captured_at,description)
        VALUES (${complaintId},${filename},${key},${mimeType},${size},${session?.sub || null},${category},${capturedAt},${description || null})
        RETURNING id
      `;
      const uploadUrl = `/.netlify/functions/evidence-upload?evidenceId=${encodeURIComponent(metadata[0].id)}&key=${encodeURIComponent(key)}&filename=${encodeURIComponent(filename)}&mimeType=${encodeURIComponent(mimeType)}&size=${size}`;
      await sql`
        UPDATE evidence_files SET storage_key=${key} WHERE id=${metadata[0].id}
      `;
      return json(200, { evidenceId: metadata[0].id, uploadUrl, expiresIn: 300, message: 'Evidence metadata created. Upload through the authorized multipart endpoint.' });
    }
    if (method === 'GET') {
      const query = event.queryStringParameters || {};
      if (typeof query.complaintId === 'string' && query.complaintId) {
        let authorizedComplaint;
        if (session?.sub) {
          authorizedComplaint = await sql`SELECT id FROM complaints WHERE id=${query.complaintId} AND user_id=${session.sub}`;
        } else {
          const token = event.headers['x-ns-access-token'] || event.headers['X-Ns-Access-Token'] ||
            (typeof query.accessToken === 'string' ? query.accessToken : '');
          if (!token) return json(403, { error: 'Evidence access is not authorized.' });
          const hash = crypto.createHash('sha256').update(token).digest('hex');
          authorizedComplaint = await sql`SELECT id FROM complaints WHERE id=${query.complaintId} AND private_access_hash=${hash}`;
        }
        if (!authorizedComplaint.length) return json(403, { error: 'Evidence access is not authorized.' });
        const files = await sql`
          SELECT id,original_filename,mime_type,file_size,evidence_category,captured_at,description,created_at
          FROM evidence_files WHERE complaint_id=${query.complaintId} AND uploaded_at IS NOT NULL ORDER BY created_at DESC
        `;
        return json(200, { files });
      }
      const evidenceId = typeof query.evidenceId === 'string' ? query.evidenceId : '';
      if (!evidenceId) return json(400, { error: 'Evidence ID is required.' });
      const evidence = await sql`
        SELECT ef.id,ef.storage_key,ef.mime_type,c.user_id,c.id AS complaint_id,c.private_access_hash
        FROM evidence_files ef JOIN complaints c ON c.id=ef.complaint_id
        WHERE ef.id=${evidenceId} AND ef.uploaded_at IS NOT NULL
      `;
      if (!evidence.length) return json(404, { error: 'Evidence not found.' });
      let authorized = false;
      if (session?.sub) authorized = evidence[0].user_id === session.sub;
      if (!authorized) {
        const token = event.headers['x-ns-access-token'] || event.headers['X-Ns-Access-Token'] ||
          (typeof query.accessToken === 'string' ? query.accessToken : '');
        if (token) {
          const hash = crypto.createHash('sha256').update(token).digest('hex');
          authorized = hash === evidence[0].private_access_hash;
        }
      }
      if (!authorized) return json(403, { error: 'Evidence access is not authorized.' });
      const name = evidence[0].storage_key;
      const signed = await dbByteRequest(`/storage/${encodeURIComponent(process.env.DBBYTE_BUCKET)}/sign/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: dbByteHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ expiresIn: 300 })
      });
      return json(200, { downloadUrl: signed.url, expiresIn: 300 });
    }
    return json(405, { error: 'Method not allowed' }, { Allow: 'GET, POST' });
  } catch (error) {
    console.error('Evidence operation failed', {
      name: typeof error.name === 'string' ? error.name : null,
      code: typeof error.code === 'string' ? error.code : null,
      status: Number.isInteger(error.statusCode) ? error.statusCode : null
    });
    return json(500, { error: 'Evidence storage operation could not be completed.' });
  }
};
