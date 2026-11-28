import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleGuidesAnswer, UPSTREAM_URL } from '../src/guides-answer.js';

const request = (body, options = {}) => new Request('https://xsc-demo.ynaka-adobe.com/api/guides-ai/answer', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
  ...options,
});
const first = { question: 'How does reuse work?', new_conversation: true };

test('forwards only the approved request and preserves answer, conversation and references', async (t) => {
  const docs = [{ title: 'Reuse', guid: 'abc', published_url: 'https://example.com/reuse' }];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => {
    calls.push(args);
    return Response.json({ answer: 'Actual answer', conversation_id: 'conv-1', final_document_list: docs });
  });
  for (const body of [first, { question: 'Tell me more', conversation_id: 'conv-1' }]) {
    const response = await handleGuidesAnswer(request(body), 'server-key', { backend: 'fixed' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { answer: 'Actual answer', conversation_id: 'conv-1', final_document_list: docs });
    const [url, options] = calls.at(-1);
    assert.equal(url, UPSTREAM_URL);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers['x-api-key'], 'server-key');
    assert.deepEqual(JSON.parse(options.body), body);
  }
});

test('rejects invalid input and methods without contacting upstream', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('must not fetch'); });
  const cases = [
    [request(first, { method: 'GET', body: undefined }), 405],
    [request(first, { headers: { 'content-type': 'text/plain' } }), 415],
    [request({ question: ' ', new_conversation: true }), 400],
    [request({ question: 'q', new_conversation: true, conversation_id: 'x' }), 400],
    [request({ question: 'q', conversation_id: '' }), 400],
    [request({ ...first, url: 'https://attacker.example' }), 400],
    [request({ ...first, question: 'x'.repeat(17000) }), 413],
    [request(first, { body: '{' }), 400],
  ];
  for (const [req, status] of cases) assert.equal((await handleGuidesAnswer(req, 'key', {})).status, status);
  assert.equal((await handleGuidesAnswer(request(first), '', {})).status, 503);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('upstream failures and malformed or oversized responses are safe errors', async (t) => {
  let upstream;
  t.mock.method(globalThis, 'fetch', async () => upstream);
  for (const [response, status] of [
    [new Response('key or private detail', { status: 401 }), 502],
    [new Response('', { status: 429 }), 429],
    [Response.json({ answer: 'answer' }), 502],
    [Response.json({ answer: 'answer', conversation_id: 'id', final_document_list: {} }), 502],
    [new Response('x'.repeat(512 * 1024 + 1)), 502],
  ]) {
    upstream = response;
    const result = await handleGuidesAnswer(request(first), 'server-key', {});
    assert.equal(result.status, status);
    const text = await result.text();
    assert.ok(!text.includes('server-key'));
    assert.ok(!text.includes('private detail'));
  }
});

test('times out a stalled upstream without disclosing details', async (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const response = await handleGuidesAnswer(request(first), 'server-key', {}, 10);
  assert.equal(response.status, 504);
  assert.deepEqual(await response.json(), { error: 'answer service timed out' });
});
