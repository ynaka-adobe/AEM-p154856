/*
 * Pure rules for the /kai/suggestions proxy (no runtime imports, so they are unit-tested).
 *
 * Adobe Guides Knowledge AI suggested questions send no CORS headers, so pages call
 * /kai/suggestions on their own origin and the edge function forwards to the one
 * fixed upstream URL below. Nothing else is reachable through this route.
 */
export const KAI_PATH = '/kai/suggestions';
export const KAI_UPSTREAM = 'https://guidesai.adobe.io/flameback/api/v1/suggested-questions';
export const KAI_CACHE_CONTROL = 'public, max-age=300';
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;
// widget keys are public (they ship in the page); this only rejects junk
const KEY_RE = /^[A-Za-z0-9_-]{8,200}$/;

/**
 * Validates a /kai/suggestions request.
 * @returns {{ok:true,url:string,key:string}|{ok:false,status:number,error:string}}
 */
export function kaiRequest(method, searchParams, apiKey) {
  if (!['GET', 'HEAD'].includes(String(method).toUpperCase())) {
    return { ok: false, status: 405, error: 'method not allowed' };
  }
  const key = (apiKey || '').trim();
  if (!key) return { ok: false, status: 401, error: 'missing x-api-key' };
  if (!KEY_RE.test(key)) return { ok: false, status: 400, error: 'invalid x-api-key' };
  const raw = searchParams.get('limit');
  let limit = DEFAULT_LIMIT;
  if (raw !== null && raw !== '') {
    if (!/^\d+$/.test(raw) || Number(raw) < 1) {
      return { ok: false, status: 400, error: 'limit must be a positive integer' };
    }
    limit = Math.min(Number(raw), MAX_LIMIT);
  }
  return { ok: true, url: `${KAI_UPSTREAM}?limit=${limit}`, key };
}
