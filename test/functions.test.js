const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Netlify configuration and required functions exist', () => {
  const root = path.resolve(__dirname, '..');
  assert.ok(fs.existsSync(path.join(root, 'netlify.toml')));
  for (const name of ['chat','complaint-draft','auth','complaints','evidence','evidence-upload','_shared']) {
    assert.ok(fs.existsSync(path.join(root, 'netlify', 'functions', `${name}.js`)), `missing ${name}.js`);
  }
  const html = fs.readFileSync(path.join(root, 'Nyaya Sakhi – Prototype.html'), 'utf8');
  assert.match(html, /\/api\/complaint-draft/);
  assert.match(html, /createVoiceInput/);
  assert.match(html, /new SpeechSynthesisUtterance/);
  assert.match(html, /speechSynthesis\.pause\(\)/);
  assert.match(html, /speechSynthesis\.resume\(\)/);
  assert.match(html, /speechSynthesis\.cancel\(\)/);
  assert.match(html, /addControl\('Replay'/);
  assert.match(html, /stopAssistantSpeech\(\);\s*routeWithoutSpeech\(\)/);
});

test('Migrations cover core application and sensitive-data fields', () => {
  const root = path.resolve(__dirname, '..');
  const sql = fs.readFileSync(path.join(root, 'migrations', '001_init.sql'), 'utf8') +
    fs.readFileSync(path.join(root, 'migrations', '002_complete_schema.sql'), 'utf8') +
    fs.readFileSync(path.join(root, 'migrations', '003_sensitive_fields.sql'), 'utf8');
  for (const table of ['users','complaints','complaint_status_history','trusted_contacts','chat_sessions','chat_messages','evidence_files','notifications','complaint_categories']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}|ALTER TABLE ${table}|TABLE ${table}`, 'i'));
  }
  const uploadMigration = fs.readFileSync(path.join(root, 'migrations', '004_evidence_upload_state.sql'), 'utf8');
  for (const field of ['immediate_danger','preferred_contact_method','contact_details','consent_preferences','evidence_category','captured_at']) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${field}`, 'i'));
  }
  assert.match(uploadMigration, /ADD COLUMN IF NOT EXISTS uploaded_at/i);
});

test('Evidence UI sends metadata and uses authenticated listing and download APIs', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'Nyaya Sakhi – Prototype.html'), 'utf8');
  const start = html.lastIndexOf('P.evidence.init = () => {');
  const end = html.indexOf('const originalAssistant = P.assistant;', start);
  assert.ok(start >= 0 && end > start, 'active evidence initializer must exist');
  const evidence = html.slice(start, end);
  assert.match(evidence, /category:\s*\$\('#evCategory'\)\.value/);
  assert.match(evidence, /capturedAt:\s*\$\('#evDate'\)\.value/);
  assert.match(evidence, /description:\s*\$\('#evDescription'\)\.value\.trim\(\)/);
  assert.match(evidence, /\/api\/evidence\?complaintId=/);
  assert.match(evidence, /\/api\/evidence\?evidenceId=/);
  assert.match(evidence, /if \(!evidenceRows\.isConnected \|\| !evidenceEmpty\.isConnected\) return/);
});

test('AI complaint drafts require a signed-in user and explicit consent', async () => {
  const { handler } = require('../netlify/functions/complaint-draft');
  const { sign } = require('../netlify/functions/_shared');
  const previousSecret = process.env.JWT_SECRET;
  const previousApiKey = process.env.GEMINI_API_KEY;
  process.env.JWT_SECRET = 'test-secret-for-complaint-draft';
  try {
    const unauthorized = await handler({
      httpMethod: 'POST',
      headers: { host: 'example.test' },
      body: JSON.stringify({ chronology: 'Synthetic test only.' })
    });
    assert.equal(unauthorized.statusCode, 401);

    const cookie = `ns_session=${sign({ sub: 'synthetic-user', exp: Date.now() + 60000 })}`;
    const noConsent = await handler({
      httpMethod: 'POST',
      headers: { host: 'example.test', cookie },
      body: JSON.stringify({ chronology: 'Synthetic test only.' })
    });
    assert.equal(noConsent.statusCode, 400);

    const noFacts = await handler({
      httpMethod: 'POST',
      headers: { host: 'example.test', cookie },
      body: JSON.stringify({ consentToAI: true, chronology: '' })
    });
    assert.equal(noFacts.statusCode, 400);

    delete process.env.GEMINI_API_KEY;
    const notConfigured = await handler({
      httpMethod: 'POST',
      headers: { host: 'example.test', cookie },
      body: JSON.stringify({ consentToAI: true, chronology: 'Synthetic test only.' })
    });
    assert.equal(notConfigured.statusCode, 503);
    assert.equal(JSON.parse(notConfigured.body).error, 'AI assistance is not configured.');
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
  }
});

test('Gemini provider 503 is distinct from missing configuration', async () => {
  const geminiPath = require.resolve('../lib/gemini');
  const handlerPath = require.resolve('../netlify/functions/complaint-draft');
  const geminiModule = require.cache[geminiPath] || require(geminiPath);
  const originalGeminiExports = geminiModule.exports;
  const originalHandler = require.cache[handlerPath];
  const previousSecret = process.env.JWT_SECRET;
  geminiModule.exports = {
    generateText: async () => {
      throw Object.assign(new Error('Provider unavailable'), { status: 503 });
    }
  };
  delete require.cache[handlerPath];
  process.env.JWT_SECRET = 'test-secret-for-complaint-draft';

  try {
    const { handler } = require(handlerPath);
    const { sign } = require('../netlify/functions/_shared');
    const cookie = `ns_session=${sign({ sub: 'synthetic-user', exp: Date.now() + 60000 })}`;
    const response = await handler({
      httpMethod: 'POST',
      headers: { host: 'example.test', cookie },
      body: JSON.stringify({ consentToAI: true, chronology: 'Synthetic test only.' })
    });

    assert.equal(response.statusCode, 503);
    assert.equal(JSON.parse(response.body).error, 'The AI service is temporarily unavailable. Please try again later.');
  } finally {
    geminiModule.exports = originalGeminiExports;
    if (originalHandler) require.cache[handlerPath] = originalHandler;
    else delete require.cache[handlerPath];
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
