export const ANSWER_PATH = '/api/guides-ai/answer';
export const UPSTREAM_URL = 'https://guidesai.adobe.io/flameback/api/v1/answer';
const MAX_REQUEST = 16 * 1024;
const MAX_RESPONSE = 512 * 1024;
const DEADLINE_MS = 55000;

const json = (status, body, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...extra },
});

async function readLimited(body, max) {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) throw new RangeError('body too large');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

function validRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (Object.keys(body).some((key) => !['question', 'new_conversation', 'conversation_id'].includes(key))) return false;
  if (typeof body.question !== 'string' || !body.question.trim() || body.question.length > 4000) return false;
  const first = body.new_conversation === true && body.conversation_id === undefined;
  const followup = body.new_conversation === undefined && typeof body.conversation_id === 'string'
    && body.conversation_id.trim().length > 0 && body.conversation_id.length <= 256;
  return first || followup;
}

async function answer(request, key, fetchOptions) {
  if (request.method !== 'POST') return json(405, { error: 'method not allowed' }, { allow: 'POST' });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return json(415, { error: 'content-type must be application/json' });
  }
  if (!key) return json(503, { error: 'answer service not configured' });

  let input;
  try {
    input = JSON.parse(await readLimited(request.body, MAX_REQUEST));
  } catch (e) {
    return e instanceof RangeError
      ? json(413, { error: 'request too large' })
      : json(400, { error: 'invalid JSON' });
  }
  if (!validRequest(input)) return json(400, { error: 'invalid answer request' });

  let upstream;
  try {
    upstream = await fetch(UPSTREAM_URL, {
      ...fetchOptions,
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': key },
      body: JSON.stringify(input),
    });
    if (!upstream.ok) {
      if (upstream.status === 429) return json(429, { error: 'answer service rate limit reached' });
      return json(502, { error: 'answer service unavailable' });
    }
    const data = JSON.parse(await readLimited(upstream.body, MAX_RESPONSE));
    if (!data || typeof data.answer !== 'string' || !data.answer.trim()
      || typeof data.conversation_id !== 'string' || !data.conversation_id.trim()
      || (data.final_document_list !== undefined && !Array.isArray(data.final_document_list))) {
      return json(502, { error: 'invalid answer service response' });
    }
    const result = { answer: data.answer, conversation_id: data.conversation_id };
    if (data.final_document_list !== undefined) result.final_document_list = data.final_document_list;
    return json(200, result);
  } catch (e) {
    return json(502, { error: 'answer service unavailable' });
  }
}

export async function handleGuidesAnswer(request, key, fetchOptions, deadline = DEADLINE_MS) {
  let timer;
  try {
    return await Promise.race([
      answer(request, key, fetchOptions),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(json(504, { error: 'answer service timed out' })), deadline);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
