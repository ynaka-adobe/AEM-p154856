import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealerQuery, handleDealers, projectDealers } from '../src/winnebago-dealers.js';

const base = 'https://winnebago.xsc.demo.adobe.com/winnebago/dealers.json';
const query = 'q=50436&maxDistance=650&Group=81&dealersPageSize=2';
const marker = { 'x-winnebago-dealers-host': 'winnebago.xsc.demo.adobe.com' };
const dealer = {
  id: '7542', name: 'Example Dealer', address: '946 Example Street', zip: '50436',
  city: 'Forest City', state: 'IA', country: '', company: 'www.example.com',
  phone: '800-555-0100', latitude: '43.254546', longitude: '-93.638604',
  counter: 1, dealerID: '', dealerUserID: '1002092', dealerGoogleReviewsJson: 'omit',
  email: 'omit', enablePaymentGateway: 'omit',
};
const envelope = () => [{
  searchLatitude: '43.2523362', searchLongitude: '-93.642048', city: 'Forest City',
  state: 'IA', Users: [{ ...dealer }], pageSize: 2, totalUsers: 129,
  totalPages: 65, showLoadMore: true, Groups: [{ id: 81 }],
}];
const request = (suffix = query, headers = {}, method = 'GET') => new Request(
  `${base}?${suffix}`, { method, headers: { ...marker, ...headers } },
);
const sourceResponse = (data = envelope()) => new Response(JSON.stringify(data), {
  headers: { 'content-type': 'application/json; charset=utf-8' },
});
const noFetch = () => assert.fail('invalid request must not fetch upstream');
const invoke = (req = request(), source = async () => sourceResponse(), deadline) => handleDealers(
  req, { backend: 'fixed', cacheOverride: 'pass' }, source, deadline,
);

test('indexing protection covers trusted Winnebago dealer responses including errors only', async () => {
  for (const response of [
    await invoke(),
    await invoke(request(query + '&ID=6072'), noFetch),
    await invoke(request(query, {}, 'POST'), noFetch),
    await invoke(request(), async () => new Response(null, { status: 500 })),
  ]) assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  const untrusted = await invoke(new Request(`${base}?${query}`, {
    headers: { 'x-forwarded-host': 'winnebago.xsc.demo.adobe.com' },
  }), noFetch);
  assert.equal(untrusted.headers.get('x-robots-tag'), null);
});

test('strict query, fixed source ID, normalized search and derived pagination', () => {
  const { upstream, size } = dealerQuery(new URL(`${base}?q=%2050436%20&maxDistance=650&Group=81&dealersPageSize=2&dealersPageNum=2`));
  assert.equal(size, 2);
  assert.equal(upstream.origin, 'https://www.winnebago.com');
  assert.equal(upstream.pathname, '/Default.aspx');
  assert.equal(upstream.searchParams.get('ID'), '6072');
  assert.equal(upstream.searchParams.get('q'), '50436');
  assert.equal(upstream.searchParams.get('counter'), '2');
  const defaults = dealerQuery(new URL(`${base}?q=City&maxDistance=50&Group=106`)).upstream;
  assert.equal(defaults.searchParams.get('dealersPageSize'), '4');
  assert.equal(defaults.searchParams.get('dealersPageNum'), '1');
  assert.equal(defaults.searchParams.get('rental'), null);
});

test('reject unknown, duplicate, control, overlong, source overrides and illegal filter combinations', async () => {
  const bad = [
    `${query}&q=other`, `${query}&ID=6072`, `${query}&counter=0`,
    `${query}&groupId=81`, `${query}&lat=43`, `${query}&long=-93`,
    `${query}&service=true`, `${query}&Service=true`, `${query}&rental=true`,
    `${query}&f=1`, `${query}&target=https://evil.example`,
    'q=&maxDistance=650&Group=81', 'q=%0A50436&maxDistance=650&Group=81',
    `q=${'x'.repeat(121)}&maxDistance=650&Group=81`,
    'q=50436&maxDistance=1&Group=81', 'q=50436&maxDistance=650&Group=116',
    `${query}&model=10l`, `${query}&model=10LL`, `${query}&model=`,
    `${query}&model=105,105`, `${query}&model=105,705,303`, `${query}&model=105,70a`,
    'q=50436&maxDistance=650&Group=106&model=10L',
    `${query}&vehicleType=ClassA`, `${query}&motorhomesService=true`,
    `${query}&vehicleType=Towables&motorhomesService=true`,
    `${query}&vehicleType=Motorhomes&motorhomesService=false`,
    `${query}&vehicleType=Motorhomes&motorhomesService=true&towablesService=true`,
    'q=50436&maxDistance=650&Group=106&vehicleType=Motorhomes&motorhomesService=true',
    'q=50436&maxDistance=650&Group=81&dealersPageSize=5',
    `${query}&dealersPageNum=0`, `${query}&dealersPageNum=01`,
    `${query}&dealersPageNum=1001`, `${query}&dealersPageNum=2.5`,
  ];
  for (const value of bad) {
    const response = await invoke(request(value), noFetch);
    assert.equal(response.status, 400, value);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  for (const filter of [
    '&model=10L', '&model=105%2C705', '&model=303,803', '&vehicleType=Motorhomes&motorhomesService=true',
    '&vehicleType=Towables&towablesService=true',
  ]) assert.equal((await invoke(request(query + filter))).status, 200);
  const pair = dealerQuery(new URL(`${base}?${query}&model=105%2C705`)).upstream;
  assert.equal(pair.searchParams.get('model'), '105,705');
  assert.match(pair.search, /model=105%2C705/);
});

test('read-only transport discards all browser headers and follows one exact source redirect', async () => {
  const calls = [];
  const response = await invoke(request(query, {
    cookie: 'visitor=secret', authorization: 'Bearer browser', origin: 'https://main--winnebago--ynaka-adobe.aem.page',
    referer: 'https://example.com/', 'x-forwarded-host': 'evil.example',
  }), async (url, options) => {
    calls.push([url, options]);
    assert.deepEqual(options, {
      backend: 'fixed', cacheOverride: 'pass', method: 'GET', redirect: 'manual',
      headers: { accept: 'application/json' },
    });
    return calls.length === 1 ? new Response(null, {
      status: 302,
      headers: { location: '/1b1f22d1-b3c4-48de-a670-9bd90af9d826?lat=43&long=-93&f=1' },
    }) : sourceResponse();
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], 'https://www.winnebago.com/1b1f22d1-b3c4-48de-a670-9bd90af9d826?lat=43&long=-93&f=1');
  const projected = await response.json();
  assert.equal(projected[0].totalUsers, 129);
  assert.equal(projected[0].Users[0].dealerUserID, '1002092');
  for (const key of ['email', 'dealerGoogleReviewsJson', 'enablePaymentGateway']) {
    assert.equal(projected[0].Users[0][key], undefined);
  }
  assert.equal(projected[0].Groups, undefined);
});

test('foreign, userinfo, port, wrong path, oversized and repeated redirects fail explicitly', async () => {
  for (const location of [
    'https://evil.example/1b1f22d1-b3c4-48de-a670-9bd90af9d826',
    'http://www.winnebago.com/1b1f22d1-b3c4-48de-a670-9bd90af9d826',
    'https://user@www.winnebago.com/1b1f22d1-b3c4-48de-a670-9bd90af9d826',
    'https://www.winnebago.com:8443/1b1f22d1-b3c4-48de-a670-9bd90af9d826',
    '/Default.aspx?ID=other', '/1b1f22d1-b3c4-48de-a670-9bd90af9d826#fragment',
    `/${'a'.repeat(4096)}`,
  ]) {
    let calls = 0;
    const response = await invoke(request(), async () => {
      calls += 1;
      return new Response(null, { status: 302, headers: { location } });
    });
    assert.equal(response.status, 502, location);
    assert.equal(calls, 1);
  }
  let calls = 0;
  const response = await invoke(request(), async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: '/1b1f22d1-b3c4-48de-a670-9bd90af9d826' } });
  });
  assert.equal(response.status, 502);
  assert.equal(calls, 2);
});

test('invalid ZIP is distinct from a valid empty geographic search', async () => {
  const empty = { ...envelope()[0], Users: [] };
  delete empty.totalUsers;
  delete empty.totalPages;
  delete empty.showLoadMore;
  const valid = await invoke(request(), async () => sourceResponse([empty]));
  assert.equal(valid.status, 200);
  assert.equal((await valid.json())[0].searchLatitude, '43.2523362');
  const invalid = await invoke(request(), async () => sourceResponse([{
    ...empty, searchLatitude: '', searchLongitude: '', city: '', state: '', results: 'ZERO_RESULTS',
  }]));
  assert.equal(invalid.status, 200);
  assert.equal((await invalid.json())[0].results, 'ZERO_RESULTS');
});

test('a complete single-page result may omit showLoadMore without losing dealers or totals', async () => {
  const partial = { ...envelope()[0], pageSize: 3, totalUsers: 1, totalPages: 1 };
  delete partial.showLoadMore;
  const response = await invoke(
    request('q=50436&maxDistance=300&Group=81&dealersPageSize=3&dealersPageNum=1&model=10L'),
    async () => sourceResponse([partial]),
  );
  assert.equal(response.status, 200);
  const projected = (await response.json())[0];
  assert.equal(projected.Users[0].id, dealer.id);
  assert.equal(projected.totalUsers, 1);
  assert.equal(projected.totalPages, 1);
  assert.equal(Object.hasOwn(projected, 'showLoadMore'), false);
  for (const incomplete of [
    { ...partial, totalUsers: 2 },
    { ...partial, totalPages: 2 },
  ]) {
    assert.equal((await invoke(request(query.replace('dealersPageSize=2', 'dealersPageSize=3')),
      async () => sourceResponse([incomplete]))).status, 502);
  }
});

test('malformed envelopes, totals, coordinates, content and oversized responses are not empty successes', async () => {
  const invalid = [
    {}, [], [envelope()[0], envelope()[0]],
    [{ ...envelope()[0], totalUsers: undefined }],
    [{ ...envelope()[0], showLoadMore: 'true' }],
    [{ ...envelope()[0], searchLatitude: 'NaN' }],
    [{ ...envelope()[0], Users: [{ ...dealer, latitude: '91' }] }],
    [{ ...envelope()[0], Users: [{ ...dealer, counter: -1 }] }],
  ];
  for (const data of invalid) assert.equal((await invoke(request(), async () => sourceResponse(data))).status, 502);
  for (const upstream of [
    new Response('<html>error</html>', { headers: { 'content-type': 'text/html' } }),
    new Response('{', { headers: { 'content-type': 'application/json' } }),
    new Response('x'.repeat(1024 * 1024 + 1), { headers: { 'content-type': 'application/json' } }),
    new Response(null, { status: 500 }),
  ]) assert.equal((await invoke(request(), async () => upstream)).status, 502);
  assert.equal((await invoke(request(), async () => new Response(null, { status: 429 }))).status, 429);
  const timedOut = await invoke(request(), () => new Promise(() => {}), 5);
  assert.equal(timedOut.status, 504);
});

test('trusted marker, exact preview CORS and restricted preflight; HEAD omits body', async () => {
  assert.equal((await invoke(new Request(`${base}?${query}`), noFetch)).status, 404);
  for (const origin of [
    'https://main--winnebago--ynaka-adobe.aem.page',
    'https://main--winnebago--ynaka-adobe.aem.live',
  ]) {
    const response = await invoke(request(query, { origin }));
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    assert.equal(response.headers.get('vary'), 'Origin');
    const preflight = await invoke(request(query, {
      origin, 'access-control-request-method': 'GET',
    }, 'OPTIONS'), noFetch);
    assert.equal(preflight.status, 204);
    const disallowed = await invoke(request(query, {
      origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization',
    }, 'OPTIONS'), noFetch);
    assert.equal(disallowed.status, 403);
  }
  for (const origin of ['https://evil.example', 'null', 'https://branch--winnebago--ynaka-adobe.aem.page']) {
    const response = await invoke(request(query, { origin }), noFetch);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  assert.equal((await invoke(request(query, {}, 'POST'), noFetch)).status, 405);
  const head = await invoke(request(query, {}, 'HEAD'));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('projection preserves order, total counts and source coordinates without recalculating radius', () => {
  const data = envelope();
  data[0].Users.push({ ...dealer, id: '0090', name: 'Second Dealer', counter: 2 });
  const projected = projectDealers(data, 2)[0];
  assert.deepEqual(projected.Users.map((row) => row.id), ['7542', '0090']);
  assert.equal(projected.totalUsers, 129);
  assert.equal(projected.totalPages, 65);
  assert.equal(projected.Users[0].latitude, dealer.latitude);
  assert.equal(projected.Users[0].distance, undefined);
});
