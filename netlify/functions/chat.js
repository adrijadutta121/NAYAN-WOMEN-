const emergencyPattern = /suicid|kill myself|immediate danger|bleeding|abuse happening now|under attack|attack happening|112/i;
const { json, parseBody, db, getSession, enforceMutationRateLimit } = require('./_shared');
const { generateText } = require('../../lib/gemini');

exports.handler = async event => {
  if (!['GET', 'POST', 'DELETE'].includes(event.httpMethod)) {
    return json(405, { error: 'Method not allowed' }, { Allow: 'GET, POST, DELETE' });
  }
  const blocked = enforceMutationRateLimit(event);
  if (blocked) return json(blocked.statusCode, { error: blocked.message });
  const session = getSession(event);
  if (!session) return json(401, { error: 'Sign in to use the assistant and access private chat history.' });
  if (!process.env.DATABASE_URL) return json(503, { error: 'Chat history is not configured.' });
  const sql = db();
  const query = event.queryStringParameters || {};
  const sessionId = typeof query.sessionId === 'string' ? query.sessionId : '';
  if (event.httpMethod === 'GET' || event.httpMethod === 'DELETE') {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      return json(400, { error: 'A valid chat session ID is required.' });
    }
    try {
      if (event.httpMethod === 'DELETE') {
        await sql`DELETE FROM chat_sessions WHERE id=${sessionId} AND user_id=${session.sub}`;
        return json(200, { message: 'Chat history deleted.' });
      }
      const history = await sql`
        SELECT cm.role,cm.message,cm.created_at
        FROM chat_messages cm JOIN chat_sessions cs ON cs.id=cm.session_id
        WHERE cs.id=${sessionId} AND cs.user_id=${session.sub}
        ORDER BY cm.created_at ASC
      `;
      return json(200, { messages: history });
    } catch (error) {
      console.error('Chat history operation failed');
      return json(500, { error: 'Chat history could not be loaded.' });
    }
  }
  let body;
  try { body = parseBody(event); } catch (error) { return json(error.statusCode || 400, { error: error.message }); }
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  if (!message) return json(400, { error: 'A message is required' });
  let chatSessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
  if (chatSessionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chatSessionId)) {
    return json(400, { error: 'Invalid chat session ID.' });
  }
  try {
    if (chatSessionId) {
      const ownedSession = await sql`SELECT id FROM chat_sessions WHERE id=${chatSessionId} AND user_id=${session.sub}`;
      if (!ownedSession.length) return json(404, { error: 'Chat session was not found.' });
    }
  } catch (error) {
    console.error('Chat session could not be verified');
    return json(500, { error: 'Chat session could not be verified.' });
  }
  const ensureSession = async () => {
    if (chatSessionId) return;
    const created = await sql`INSERT INTO chat_sessions(user_id) VALUES(${session.sub}) RETURNING id`;
    chatSessionId = created[0].id;
  };
  const storeMessages = async reply => sql`
    INSERT INTO chat_messages(session_id,role,message)
    VALUES (${chatSessionId},'user',${message}),(${chatSessionId},'assistant',${reply})
  `;
  if (emergencyPattern.test(message)) {
    const reply = 'If you are in immediate danger, move to a safer place and call 112 now. 112 is India’s national emergency number. Do not wait for this chat.';
    try {
      await ensureSession();
      await storeMessages(reply);
      return json(200, { reply, sessionId: chatSessionId });
    } catch (error) {
      console.error('Emergency chat response could not be stored');
      return json(500, { error: 'The emergency response could not be saved to chat history.' });
    }
  }
  try {
    const language = body.language === 'hi' ? 'Hindi' : 'English';
    const reply = await generateText(
      `Reply in ${language}. ${message}`,
      {
        systemInstruction: 'You assist women in India with safety and general legal awareness. Never invent legal sections, procedures or court decisions. Prefer official India Code, NALSA, Mission Shakti and cybercrime.gov.in sources. Clearly say you are not a substitute for a lawyer. For emergencies, prioritize calling 112.',
        maxOutputTokens: 700,
        temperature: 0.2
      }
    );
    await ensureSession();
    await storeMessages(reply);
    return json(200, { reply, sessionId: chatSessionId });
  } catch (error) {
    const status = error.statusCode || error.status;
    if (status === 429) return json(429, { error: 'AI quota or rate limit reached. Try again later.' });
    if (error.name === 'AbortError') return json(504, { error: 'The AI request timed out.' });
    if (error.code === 'AI_NOT_CONFIGURED') return json(503, { error: 'AI assistance is not configured.' });
    if (status === 503) return json(503, { error: 'The AI service is temporarily unavailable. Please try again later.' });
    if (status === 504) return json(504, { error: 'The AI request timed out.' });
    console.error('Gemini request failed');
    return json(502, { error: 'The AI service is temporarily unavailable.' });
  }
};
