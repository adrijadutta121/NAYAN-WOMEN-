const crypto = require('crypto');
const { hasDatabase, sql } = require('../lib/db');

function trackingId() {
  return `NS-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function json(res, status, body) {
  res.status(status).json(body);
}

module.exports = async function handler(req, res) {
  if (req.method === 'POST') {
    if (!hasDatabase()) return json(res, 503, { error: 'Server complaint storage is not configured. This report was not submitted.' });
    const body = req.body || {};
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 5000) : '';
    const incidentType = typeof body.incidentType === 'string' ? body.incidentType.trim().slice(0, 120) : '';
    if (!description || !incidentType) return json(res, 400, { error: 'Incident type and description are required.' });
    if (body.explicitConfirmation !== true) return json(res, 400, { error: 'Explicit confirmation is required.' });

    const accessToken = crypto.randomBytes(24).toString('base64url');
    const accessHash = crypto.createHash('sha256').update(accessToken).digest('hex');
    const id = trackingId();
    try {
      await sql`
        INSERT INTO complaints (
          tracking_id, private_access_hash, complainant_name, phone,
          incident_type, incident_date, location, description, evidence_checklist
        ) VALUES (
          ${id}, ${accessHash}, ${body.complainantName?.slice(0, 120) || null},
          ${body.phone?.slice(0, 30) || null}, ${incidentType},
          ${body.incidentDate || null}, ${body.location?.slice(0, 300) || null},
          ${description}, ${JSON.stringify(body.evidenceChecklist || [])}::jsonb
        )
      `;
      await sql`
        INSERT INTO complaint_status_history (complaint_id, previous_status, new_status, remarks)
        SELECT id, NULL, 'Submitted', 'Complaint submitted'
        FROM complaints WHERE tracking_id = ${id}
      `;
      return json(res, 201, {
        trackingId: id,
        privateAccessToken: accessToken,
        notice: 'This Nyaya Sakhi tracking ID is not an official FIR or government complaint number.'
      });
    } catch (error) {
      console.error('Complaint insert failed');
      return json(res, 500, { error: 'The complaint could not be saved.' });
    }
  }

  if (req.method === 'GET') {
    if (!hasDatabase()) return json(res, 503, { error: 'Server complaint tracking is not configured.' });
    const trackingId = typeof req.query.trackingId === 'string' ? req.query.trackingId.trim() : '';
    const accessToken = typeof req.query.accessToken === 'string' ? req.query.accessToken.trim() : '';
    if (!trackingId || !accessToken) return json(res, 400, { error: 'Tracking ID and private access token are required.' });
    const accessHash = crypto.createHash('sha256').update(accessToken).digest('hex');
    try {
      const complaint = await sql`
        SELECT id, tracking_id, incident_type, incident_date, location, description,
               evidence_checklist, status, created_at
        FROM complaints
        WHERE tracking_id = ${trackingId} AND private_access_hash = ${accessHash}
      `;
      if (!complaint.length) return json(res, 404, { error: 'No matching complaint was found.' });
      const history = await sql`
        SELECT previous_status, new_status, remarks, created_at
        FROM complaint_status_history
        WHERE complaint_id = ${complaint[0].id}
        ORDER BY created_at ASC
      `;
      return json(res, 200, { complaint: complaint[0], history });
    } catch (error) {
      console.error('Complaint lookup failed');
      return json(res, 500, { error: 'The complaint could not be retrieved.' });
    }
  }
  res.setHeader('Allow', 'GET, POST');
  return json(res, 405, { error: 'Method not allowed' });
};
