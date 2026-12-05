/// <reference types="@fastly/js-compute" />
import { getGeolocationForIpAddress } from 'fastly:geolocation';
import { Backend } from 'fastly:backend';
import { CacheOverride } from 'fastly:cache-override';
import { handleVisitorProfile } from './visitor-profile.js';
import { DEALERS_PATH, handleDealers } from './winnebago-dealers.js';

export function handleRequest(request) {
  if (new URL(request.url).pathname === DEALERS_PATH) {
    const backend = new Backend({
      name: 'winnebago-dealers',
      target: 'www.winnebago.com',
      hostOverride: 'www.winnebago.com',
      useSSL: true,
      sniHostname: 'www.winnebago.com',
      certificateHostname: 'www.winnebago.com',
      connectTimeout: 3000,
      firstByteTimeout: 10000,
      betweenBytesTimeout: 3000,
    });
    return handleDealers(request, { backend, cacheOverride: new CacheOverride('pass') });
  }
  return handleVisitorProfile(request, getGeolocationForIpAddress)
    || new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store',
        'surrogate-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
}

addEventListener('fetch', (event) => event.respondWith(handleRequest(event.request)));
