/**
 * WorldCraft Next — Zero-dependency Node HTTP proxy for OpenAI-compatible LLM APIs.
 *
 * Keeps OPENAI_API_KEY strictly server-side, supports multi-turn conversational city editing
 * (up to 40 messages, 512 KB body), and whitelists only WorldCraft structured city tools:
 *   - generate_world_spec
 *   - patch_world_spec
 *
 * Usage:
 *   OPENAI_API_KEY=sk-... npm run proxy
 *   npm run dev   # Vite proxies /api -> http://127.0.0.1:5191
 */
import http from 'node:http';

const PORT = Number(process.env.PORT ?? 5191);
const HOST = process.env.HOST ?? '127.0.0.1';
const UPSTREAM = (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
const API_KEY = process.env.OPENAI_API_KEY ?? '';
const MAX_BODY = 512 * 1024;
const MAX_MESSAGES = 40;
const ALLOWED_TOOLS = new Set(['generate_world_spec', 'patch_world_spec']);
const ALLOWED_MODELS_RAW = process.env.ALLOWED_MODELS ?? 'gpt-4o-mini,gpt-4o,deepseek-chat,qwen-plus,gemini-2.5-flash';
const ALLOW_ANY_MODEL = ALLOWED_MODELS_RAW.trim() === '*';
const ALLOWED_MODELS = ALLOW_ANY_MODEL
  ? []
  : ALLOWED_MODELS_RAW.split(',').map((s) => s.trim()).filter(Boolean);

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error(`Request body exceeds ${MAX_BODY} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeMessage(m) {
  if (!m || typeof m !== 'object') return null;
  const role = String(m.role ?? '');
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out = { role, content: typeof m.content === 'string' ? m.content : '' };
  if (role === 'tool' && typeof m.tool_call_id === 'string') {
    out.tool_call_id = m.tool_call_id;
  }
  if (role === 'assistant' && Array.isArray(m.tool_calls)) {
    out.tool_calls = m.tool_calls;
  }
  return out;
}

function sanitize(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Request body must be a JSON object' };
  const model = typeof raw.model === 'string' && raw.model.trim()
    ? raw.model.trim()
    : (ALLOWED_MODELS[0] ?? 'gpt-4o-mini');

  if (!ALLOW_ANY_MODEL && !ALLOWED_MODELS.includes(model)) {
    return { error: `Model not in allowlist: ${model}` };
  }

  if (!Array.isArray(raw.messages) || raw.messages.length === 0 || raw.messages.length > MAX_MESSAGES) {
    return { error: `messages must be an array of 1..${MAX_MESSAGES} entries` };
  }

  const messages = [];
  for (const m of raw.messages) {
    const clean = sanitizeMessage(m);
    if (!clean) return { error: 'Invalid message role/shape in messages array' };
    messages.push(clean);
  }

  const tools = Array.isArray(raw.tools) ? raw.tools : [];
  if (tools.length > ALLOWED_TOOLS.size) {
    return { error: `At most ${ALLOWED_TOOLS.size} tools allowed` };
  }
  for (const t of tools) {
    const name = t?.function?.name;
    if (typeof name !== 'string' || !ALLOWED_TOOLS.has(name)) {
      return { error: `Tool not in allowlist: ${String(name)}` };
    }
  }

  let toolChoice;
  if (tools.length > 0 && raw.tool_choice) {
    if (raw.tool_choice === 'auto' || raw.tool_choice === 'required') {
      toolChoice = raw.tool_choice;
    } else if (
      typeof raw.tool_choice === 'object' &&
      raw.tool_choice?.type === 'function' &&
      ALLOWED_TOOLS.has(raw.tool_choice?.function?.name)
    ) {
      toolChoice = raw.tool_choice;
    } else {
      return { error: 'Invalid or disallowed tool_choice' };
    }
  }

  const body = {
    model,
    temperature: typeof raw.temperature === 'number' ? Math.max(0, Math.min(1, raw.temperature)) : 0.1,
    messages,
  };
  if (tools.length > 0) {
    body.tools = tools;
    if (toolChoice) body.tool_choice = toolChoice;
  } else if (raw.response_format && typeof raw.response_format === 'object') {
    body.response_format = raw.response_format;
  }

  return { body };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && (req.url === '/health' || req.url === '/api/health')) {
    json(res, 200, {
      ok: true,
      keyConfigured: Boolean(API_KEY),
      upstream: UPSTREAM,
      maxBodyBytes: MAX_BODY,
      maxMessages: MAX_MESSAGES,
      allowedTools: Array.from(ALLOWED_TOOLS),
      allowedModels: ALLOW_ANY_MODEL ? '*' : ALLOWED_MODELS,
    });
    return;
  }

  if (req.method !== 'POST' || req.url !== '/api/llm') {
    json(res, 404, { error: 'not found' });
    return;
  }

  if (!API_KEY) {
    json(res, 503, { error: 'Server missing OPENAI_API_KEY environment variable' });
    return;
  }

  let raw;
  try {
    raw = await readBody(req);
  } catch (err) {
    json(res, 400, { error: err instanceof Error ? err.message : 'Invalid request body' });
    return;
  }

  const checked = sanitize(raw);
  if (checked.error) {
    json(res, 400, { error: checked.error });
    return;
  }

  try {
    const upstream = await fetch(`${UPSTREAM}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(checked.body),
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(text);
  } catch (err) {
    json(res, 502, {
      error: `Upstream LLM request failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[worldcraft-next] LLM proxy listening on http://${HOST}:${PORT}`);
  console.log(
    `[worldcraft-next] upstream=${UPSTREAM} keyConfigured=${Boolean(API_KEY)} tools=${Array.from(ALLOWED_TOOLS).join(',')}`,
  );
  if (!API_KEY) {
    console.warn('[worldcraft-next] WARNING: OPENAI_API_KEY is not set; POST /api/llm will return 503');
  }
});
