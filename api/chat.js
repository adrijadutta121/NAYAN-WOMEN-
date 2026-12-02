const emergencyPatterns = /suicid|kill myself|immediate danger|bleeding|abuse happening now|under attack/i;
const { generateText } = require('../lib/gemini');

function send(res, status, body) {
  res.status(status).json(body);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Method not allowed' });
  }
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2000) : '';
  if (!message) return send(res, 400, { error: 'A message is required' });
  if (emergencyPatterns.test(message)) {
    return send(res, 200, {
      reply: 'If you are in immediate danger, move to a safer place and call 112 now. In India, 112 connects emergency response services. Do not wait for this chat.'
    });
  }
  try {
    const reply = await generateText(message, {
      systemInstruction: 'You assist women in India with safety and general legal information. Never invent laws or procedures. Prefer official India Code, NALSA, Mission Shakti and cybercrime.gov.in sources. State that you are not a substitute for a lawyer. Respond briefly for emergencies and prioritize 112.',
      maxOutputTokens: 700,
      temperature: 0.2
    });
    return send(res, 200, { reply });
  } catch (error) {
    const status = error.statusCode || error.status;
    if (status === 429) return send(res, 429, { error: 'AI quota or rate limit reached. Try again later.' });
    if (error.code === 'AI_NOT_CONFIGURED') return send(res, 503, { error: 'AI assistance is not configured.' });
    if (status === 503) return send(res, 503, { error: 'The AI service is temporarily unavailable. Please try again later.' });
    if (status === 504 || error.name === 'AbortError') return send(res, 504, { error: 'The AI request timed out.' });
    console.error('Gemini request failed', { status: Number.isInteger(status) ? status : null });
    return send(res, 502, { error: 'The AI service could not be reached.' });
  }
};
