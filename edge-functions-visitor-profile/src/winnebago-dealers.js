export const DEALERS_PATH = '/winnebago/dealers.json';
export const DEALERS_HOST = 'winnebago.xsc.demo.adobe.com';
const SOURCE = 'https://www.winnebago.com/Default.aspx';
const REDIRECT_PATH = '/1b1f22d1-b3c4-48de-a670-9bd90af9d826';
const PREVIEW_ORIGINS = [
  'https://main--winnebago--ynaka-adobe.aem.page',
  'https://main--winnebago--ynaka-adobe.aem.live',
];
const QUERY_KEYS = [
  'q', 'maxDistance', 'Group', 'vehicleType', 'model', 'motorhomesService',
  'towablesService', 'dealersPageSize', 'dealersPageNum',
];
const DEALER_TEXT = [
  'id', 'name', 'address', 'city', 'state', 'zip', 'country', 'phone', 'company',
];
const MAX_BODY = 1024 * 1024;

function text(value, limit, nonempty = false) {
  return typeof value === 'string' && value.length <= limit
    && (!nonempty || value.trim().length > 0) && !/\p{C}/u.test(value);
}

export function dealerQuery(url) {
  const params = url.searchParams;
  const seen = new Set();
  for (const [key] of params) {
    if (!QUERY_KEYS.includes(key) || seen.has(key)) throw new Error('invalid query keys');
    seen.add(key);
  }
  const rawQ = params.get('q') || '';
  const q = rawQ.trim();
  const group = params.get('Group');
  if (/\p{C}/u.test(rawQ) || !text(q, 120, true) || !['81', '106'].includes(group)
    || !['50', '100', '300', '650'].includes(params.get('maxDistance'))) {
    throw new Error('invalid search');
  }
  const vehicle = params.get('vehicleType');
  const model = params.get('model');
  if ((vehicle !== null && !['Motorhomes', 'Towables'].includes(vehicle))
    || (model !== null && (group !== '81' || !/^[A-Z0-9]{3}(?:,[A-Z0-9]{3})?$/.test(model)
      || new Set(model.split(',')).size !== model.split(',').length))) {
    throw new Error('invalid vehicle filter');
  }
  const motorhomes = params.get('motorhomesService');
  const towables = params.get('towablesService');
  if ((motorhomes !== null && (motorhomes !== 'true' || group !== '81' || vehicle !== 'Motorhomes'))
    || (towables !== null && (towables !== 'true' || group !== '81' || vehicle !== 'Towables'))
    || (motorhomes !== null && towables !== null)) {
    throw new Error('invalid service filter');
  }
  const size = params.get('dealersPageSize') ?? '4';
  const page = params.get('dealersPageNum') ?? '1';
  if (!['2', '3', '4'].includes(size) || !/^[1-9][0-9]{0,3}$/.test(page) || Number(page) > 1000) {
    throw new Error('invalid pagination');
  }
  const upstream = new URL(SOURCE);
  upstream.searchParams.set('ID', '6072');
  for (const [key, value] of params) upstream.searchParams.set(key, key === 'q' ? q : value);
  upstream.searchParams.set('dealersPageSize', size);
  upstream.searchParams.set('dealersPageNum', page);
  upstream.searchParams.set('counter', String((Number(page) - 1) * Number(size)));
  return { upstream, size: Number(size) };
}

function coordinate(value, bound) {
  return (typeof value === 'number' || (typeof value === 'string' && /^-?[0-9]+(?:\.[0-9]+)?$/.test(value)))
    && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= bound;
}

function integer(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

export function projectDealers(data, size) {
  if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== 'object') {
    throw new Error('invalid envelope');
  }
  const source = data[0];
  if (!Array.isArray(source.Users) || source.Users.length > size || source.pageSize !== size
    || !text(source.city, 200) || !text(source.state, 100)) throw new Error('invalid page');
  const located = coordinate(source.searchLatitude, 90) && coordinate(source.searchLongitude, 180);
  const invalidLocation = source.searchLatitude === '' && source.searchLongitude === ''
    && source.results === 'ZERO_RESULTS' && source.Users.length === 0;
  if (!located && !invalidLocation) throw new Error('invalid search location');
  if (source.results !== undefined && !['ZERO_RESULTS', 'OK'].includes(source.results)) {
    throw new Error('invalid location status');
  }
  const result = {
    searchLatitude: source.searchLatitude,
    searchLongitude: source.searchLongitude,
    city: source.city,
    state: source.state,
    Users: source.Users.map((dealer) => {
      if (!dealer || typeof dealer !== 'object'
        || !DEALER_TEXT.every((key) => text(dealer[key], 500, ['id', 'name'].includes(key)))
        || !coordinate(dealer.latitude, 90) || !coordinate(dealer.longitude, 180)
        || !integer(dealer.counter, 1000000)) throw new Error('invalid dealer');
      const row = Object.fromEntries(DEALER_TEXT.map((key) => [key, dealer[key]]));
      row.latitude = dealer.latitude;
      row.longitude = dealer.longitude;
      row.counter = dealer.counter;
      for (const key of ['dealerUserID', 'dealerID']) {
        if (dealer[key] !== undefined) {
          if (!text(dealer[key], 100)) throw new Error('invalid dealer identity');
          row[key] = dealer[key];
        }
      }
      return row;
    }),
    pageSize: source.pageSize,
  };
  for (const key of ['totalUsers', 'totalPages']) {
    if (source[key] === undefined && source.Users.length === 0) continue;
    if (!integer(source[key], 1000000)) throw new Error('invalid totals');
    result[key] = source[key];
  }
  if (source.showLoadMore !== undefined) {
    if (typeof source.showLoadMore !== 'boolean') throw new Error('invalid pagination status');
    result.showLoadMore = source.showLoadMore;
  } else if (source.Users.length > 0
    && !(source.totalPages === 1 && source.totalUsers === source.Users.length)) {
    throw new Error('missing pagination status');
  }
  if (source.results !== undefined) result.results = source.results;
  return [result];
}

async function readBounded(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    throw new Error('invalid content type');
  }
  if (!response.body) throw new Error('missing body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let body = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(body + decoder.decode());
      size += chunk.value.byteLength;
      if (size > MAX_BODY) throw new Error('response too large');
      body += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

export async function handleDealers(request, fetchOptions = {}, fetchSource = fetch, deadline = 15000) {
  const url = new URL(request.url);
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'private, no-store',
    'surrogate-control': 'no-store',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
  };
  if (request.headers.get('x-winnebago-dealers-host') === DEALERS_HOST) {
    headers['x-robots-tag'] = 'noindex, nofollow';
  }
  const reply = (status, body, extra = {}) => new Response(
    request.method === 'HEAD' || status === 204 ? null : JSON.stringify(body),
    { status, headers: { ...headers, ...extra } },
  );
  if (url.pathname !== DEALERS_PATH || request.headers.get('x-winnebago-dealers-host') !== DEALERS_HOST) {
    return reply(404, { error: 'Not Found' });
  }
  const origin = request.headers.get('origin');
  if (PREVIEW_ORIGINS.includes(origin)) headers['access-control-allow-origin'] = origin;
  else if (origin !== null && origin !== `https://${DEALERS_HOST}`) {
    return reply(403, { error: 'origin not allowed' });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    return reply(405, { error: 'method not allowed' }, { allow: 'GET, HEAD, OPTIONS' });
  }
  let query;
  try {
    query = dealerQuery(url);
  } catch {
    return reply(400, { error: 'invalid dealer query' });
  }
  if (request.method === 'OPTIONS') {
    if (!PREVIEW_ORIGINS.includes(origin)
      || !['GET', 'HEAD'].includes(request.headers.get('access-control-request-method'))
      || !/^(?:accept)?$/i.test(request.headers.get('access-control-request-headers') || '')) {
      return reply(403, { error: 'preflight not allowed' });
    }
    return reply(204, null, { 'access-control-allow-methods': 'GET, HEAD' });
  }
  let timer;
  try {
    const lookup = async () => {
      const options = { ...fetchOptions, method: 'GET', redirect: 'manual', headers: { accept: 'application/json' } };
      let response = await fetchSource(query.upstream.toString(), options);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location || location.length > 4096) throw new Error('invalid redirect');
        const next = new URL(location, SOURCE);
        if (next.protocol !== 'https:' || next.hostname !== 'www.winnebago.com'
          || next.username || next.password || next.port || next.pathname !== REDIRECT_PATH || next.hash) {
          throw new Error('redirect not allowed');
        }
        if (response.body) await response.body.cancel();
        response = await fetchSource(next.toString(), options);
      }
      if (response.status !== 200) {
        if (response.body) await response.body.cancel();
        return reply(response.status === 429 ? 429 : 502, { error: 'dealer source unavailable' });
      }
      return reply(200, projectDealers(await readBounded(response), query.size));
    };
    return await Promise.race([
      lookup(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(reply(504, { error: 'dealer source timed out' })), deadline);
      }),
    ]);
  } catch {
    console.error('winnebago dealer source response failed');
    return reply(502, { error: 'invalid dealer source response' });
  } finally {
    clearTimeout(timer);
  }
}
