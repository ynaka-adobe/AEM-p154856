# Edge Delivery CDN configuration

Deploy this directory with the existing Cloud Manager **Edge Delivery
configuration pipeline**, automatically triggered by commits to `main` in
this program. `/config` is for the separate AEM environment
configuration pipeline; it is not the EDS configuration source.

## Winnebago indexing protection

All CDN responses for the exact host `winnebago.xsc.demo.adobe.com` carry
`X-Robots-Tag: noindex, nofollow`, including content, assets, data, redirects
and errors. This response-header rule does not apply to other tenants or
change routing, authentication, Forms, or bot access. Deploy it through the
existing Edge Delivery configuration pipeline. Edge-function responses bypass
the CDN response transformation, so the shared `visitor-profile` runtime also
sets this header for its profile and dealer responses using the exact
CDN-overwritten Winnebago host markers. That runtime update must be uploaded
to cover those endpoints; other tenants' runtime headers remain unchanged.
Search engines must recrawl existing indexed URLs to observe the directive.

## Winnebago dealer-read proxy

`https://winnebago.xsc.demo.adobe.com/winnebago/dealers.json` is an anonymous,
read-only dealer/service/rental search. Only that exact hostname and path
select the existing secret-free `visitor-profile` runtime. A CDN-overwritten
host marker prevents cross-site dispatch; browser-supplied copies are stripped
globally. The existing visitor-profile handler, inventory routes, Parker
catalog, CUG runtime and shared configuration/secrets are unchanged.

The handler makes a server-side GET to the fixed public source
`https://www.winnebago.com/Default.aspx?ID=6072`, with no browser Cookie,
Authorization, Origin or Referer. It manually follows at most one source
redirect, only to HTTPS `www.winnebago.com` and the observed exact path
`/1b1f22d1-b3c4-48de-a670-9bd90af9d826`, with no userinfo, custom port or
fragment. Source-generated redirect queries are preserved. There is no
generic proxy destination, write API or API key.

### Dealer request contract

Unknown or repeated query keys are 400. The supported parameters are:

| Key | Allowed values |
| --- | --- |
| `q` | Required trimmed nonempty printable search, at most 120 characters; no control/format characters |
| `maxDistance` | Required `50`, `100`, `300` or `650` |
| `Group` | Required `81` for dealers/service, or `106` for rentals |
| `vehicleType` | Optional `Motorhomes` or `Towables` |
| `model` | Optional one or two comma-separated three-character uppercase alphanumeric codes, no duplicates, only Group 81; verified examples `10L`, `105,705` |
| `motorhomesService` | Optional literal `true`, only Group 81 plus Motorhomes |
| `towablesService` | Optional literal `true`, only Group 81 plus Towables; exclusive with motorhomesService |
| `dealersPageSize` | `2`, `3` or `4`; defaults to 4 |
| `dealersPageNum` | Canonical integer 1 through 1000; defaults to 1 |

The handler fixes `ID=6072` and derives `counter=(page-1)*size`. Callers
cannot supply ID, counter, groupId, lat/long, `f`, rental, generic service,
`Service=true`, or an arbitrary target. Group 106 alone selects rental
membership; never add `rental=true`. Service searches must select Motorhomes
or Towables and the matching service flag; no ambiguous combined service mode.

GET and HEAD are supported. HEAD validates and reads the same source but has
no response body. OPTIONS permits only GET/HEAD preflight from the two exact
preview origins, with no custom request headers other than Accept. Other
methods return 405 without upstream traffic.

### Dealer response and browser contract

The response preserves the original single-element array envelope:
`[{ Users, searchLatitude, searchLongitude, city, state, pageSize, totalUsers,
totalPages, showLoadMore, results }]`. `Users` retain id, name, address, city,
state, zip, country, phone, company, latitude, longitude, counter, and optional
dealerUserID/dealerID. No reviews, Google profile, email, lead or payment fields
are projected. Membership, row order, coordinate types and totals are preserved.
The source may omit `showLoadMore` on a complete single-page result, including
a partial page. The proxy preserves that omission only when `totalPages` is 1
and `totalUsers` equals the returned dealer count; it does not invent a flag.
The source does not supply distance; any frontend Haversine distance is an
**approximate straight-line** label and must not re-filter the source radius.

An invalid ZIP such as `00000` produces empty search coordinates, Users=[],
and `results: ZERO_RESULTS`. A valid search with no matching dealers such as
`96825` at distance 50 has valid coordinates and Users=[]; totals can be absent
on empty pages. Do not turn malformed data, source failures or network errors
into empty-success responses. The proxy validates the JSON/page/coordinate
envelope, limits the source body to 1 MiB and the lookup to 15 seconds. Errors
are non-2xx JSON: invalid query 400, forbidden origin/preflight 403, method 405,
source throttling 429, source transport/schema/redirect failure 502, timeout
504. Logs contain only a fixed failure label, never query or dealer data.

Successes and errors are private/no-store at runtime and CDN. CORS allows
only `https://main--winnebago--ynaka-adobe.aem.page` and
`https://main--winnebago--ynaka-adobe.aem.live`, with `Vary: Origin`, no
credentials and no wildcard. Those preview frontends use the fixed CDN URL;
the CDN frontend uses `/winnebago/dealers.json` with `credentials: 'omit'`.
Other origins are rejected. Browser CORS is not authentication.

### Dealer deployment

1. Use the approved isolated acsmarketing CLI context for program 154856's
   existing `visitor-profile` registration. Build/package from
   `edge-functions-visitor-profile`, run its tests and upload that package
   **before** publishing the new CDN route. No secret or `.env` is needed.
   Do not rebuild `xsc-demo-cug`, copy its sandbox credentials, change global
   Adobe/GitHub contexts or add a function registration.
2. With push/deployment approval, make the scoped commit available on main
   in `ynaka-adobe/AEM-p154856`. Use the existing **Edge Delivery** pipeline
   **60291285**, program **154856**, source `/config-eds`. It is not the
   unrelated **AEM Config 60805725** pipeline. Observe automatic Git-change
   execution before considering a manual run; never trigger a duplicate.
3. Confirm pipeline completion, then test live read/search errors and both
   preview CORS origins. Verify the inventory index still has 66 scoped RVs,
   Parker still has 16 products, and shared profile HEAD still returns its
   existing 405/private-no-store without collecting visitor data.

```sh
node --test edge-functions-visitor-profile/test/*.test.mjs
ruby test/cdn/winnebago-dealers.test.rb
curl --fail-with-body -sS \
  'https://winnebago.xsc.demo.adobe.com/winnebago/dealers.json?q=50436&maxDistance=650&Group=81&dealersPageSize=2'
```

During local implementation, public source reads through this exact handler
returned 129 dealers, page two Holiday RV/McKee RV, 56 Motorhomes service
locations, 72 Towables service locations, 5 rental dealers and 9 model-10L
dealers. These are source snapshots, not hard-coded frontend counts or live
CDN activation evidence. Runtime upload and CDN deployment must both complete.

## Winnebago inventory data proxy

Only `GET` or `HEAD` on `winnebago.xsc.demo.adobe.com` for these data paths
selects the public catalog:

| Path | Response |
| --- | --- |
| `/winnebago/inventory/index.json` | Paginated inventory sheet |
| `/winnebago/inventory/{Rollick_ID}.json` | Vehicle catalog object; ID must be a lowercase UUID |
| `/winnebago/inventory/media_{hash}.{ext}` | Catalog image; hash is 40 lowercase hex digits; ext is jpg, jpeg, png or webp |

The rule selects `main--parker--ynaka-adobe.aem.network` over HTTPS with the
same path and query string. The dedicated origin uses that backend domain
for Host, TLS SNI and certificate validation, explicitly strips browser
Cookie and Authorization, and fixes `X-Forwarded-Host` to
`winnebago.xsc.demo.adobe.com` rather than accepting a caller-supplied value.
No browser catalog token, write API, edge function, new variable or secret
is involved. The existing Parker origin and its forwarding settings are
unchanged.

Winnebago HTML, CSS, JS and authored content retain the existing Cloud Manager
domain mapping to `main--winnebago--ynaka-adobe.aem.page`. In particular,
`/inventory`, `/inventory/{id}`, and extensionless
`/winnebago/inventory/{id}` are not selected by this rule. Other domains,
methods, catalog paths and assets retain their existing routing. Unmatched
methods fall through; this rule does not itself generate a 405.

### Public data contract

The index is a sheet object with `:type`, `total`, `offset`, `limit`,
`columns`, and `data`. Pagination uses `?offset=1&limit=1`, not a page number.
The response `limit` is the returned row count: at `offset=66&limit=1`,
the observed response was 200 with `offset: 66`, `limit: 0`, and `data: []`.
Rows expose `sku`, `path`, `title`, `brand`, `image`, `price`,
`currency`, `condition`, `catalog`, `model`, `floorplan`, `year`, `dealer`,
and `lastModified`; `image` and `description` can be absent. Descriptions
can contain untrusted HTML.
Prices are strings and currencies can differ (USD and CAD were observed).
Do not inject descriptions into HTML without sanitization or combine
prices across currencies.

On December 4, 2026 UTC, the public origin returned 66 Winnebago rows and
correct offset/limit pages without authentication, also with the fixed
forwarded host. The last row was available at `?offset=65&limit=1`.
Treat these counts as a verification snapshot, not a hard-coded UI limit.
Frontend consumers should check the HTTP status and JSON content type,
validate the sheet, and surface errors instead of showing an empty inventory.
Vehicle data is available at `row.path + '.json'`, for example
`/winnebago/inventory/003ba944-9c5e-4958-91b3-2a7f134d25b8.json`.
This is the actual catalog object, not rendered page JSON: it contains `sku`,
`path`, `name` (not the index's `title`), `brand`, `itemCondition`,
`price: { final, currency }`, `images: [{ url }]`, and `custom` inventory,
source and dealer-inquiry metadata. Use its catalog `images` for product
media rather than the original external feed image links in source metadata.
Resolve relative images against the product JSON or index URL, never the
frontend page URL. An example verified image path is
`/winnebago/inventory/media_dc0c2b4d82d5379f3860089a7b1f4e85eb2b58c4.jpg`.
There is no rewrite from frontend HTML `/inventory/{id}` to a catalog object;
frontend integration is separate work.

The importer repaired the upstream mapping for JSON/media during this
investigation; they initially returned 404 despite existing public catalog
records. The repaired `aem.network` vehicle URL was independently verified
as 200 `application/json`, and jpg/jpeg/png/webp media as 200 images, with no
Authorization and the intended fixed forwarded host. Extensionless vehicle
HTML remains upstream 404 by design. This CDN configuration does not modify
that upstream mapping or enable catalog writes.

The proxy skips managed CDN caching. Response transformations set
`Cache-Control`, `Surrogate-Control`, and `CDN-Cache-Control` to `no-store`
for all selected GET/HEAD data and image requests, including errors.
Origin statuses and bodies remain unchanged. This overrides origin browser
TTLs (observed: 7200 seconds for JSON, 30 days for content-hashed images)
at the proxy, but does **not** invalidate upstream catalog caches (observed
JSON CDN TTL: 300 seconds), trigger imports, or guarantee live dealer stock,
current prices or availability.

### Deployment and verification

1. Obtain the specific merge/deployment decision before making the change
   available on `main`: the existing Edge Delivery configuration pipeline
   automatically runs for main commits. In Cloud Manager program `154856`,
   confirm the existing pipeline still tracks `ynaka-adobe/AEM-p154856`,
   branch `main`, source directory `/config-eds`, and covers the
   `winnebago.xsc.demo.adobe.com` domain mapping. The pipeline ID/name and
   live mapping were not inspected by this local change; do not guess them,
   repoint the shared pipeline, or use the full-stack `/config` pipeline.
2. No new Cloud Manager variables or secrets are needed. Preserve the existing
   `edgeFunctions.yaml` declarations and its pipeline secret references:
   `XSC_OKTA_CLIENT_SECRET`, `XSC_SESSION_SECRET`, and
   `XSC_GUIDES_ANSWER_API_KEY`. Their values are unrelated to this public
   proxy and must not be copied into CDN headers or the frontend.
3. After the approved source update, observe the existing configuration
   pipeline (or run that same pipeline manually if required) and require a
   successful validation/deployment. A local test, edge-function upload or
   working upstream URL does not activate CDN configuration.
4. Compare the public CDN and origin below for 200, `application/json`, equal
   row SKUs and pagination. Repeat with `offset=0`, `offset=65`, HEAD,
   and an out-of-range offset. Also check the example vehicle JSON for its
   matching SKU and `custom.catalog === 'winnebago'`, resolve an image and
   require its image content type, and verify a nonexistent UUID returns
   the upstream 404 rather than a 200 fallback. Check CDN GET/HEAD responses
   for `no-store`;
   surrogate headers may be consumed by intermediate caches. A 404 HTML
   response is not a successful data proxy. Verify `/`, `/inventory`,
   an existing authored page, CSS/JS and the existing Parker products,
   Chevron products and SureSmile API still have their prior behavior.

```sh
ruby test/cdn/winnebago-proxy.test.rb
curl --fail-with-body -sS -D - \
  'https://winnebago.xsc.demo.adobe.com/winnebago/inventory/index.json?offset=1&limit=1'
curl --fail-with-body -sS -D - \
  -H 'X-Forwarded-Host: winnebago.xsc.demo.adobe.com' \
  'https://main--parker--ynaka-adobe.aem.network/winnebago/inventory/index.json?offset=1&limit=1'
```

**Local versus live:** before deployment, the Winnebago CDN homepage returned
200 HTML and scripts/styles returned 200, but `/inventory` returned 404 HTML
and its data URL returned 404 text/plain while the upstream index returned
200 JSON. This branch prepares the rule only; no merge, Cloud Manager
deployment, domain mapping change or live proxy activation was performed
by this change.

## SureSmile doctor API proxy

`cdn.yaml` routes only `GET /api/location/doctors` on
`suresmile.ynaka-adobe.com` to `https://www.suresmile.com` over HTTPS.
The path and complete query string are unchanged, including `lat`, `lng`,
`radius`, `page`, `per_page`, `unit`, and any other upstream-supported search
parameters. There is no client-controlled origin or destination path.
Other hosts, paths, and methods retain their existing routing.

The origin sends `Host: www.suresmile.com` and explicitly disables forwarding
visitor `Cookie` and `Authorization` headers. No upstream cookies, copied
browser headers, API keys, or new secrets are required. CDN caching is bypassed
so searches and pagination reach upstream. Upstream statuses and JSON responses
are passed through rather than replaced with sample results.

This uses the CDN's supported
[origin selectors](https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/implementing/content-delivery/cdn-configuring-traffic#origin-selectors);
no edge function or change to `edgeFunctions.yaml` is needed.

### Frontend

In the separate `ynaka-adobe/suresmile` frontend, use a root-relative URL on
the custom domain, not the upstream URL or a locale-relative `api/...` path:

```js
const params = new URLSearchParams({
  lat: '37.7813454',
  lng: '-122.497668',
  radius: '10',
  page: '1',
  per_page: '20',
  unit: 'mi',
});
const response = await fetch(`/api/location/doctors?${params}`, {
  credentials: 'omit',
});
if (!response.ok) throw new Error(`Doctor search failed: ${response.status}`);
const doctors = await response.json();
```

Keep the frontend's existing search parameters and response handling; the
example illustrates the URL change, not a new locator implementation.
Same-origin requests do not need CORS response headers. This route is not
installed on `*.aem.page` or `*.aem.live` preview hosts; use the custom domain
to demonstrate the integration.

### Deploy and verify

1. Make this commit available on the branch tracked by the existing Cloud
   Manager Edge Delivery configuration pipeline for this CDN, with source
   directory `/config-eds`. Run that pipeline in the intended environment.
   A local edit or deploying an edge function alone does not activate a
   CDN rule; the main-triggered config pipeline must succeed.
   Do not repoint the shared pipeline or change
   unrelated domains to deploy this demo.
2. Keep the existing function declarations and required Cloud Manager
   variables intact. `edgeFunctions.yaml` currently references
   `XSC_OKTA_CLIENT_SECRET` and `XSC_SESSION_SECRET`; this proxy adds none.
3. After successful deployment, compare HTTP status, `application/json`,
   pagination fields, and doctor IDs with the same upstream request:

   ```sh
   query='lat=37.7813454&lng=-122.497668&radius=10&page=1&per_page=20&unit=mi'
   curl --fail-with-body -sS -D - "https://suresmile.ynaka-adobe.com/api/location/doctors?$query"
   curl --fail-with-body -sS -D - "https://www.suresmile.com/api/location/doctors?$query"
   ```

   Repeat with `page=2` and a different `per_page`, radius, or location.
   Verify `/en-us` still loads and that another path/hostname does not
   select this origin. If the API returns an EDS HTML 404, the proxy has
   not been activated in that environment.

Focused local configuration checks (Ruby standard library, no install):

```sh
ruby test/cdn/suresmile-proxy.test.rb
```

During implementation, valid HTTPS and a 200 response at `/en-us` were
confirmed. The same-origin API still returned an EDS HTML 404; the upstream
returned 200 JSON without credentials. These observations are a
pre-deployment baseline, not evidence that the new rule is live.

## Shared visitor profile

The exact `/api/visitor-profile` path on **every domain served by this shared CDN** selects
the independent **`visitor-profile`** runtime in
`edge-functions-visitor-profile`, bypassing CDN cache for every method.
Only GET without query parameters is supported; writes return 405, lookup
parameters return 400. Other paths retain their routing. The handler
has no CUG/Okta dependencies and does not read sessions or auth secrets.
The doctor API remains a separate origin route.

### Managed coverage and naming

There is no domain allowlist or per-site frontend installation. The route,
metadata overwrite and privacy-header conditions match only the exact path.
Existing and future domains receiving this CDN configuration inherit the endpoint
without another hostname edit. The handler validates the CDN-provided hostname
rather than selecting from a hard-coded set.

The profile selector precedes the whole-site CUG selectors: this one public,
requesting-visitor endpoint does not require a login or expose auth/session data.
It does not disable authentication on any other path or replace `/auth/geo`.
No frontend Insights, Analytics, telemetry, or consent UI is installed.

Grand Design RV's actual managed domain is `granddesignrv.xsc.demo.adobe.com`,
verified as domain mapping `1620652` in program `154856` with the same function
registry as SureSmile. It receives the endpoint without installing Insights or
analytics. Existing 3M proxies, doctor search, product rewrites and site/auth
routes remain unchanged. Per user direction, inactive domains are not deployment
gates; the shared rule applies even where a domain is not currently reachable.
It does not provision missing domain mappings, certificates or function origins.
`*.aem.page`, `*.aem.live`, and `*.aem.network` are
provider-controlled origins, not endpoints controlled by these CDN rules.
Other providers and websites not served by this CDN are outside this change;
no broad CORS workaround is provided.

The source directory is `edge-functions-visitor-profile`, and the deployed
function/package name is `visitor-profile`. The inactive `dupont-persona`
registration and its homepage origin selector are retired; the obsolete
`suresmile-visitor-profile` declaration, CDN origin references and registry entry
are also retired. Registry removal can lag behind a completed configuration
pipeline, so verify absence after reconciliation rather than assuming an
immediate deletion. The installed CLI has no deletion command and the exact
named-resource DELETE returns 404; do not guess IDs or destructive endpoints.
The generic replacement
was registered and uploaded before changing the profile origin and internal
metadata names; the legacy runtime remained available until routing succeeded.
XSC remains untouched. The final declarations are `visitor-profile` and
`xsc-demo-cug`; no fourth function slot is needed.
New domains served by this shared CDN need no profile host-list update.

The CDN removes browser-supplied `x-visitor-profile-*` metadata headers
and replaces the three internal headers for this route from `domain`,
`clientIp`, and `clientCountry`. It does not use `forwardedIp`,
`X-Forwarded-For`, `Fastly-Client-IP`, or the edge function's client address
(which may identify a CDN node). All access must go through this managed CDN
configuration; do not expose a direct runtime origin that bypasses its header
sanitization. Before activation, verify that spoofed copies are overwritten
on the target CDN, including across its shielding hops.

Adobe's documented CDN properties provide IP and country, not city/coordinates.
The dedicated runtime's native
[Fastly geolocation API](https://www.fastly.com/documentation/reference/compute/sdks/javascript/js-compute/geolocation/fn.getGeolocationForIpAddress/)
looks up only the CDN-provided caller IP. No third-party service or arbitrary
IP lookup is used. City and coordinates may be unavailable, especially with
VPNs and proxies. This is approximate IP geolocation, **not GPS**.

Agreed frontend response schema:

```json
{
  "ip": null,
  "city": null,
  "region": null,
  "country": null,
  "latitude": null,
  "longitude": null,
  "source": "cdn",
  "accuracy": "unavailable"
}
```

`country` is the observed CDN two-letter country code, or the runtime's observed
country name if the CDN code is missing. Text is sanitized; unavailable or
invalid values are null. `region` is the observed Fastly country subdivision
code (short or full ISO 3166-2), not an inferred state name. It is null if
unavailable/invalid and may be absent on older runtime packages until updated.
No postal code, ASN/network, or connection fields are collected.
Coordinates are numeric, finite, within latitude
[-90, 90] / longitude [-180, 180], and emitted only as a complete pair.
When present, `accuracy` is `"approximate IP geolocation"`; no radius is invented.
A failed runtime lookup returns explicit 503 rather than a default location.

Every endpoint response, including errors, has `Cache-Control: private, no-store`
and `Surrogate-Control: no-store`; the CDN also enforces those headers.
`Surrogate-Control` is an origin-to-CDN instruction and may be consumed before
delivery to browsers; the browser-facing privacy contract is `Cache-Control:
private, no-store`.
The function holds no per-visitor state and adds no IP/geo logging, persistence,
cookies, CORS grants, or analytics forwarding. Unexpected lookup failures log
only a fixed generic message without runtime error details.
Any consuming frontend must obtain explicit profile-purpose consent, clear/abort
on withdrawal, and never forward these fields to Analytics, dataLayer, or logs.
Endpoint availability does not grant permission to collect or display a profile.
SureSmile's existing separately consented tab-session display remains compatible;
other sites need no Insights or analytics integration to make the route available.

### Deployment order and local context

Run public configuration changes and edge uploads only with approval.
The generic migration follows the runtime-first order below; a build or
upload alone does not deploy CDN configuration.

1. The confirmed intended Adobe IMS organization is **acsmarketing**, not
   AEM XSC Showcase. Verify its Cloud Manager program `154856` binding and
   the Edge Functions program/site selection independently
   of any selected App Builder project/workspace. Initial inspection found no
   Edge Functions target and a cached credential exposing only AEM XSC Showcase.
   Separately approved local sign-in subsequently verified the organization's
   full IMS name, `Adobe Customer Solutions Services Marketing`, org ID
   `21BD487E5F2280130A495ECC@AdobeOrg`, program `154856` (`demo sandbox`), and
   SureSmile domain mapping `1620193`. The isolated runtime directory now has
   a dedicated local context; its ignored `.aio` is not shared with other
   checkouts. Preserve the global App Builder context; do not switch or log
   it out to deploy this service.
   Successful authentication alone does not satisfy the runtime-before-routing
   rollout prerequisite; the deployed handler must accept any valid hostname
   supplied by this CDN rather than the older SureSmile/domain allowlist.
2. For a new registration or runtime-name migration, register the replacement
   within available capacity while retaining the serving profile origin.
   Build/package and upload the generic WASM to that verified registration using
   [the dedicated commands](../edge-functions-visitor-profile/README.md#deploy).
   Upload the generic handler **before** switching the origin and metadata
   header names; retire the old registration only after the new route succeeds.
3. Publish `/config-eds` through the existing Edge Delivery configuration
   pipeline only after approval. Main commits automatically trigger it. Keep all
   XSC declarations, auth secrets, and unrelated domain settings intact.
   A config update alone does not update the WASM, or vice versa.
4. Keep the verified shared function registration; do not deploy another package
   over CUG, consume another named-function slot, or change DNS. Per user direction,
   no inactive-domain verification is required to enable this shared route.
5. On an active custom domain, check GET JSON/schema, private/no-store
   headers, query rejection (400), non-GET rejection (405), and spoofed internal
   headers overwritten by CDN context, including shielding hops. Confirm two
   distinct visitors cannot share responses without recording their IP/location.
   Verify normal site routes and `/auth/geo` retain their existing behavior.
   Use a probe that discards response bodies; do not paste real visitor data
   into deployment logs. Review existing CDN logging policy for this path:
   this change adds no logs and cannot disable provider-managed access logs.

Do not expose a direct runtime URL to callers or claim live availability until
these provider/trust-boundary checks pass. No new secret is required.

Focused checks:

```sh
node --test edge-functions-visitor-profile/test/visitor-profile.test.mjs
ruby test/cdn/visitor-profile.test.rb
ruby test/cdn/suresmile-proxy.test.rb
```
