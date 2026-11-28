import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KAI_UPSTREAM, kaiRequest } from '../src/kai-rules.js';

const q = (s) => new URLSearchParams(s);
const KEY = 'fb_sk_test-key_123';

test('forwards only to the fixed upstream with the limit', () => {
  assert.deepEqual(kaiRequest('GET', q('limit=5'), KEY), { ok: true, url: `${KAI_UPSTREAM}?limit=5`, key: KEY });
  assert.equal(kaiRequest('GET', q('limit=50&url=https://evil.example'), KEY).url, `${KAI_UPSTREAM}?limit=10`);
  assert.equal(kaiRequest('GET', q(''), KEY).url, `${KAI_UPSTREAM}?limit=5`);
});

test('rejects bad requests', () => {
  assert.equal(kaiRequest('POST', q(''), KEY).status, 405);
  assert.equal(kaiRequest('GET', q(''), '').status, 401);
  assert.equal(kaiRequest('GET', q(''), 'bad key!').status, 400);
  assert.equal(kaiRequest('GET', q('limit=0'), KEY).status, 400);
  assert.equal(kaiRequest('GET', q('limit=abc'), KEY).status, 400);
});
