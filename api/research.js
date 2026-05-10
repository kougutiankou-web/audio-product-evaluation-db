const providerConfig = {
  openai: {
    label: 'OpenAI',
    envKey: 'OPENAI_API_KEY',
    model: process.env.OPENAI_MODEL || 'gpt-5.5'
  },
  gemini: {
    label: 'Google Gemini',
    envKey: 'GEMINI_API_KEY',
    model: process.env.GEMINI_MODEL || 'gemini-2.5-pro'
  },
  anthropic: {
    label: 'Anthropic Claude',
    envKey: 'ANTHROPIC_API_KEY',
    model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5'
  }
};

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');

  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 32_000) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function extractOutputText(response) {
  if (typeof response.output_text === 'string') return response.output_text;
  const chunks = [];
  for (const item of response.output || []) {
    for (const part of item.content || []) {
      if (part.type === 'output_text' && part.text) chunks.push(part.text);
      if (part.type === 'text' && part.text) chunks.push(part.text);
    }
  }
  return chunks.join('\n');
}

function extractGeminiText(response) {
  return (response.candidates || [])
    .flatMap(candidate => candidate.content?.parts || [])
    .map(part => part.text || '')
    .join('\n');
}

function extractClaudeText(response) {
  return (response.content || [])
    .filter(part => part.type === 'text' && part.text)
    .map(part => part.text)
    .join('\n');
}

function parseJsonFromText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('Empty AI response');
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/) || trimmed.match(/(\{[\s\S]*\})/);
    if (!match) throw new Error('AI response was not JSON');
    return JSON.parse(match[1]);
  }
}

function buildResearchPrompt(query) {
  return `
You are helping an audio product evaluation database. Research this missing product: "${query}".

Use web search. Prefer official specifications plus trustworthy third-party measurements/reviews such as Audio Science Review, RTINGS, SoundStage/NRC/Klippel/Spinorama sources, Sound On Sound, Julian Krause, Crinacle, Headphones.com, and manufacturer manuals.

Return ONLY valid JSON with this shape:
{
  "product": {
    "name": string,
    "category": string,
    "price": string,
    "grade": "S"|"A"|"B"|"C",
    "score": number,
    "confidence": "high"|"medium"|"low",
    "summary": string,
    "scores": {
      "freqResponse": number,
      "lowFreq": number,
      "thdN": number,
      "resolution": number,
      "dynamicRange": number,
      "outputPower": number
    },
    "pros": string[],
    "cons": string[],
    "notes": string,
    "sources": [{"label": string, "url": string}]
  }
}

Score strictly against high-performing products already in a serious audio database. If evidence is weak, lower confidence and say exactly what is missing in notes. Japanese text for user-facing fields.
`;
}

async function callOpenAi(apiKey, prompt) {
  const apiRes = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: providerConfig.openai.model,
      reasoning: { effort: 'low' },
      tools: [{ type: 'web_search' }],
      tool_choice: 'auto',
      include: ['web_search_call.action.sources'],
      input: prompt
    })
  });
  const data = await apiRes.json();
  if (!apiRes.ok) throw new Error(data.error?.message || 'OpenAI API request failed');
  return parseJsonFromText(extractOutputText(data));
}

async function callGemini(apiKey, prompt) {
  const model = encodeURIComponent(providerConfig.gemini.model);
  const apiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: {
        response_mime_type: 'application/json'
      }
    })
  });
  const data = await apiRes.json();
  if (!apiRes.ok) throw new Error(data.error?.message || 'Gemini API request failed');
  return parseJsonFromText(extractGeminiText(data));
}

async function callClaude(apiKey, prompt) {
  const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: providerConfig.anthropic.model,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
      tools: [{
        type: 'web_search_20250305',
        name: 'web_search',
        max_uses: 5
      }]
    })
  });
  const data = await apiRes.json();
  if (!apiRes.ok) throw new Error(data.error?.message || 'Claude API request failed');
  return parseJsonFromText(extractClaudeText(data));
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  const query = String(body.query || '').trim();
  if (!query) {
    sendJson(res, 400, { error: 'query is required' });
    return;
  }

  const provider = providerConfig[body.provider] ? body.provider : 'openai';
  const config = providerConfig[provider];
  const userApiKey = String(body.userApiKey || '').trim();
  const apiKey = userApiKey || process.env[config.envKey];
  if (!apiKey) {
    sendJson(res, 400, {
      error: `${config.label} APIキーが必要です。画面にあなたのAPIキーを入力してください。サーバー側には保存されません。`
    });
    return;
  }
  if (provider === 'openai' && userApiKey && !userApiKey.startsWith('sk-')) {
    sendJson(res, 400, { error: 'OpenAI APIキーの形式を確認してください。' });
    return;
  }
  if (provider === 'anthropic' && userApiKey && !userApiKey.startsWith('sk-ant-')) {
    sendJson(res, 400, { error: 'Anthropic APIキーの形式を確認してください。' });
    return;
  }

  const prompt = buildResearchPrompt(query);

  try {
    const parsed = provider === 'gemini'
      ? await callGemini(apiKey, prompt)
      : provider === 'anthropic'
        ? await callClaude(apiKey, prompt)
        : await callOpenAi(apiKey, prompt);
    sendJson(res, 200, { ...parsed, provider: config.label, model: config.model });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
};
