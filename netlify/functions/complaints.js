const crypto = require('crypto');
const { json, parseBody, db, getSession, enforceMutationRateLimit } = require('./_shared');

function trackingId() {
  return `NS-${new Date().getFullYear()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

exports.handler = async event => {
  const blocked = enforceMutationRateLimit(event);
  if (blocked) return json(blocked.statusCode, { error: blocked.message });
  if (!process.env.DATABASE_URL) return json(503, { error: 'Complaint storage is not configured until DATABASE_URL is available.' });
  const sql = db();
  try {
    if (event.httpMethod === 'POST') {
      let body;
      try { body = parseBody(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 5000) : '';
      const incidentType = typeof body.incidentType === 'string' ? body.incidentType.trim().slice(0, 120) : '';
      if (!description || !incidentType) return json(400, { error: 'Incident type and description are required.' });
      if (body.explicitConfirmation !== true || body.consentPreferences?.secureStorage !== true) {
        return json(400, { error: 'Consent to secure storage and explicit confirmation are required.' });
      }
      const contactMethods = ['No contact', 'Phone Call', 'WhatsApp / SMS', 'Email', 'Trusted Friend’s Number'];
      const contactMethod = contactMethods.includes(body.contactMethod) ? body.contactMethod : 'No contact';
      const contactDetails = typeof body.contactDetails === 'string' ? body.contactDetails.trim().slice(0, 254) : '';
      const phone = ['Phone Call', 'WhatsApp / SMS', 'Trusted Friend’s Number'].includes(contactMethod)
        ? contactDetails || null
        : null;
      if (contactMethod !== 'No contact' && !contactDetails) {
        return json(400, { error: 'Contact details are required for the selected contact method.' });
      }
      if (contactMethod === 'Email' && contactDetails && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactDetails)) {
        return json(400, { error: 'Enter a valid contact email address.' });
      }
      if (['Phone Call', 'WhatsApp / SMS', 'Trusted Friend’s Number'].includes(contactMethod) &&
          contactDetails && !/^[+0-9()\-\s]{6,30}$/.test(contactDetails)) {
        return json(400, { error: 'Enter a valid phone number for the selected contact method.' });
      }
      const incidentDate = typeof body.incidentDate === 'string' && body.incidentDate.trim()
        ? body.incidentDate.trim()
        : null;
      if (incidentDate && Number.isNaN(Date.parse(incidentDate))) {
        return json(400, { error: 'Enter a valid incident date and time.' });
      }
      const session = getSession(event);
      const privateAccessToken = crypto.randomBytes(24).toString('base64url');
      const privateAccessHash = crypto.createHash('sha256').update(privateAccessToken).digest('hex');
      const reference = trackingId();
      const consentPreferences = {
        secureStorage: true,
        excludeAccountName: body.consentPreferences.excludeAccountName === true
      };
      const inserted = await sql`
        WITH new_complaint AS (
          INSERT INTO complaints (tracking_id,private_access_hash,user_id,phone,incident_type,incident_date,location,description,evidence_checklist,confidentiality,immediate_danger,ongoing,preferred_contact_method,contact_details,safe_contact_hours,code_word,consent_preferences)
          VALUES (${reference},${privateAccessHash},${session?.sub || null},${phone},${incidentType},${incidentDate},${typeof body.location === 'string' ? body.location.trim().slice(0,300) || null : null},${description},${JSON.stringify(Array.isArray(body.evidenceChecklist) ? body.evidenceChecklist.slice(0,20) : [])}::jsonb,'private',${body.immediateDanger === true},${body.ongoing === true},${contactMethod},${contactMethod === 'No contact' ? null : contactDetails},${typeof body.safeContactHours === 'string' ? body.safeContactHours.trim().slice(0,100) || null : null},${typeof body.codeWord === 'string' ? body.codeWord.trim().slice(0,120) || null : null},${JSON.stringify(consentPreferences)}::jsonb)
          RETURNING id
        ),
        new_history AS (
          INSERT INTO complaint_status_history (complaint_id,previous_status,new_status,remarks)
          SELECT id,NULL,'Submitted','Complaint submitted' FROM new_complaint
          RETURNING complaint_id
        )
        SELECT id FROM new_complaint
      `;
      const complaintId = inserted[0].id;
      return json(201, { complaintId, trackingId: reference, privateAccessToken: session ? undefined : privateAccessToken, notice: 'This Nyaya Sakhi tracking ID is not an official FIR or government complaint number.' });
    }
    if (event.httpMethod === 'GET') {
      const query = event.queryStringParameters || {};
      const reference = typeof query.trackingId === 'string' ? query.trackingId.trim() : '';
      const token = typeof query.accessToken === 'string' ? query.accessToken.trim() : '';
      const session = getSession(event);
      if (query.history === 'true') {
        if (!session?.sub) return json(401, { error: 'Sign in to view your submitted complaints.' });
        const complaints = await sql`
          SELECT id,tracking_id,incident_type,incident_date,location,status,created_at,updated_at
          FROM complaints
          WHERE user_id=${session.sub}
          ORDER BY created_at DESC
        `;
        return json(200, { complaints });
      }
      if (!reference) return json(400, { error: 'A tracking ID is required.' });
      let complaint;
      if (session?.sub) {
        complaint = await sql`SELECT id,tracking_id,user_id,complainant_name,incident_type,incident_date,location,description,evidence_checklist,immediate_danger,ongoing,preferred_contact_method,contact_details,safe_contact_hours,code_word,consent_preferences,status,created_at FROM complaints WHERE tracking_id=${reference} AND user_id=${session.sub}`;
      } else {
        const accessToken = event.headers['x-ns-access-token'] || event.headers['X-Ns-Access-Token'] || token;
        if (!accessToken) return json(400, { error: 'A private access token is required.' });
        const accessHash = crypto.createHash('sha256').update(accessToken).digest('hex');
        complaint = await sql`SELECT id,tracking_id,user_id,complainant_name,incident_type,incident_date,location,description,evidence_checklist,immediate_danger,ongoing,preferred_contact_method,contact_details,safe_contact_hours,code_word,consent_preferences,status,created_at FROM complaints WHERE tracking_id=${reference} AND private_access_hash=${accessHash}`;
      }
      if (!complaint.length) return json(404, { error: 'No matching complaint was found.' });
      const history = await sql`SELECT previous_status,new_status,remarks,created_at FROM complaint_status_history WHERE complaint_id=${complaint[0].id} ORDER BY created_at ASC`;
      return json(200, { complaint: complaint[0], history });
    }
    return json(405, { error: 'Method not allowed' }, { Allow: 'GET, POST' });
  } catch (error) {
    console.error('Complaint operation failed', {
      name: typeof error.name === 'string' ? error.name : null,
      code: typeof error.code === 'string' ? error.code : null,
      status: Number.isInteger(error.statusCode) ? error.statusCode : null
    });
    return json(500, { error: 'The complaint operation could not be completed.' });
  }
};
