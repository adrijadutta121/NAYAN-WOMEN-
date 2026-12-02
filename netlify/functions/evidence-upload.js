const crypto = require('crypto');
const { json, db, getSession, enforceMutationRateLimit } = require('./_shared');

function parseMultipart(event) {
  if (!event.isBase64Encoded) throw Object.assign(new Error('Invalid multipart payload'), { statusCode: 400 });
  const contentType = event.headers['content-type'] || event.headers['Content-Type'] || '';
  const boundaryMatch = contentType.match(/boundary=([^;]+)/i);
  if (!boundaryMatch) throw Object.assign(new Error('Invalid multipart content type'), { statusCode: 400 });
  const boundary = boundaryMatch[1].replace(/^"|"$/g, '');
  const buffer = Buffer.from(event.body, 'base64');
  const marker = Buffer.from(`--${boundary}`);
  const first = buffer.indexOf(marker);
  const second = buffer.indexOf(marker, first + marker.length);
  if (first < 0 || second < 0) throw Object.assign(new Error('No file was received'), { statusCode: 400 });
  const part = buffer.subarray(first + marker.length, second);
  const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
  if (headerEnd < 0) throw Object.assign(new Error('Invalid multipart file headers'), { statusCode: 400 });
  const headers = part.subarray(0, headerEnd).toString('utf8');
  const bytes = part.subarray(headerEnd + 4, part.length - 2);
  const typeMatch = headers.match(/Content-Type:\s*([^\r\n]+)/i);
  const nameMatch = headers.match(/filename="([^"]+)"/i);
  return { bytes, mimeType: typeMatch?.[1] || 'application/octet-stream', filename: nameMatch?.[1] || 'evidence' };
}

function matchesFileSignature(bytes, mimeType) {
  if (mimeType === 'application/pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  return false;
}

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  const blocked = enforceMutationRateLimit(event);
  if (blocked) return json(blocked.statusCode, { error: blocked.message });
  if (!process.env.DATABASE_URL) return json(503, { error: 'DATABASE_URL is not configured.' });
  if (!process.env.DBBYTE_API_KEY) return json(503, { error: 'DBByte storage credentials are not configured.' });
  const evidenceId = event.queryStringParameters?.evidenceId;
  if (!evidenceId) return json(400, { error: 'Evidence ID is required.' });
  let file;
  try { file = parseMultipart(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }
  if (!['application/pdf','image/jpeg','image/png'].includes(file.mimeType)) return json(400, { error: 'Only PDF, JPG, JPEG and PNG evidence is accepted.' });
  if (file.bytes.length <= 0 || file.bytes.length > 10 * 1024 * 1024) return json(400, { error: 'Evidence must be between 1 byte and 10 MB.' });
  const sql = db();
  try {
    const evidence = await sql`
      SELECT ef.id,ef.storage_key,ef.file_size,ef.mime_type,c.id AS complaint_id,c.private_access_hash,c.user_id
      FROM evidence_files ef JOIN complaints c ON c.id=ef.complaint_id
      WHERE ef.id=${evidenceId}
    `;
    if (!evidence.length) return json(404, { error: 'Evidence metadata not found.' });
    if (Number(evidence[0].file_size) !== file.bytes.length || evidence[0].mime_type !== file.mimeType) {
      return json(400, { error: 'The uploaded file does not match its prepared metadata.' });
    }
    if (!matchesFileSignature(file.bytes, file.mimeType)) {
      return json(400, { error: 'The file contents do not match the selected PDF, JPG or PNG type.' });
    }
    const session = getSession(event);
    let authorized = session?.sub && evidence[0].user_id === session.sub;
    const suppliedToken = event.headers['x-ns-access-token'] || event.headers['X-Ns-Access-Token'];
    if (!authorized && suppliedToken) {
      const hash = crypto.createHash('sha256').update(suppliedToken).digest('hex');
      authorized = hash === evidence[0].private_access_hash;
    }
    if (!authorized) return json(403, { error: 'Evidence upload is not authorized.' });
    const baseName = file.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 150);
    const objectName = `${evidenceId}-${baseName}`;
    const form = new FormData();
    form.append('file', new Blob([file.bytes], { type: file.mimeType }), objectName);
    const upload = await fetch(`${process.env.DBBYTE_API_BASE_URL || 'https://api.dbbyte.com'}/storage/${encodeURIComponent(process.env.DBBYTE_BUCKET || 'women_safety_project')}/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.DBBYTE_API_KEY}` },
      body: form
    });
    const result = await upload.json().catch(() => ({}));
    if (!upload.ok) return json(upload.status === 409 ? 409 : 502, { error: result.error || 'DBByte rejected the evidence upload.' });
    if (typeof result.name !== 'string' || !result.name) {
      return json(502, { error: 'DBByte returned an invalid evidence reference.' });
    }
    await sql`UPDATE evidence_files SET storage_key=${result.name},mime_type=${file.mimeType},file_size=${file.bytes.length},original_filename=${baseName},uploaded_at=NOW() WHERE id=${evidenceId}`;
    return json(201, { evidenceId, storageKey: result.name, message: 'Evidence uploaded to private DBByte storage.' });
  } catch (error) {
    console.error('Evidence upload failed');
    return json(500, { error: 'Evidence upload could not be completed.' });
  }
};
