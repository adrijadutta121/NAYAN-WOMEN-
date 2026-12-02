const { GoogleGenAI } = require('@google/genai');

async function generateText(prompt, {
  systemInstruction,
  maxOutputTokens = 700,
  temperature = 0.2,
  timeoutMs = 20000
} = {}) {
  if (!process.env.GEMINI_API_KEY) {
    throw Object.assign(new Error('AI assistance is not configured.'), {
      statusCode: 503,
      code: 'AI_NOT_CONFIGURED'
    });
  }

  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let response;
  try {
    response = await client.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        systemInstruction,
        maxOutputTokens,
        temperature,
        abortSignal: AbortSignal.timeout(timeoutMs)
      }
    });
  } catch (error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      throw Object.assign(new Error('The AI request timed out.'), { statusCode: 504 });
    }
    throw error;
  }
  const text = response.text?.trim();
  if (!text) throw Object.assign(new Error('The AI service returned no response.'), { statusCode: 502 });
  return text;
}

module.exports = { generateText };
