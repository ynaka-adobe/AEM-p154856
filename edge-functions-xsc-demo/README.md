# xsc-demo Closed User Groups (Okta) — AEM Edge Function

Enforces [Closed User Groups](https://www.aem.live/developer/closed-user-groups)
for **xsc-demo.ynaka-adobe.com** only, with Okta (OIDC Authorization Code + PKCE)
as the login. Other sites on this CDN are unaffected.

How it works:

1. `config-eds/cdn.yaml` (`route-xsc-demo-cug`) sends every request on
   `xsc-demo.ynaka-adobe.com`, except `/blocks|scripts|styles|fonts|icons/`, to
   this function.
2. The function fetches the page from `main--xsc-demo--ynaka-adobe.aem.live`,
   reads and strips the `x-aem-cug-required`, `x-aem-cug-groups` and
   `x-aem-cug-login-path` headers, then:
   - public page: serves it;
   - protected page, no session: browser navigations get a 302 to
     `/auth/login`, other requests get a 401;
   - logged in but missing a required attribute: 403 (lists what is missing).
3. `/auth/login`, `/auth/callback`, `/auth/logout` and `/auth/me` handle the
   Okta flow. The session is an HMAC-signed, HttpOnly cookie holding the user's
   email, name, Okta `groups` and `country`. ID tokens are verified against Okta's JWKS.

## Additional sites

The function serves any `*.ynaka-adobe.com` host that `cdn.yaml` routes to it,
for example **fmc-dealer-communications.ynaka-adobe.com** (EDS site
`ynaka-adobe/fmcdealer-communications`) and **dealer-communications.ynaka-adobe.com** (EDS site
`ynaka-adobe/dealer-communications`, guest codes and the `/api/fmc` proxy to its own App Builder service; secret `XSC_DEALER_COMMUNICATIONS_API_SECRET` must equal the service's `DC_ACTION_SECRET`) and **hitachienergy.ynaka-adobe.com** (EDS site
`ynaka-adobe/hitachienergy`, server-side Okta sign-in only; pages are public, no `SITES` entry). `src/sites.js` resolves the site from
the request host (forwarded-host headers first):

- the public origin (Okta `redirect_uri` / `post_logout_redirect_uri`) is always
  `https://<host>`; the Okta app uses wildcard redirect URIs
  (`https://*.ynaka-adobe.com/auth/callback`), so a new host needs no Okta change;
- the EDS origin is `main--<subdomain>--ynaka-adobe.aem.live`, unless the host
  has an entry in `SITES` (needed when the subdomain differs from the repo name);
- guest access codes and `/auth/dm-token` are disabled (404) on these hosts, unless the
  site opts in with `guest` in `src/sites.js`. **fmc-dealer-communications** does, with its
  **own** code sheet: `/internal/access-codes` in that site (columns `code | customer |
  expires | notes`). A valid code starts a guest session for the whole site (`root: '/'`,
  except `/internal`); failures return to `/access`. The sheet is read from the site's
  preview origin with the site's own token, so site authentication must be on for that
  site (otherwise the sheet is publicly readable) and `XSC_FMC_DEALER_COMMUNICATIONS_SITE_TOKEN`
  must be set;
- the aem.live site token is never shared with xsc-demo: set
  `XSC_<SUBDOMAIN>_SITE_TOKEN` (e.g. `XSC_FMC_DEALER_COMMUNICATIONS_SITE_TOKEN`) only if site
  authentication is enabled on that site;
- sessions are per hostname (host-only cookies), so each host signs in separately.

To add a site: add the domain in Cloud Manager, add a `route-<name>-cug` rule in
`config-eds/cdn.yaml`, and (only if needed) a `SITES` entry. Hosts not routed
here never reach the function.

### Communications API proxy (`/api/fmc`)

On fmc-dealer-communications the function also proxies `/api/fmc/communications...` to the
communications service (an App Builder action, `fmc-communications`, in front of AEM Author).
The browser never sees the service URL or any AEM credential.

- Routes are an allow-list (`src/api-rules.js`): `GET /communications`, `POST /communications`,
  `GET /communications/{name}`, `GET /communications/{name}/status` and `PUT /drafts/{id}` (saves a
  draft's form progress to a sheet; `{id}` must look like `DRAFT-<14 digits>-<4 chars>`). Anything else is 404.
- Access is a per-site policy (`api.access` in `src/sites.js`): `read` and `write` are each
  `anonymous`, `session` (any signed-in user, including code guests) or `employee`. The default
  is `session` to read and `employee` to write. fmc-dealer-communications is currently
  `anonymous` for both because the site is anonymous; switch to `session` / `employee` when
  sign-in is turned on. Anonymous creates are capped by the service (5 per caller per hour,
  100 per day in total), using the caller address forwarded as `x-fmc-client`.
- `POST` must be `application/json` and at most 256 KB.
- The service call carries `x-fmc-key` (shared secret, `XSC_FMC_API_SECRET` in `.env`; must equal
  the action's `FMC_ACTION_SECRET`) and `x-fmc-user` (the CDSID from the session). Without the
  secret the proxy answers 503; it does not forward unauthenticated.
- The site switches from sample data to this API with page metadata `communications-api` = `/api/fmc`.

### Guides Knowledge AI answer proxy

Only `xsc-demo.ynaka-adobe.com` exposes `POST /api/guides-ai/answer`. Send JSON
`{"question":"…","new_conversation":true}` for a new conversation or
`{"question":"…","conversation_id":"…"}` for a follow-up. A successful response
contains the upstream `answer`, `conversation_id`, and optional `final_document_list`;
errors are non-2xx JSON. The browser does not receive the API key. Requests and
responses are size-limited; the proxy returns 504 after 55 seconds.

Provision `XSC_GUIDES_ANSWER_API_KEY` as a Cloud Manager secret with an approved
server-side Answer API key for the intended Guides Knowledge AI domain before
running the config pipeline. A missing declared secret can fail that pipeline for
all sites. For sandbox programs without secret stores, set it in the gitignored
`.env` before building; like other `XSC_*` fallback values it is embedded in the
server package, which must be protected. Do not use the metadata HMAC secret.
The CDN adds a trusted host marker and rate-limit rules: both the per-IP and total
limits are 10 requests/second averaged over 10 seconds per CDN POP, with a
60-second penalty. These are approximate spike controls, not authentication or a
strict global usage quota; monitor usage and enforce any required provider quotas.
Deploy the function and the `config-eds` pipeline together, then verify both an
initial question and a follow-up on the public host. Neither deployment nor key
provisioning is performed by this change.

## Attribute-based access (ABAC)

The Groups column of the `closed-user-groups` sheet holds **attributes**, which
AEM sends as `x-aem-cug-groups`. `src/abac.js` evaluates them:

| Groups cell | Meaning |
| --- | --- |
| *(empty)* | any user signed in through Okta |
| `logged-in, USA` | signed in **and** country US |
| `logged-in, Japan` | signed in **and** country JP |
| `logged-in, country:US, company:adobe` | signed in, US **and** Adobe |
| `partners` | member of Okta group `partners` |
| `USA \| Japan` | US **or** JP (`\|` separates alternative rules) |

- Comma = AND, `|` = OR. Matching is case-insensitive.
- Subject attributes: `logged-in` (alias `employees`) for every Okta user,
  `country:<ISO>` from the Okta profile's **countryCode** (`address` scope or a
  custom `country` claim), `company:<slug>` from a `company` claim or else the
  email domain (adobe.com, cat.com, perficient.com), and `group:<name>` per
  Okta group.
- Rules are authored with the **Page Access** DA Prepare plugin in the
  xsc-demo repo (`tools/cug/cug.html`).
- Country names/aliases (`USA`, `United States`, `Japan`, `JPN`) are recognised;
  use `country:XX` for others and `group:name` to force a group.
- Guests (access codes) hold no attributes and fail closed.
- `/auth/me` returns `groups`, `country`, `company`, `state` (`address.region`), `city` (`address.locality`) ('' when unknown, including sessions from before these fields) and `attributes`. Tests: `npm test`.

## Configuration

All keys are prefixed `XSC_` because `config_default` and `secret_default` are
shared with the other functions. They are declared in `config-eds/edgeFunctions.yaml`.

| Key | Store | Notes |
| --- | --- | --- |
| `XSC_OKTA_ISSUER` | config | e.g. `https://acme.okta.com` (org server) or `https://acme.okta.com/oauth2/default` |
| `XSC_OKTA_CLIENT_ID` | config | Okta app client ID |
| `XSC_OKTA_SCOPES` | config | optional, default `openid profile email groups address` |
| `XSC_OKTA_GROUPS_CLAIM` | config | optional, default `groups` |
| `XSC_OKTA_COUNTRY_CLAIM` | config | optional, default `country`; falls back to `address.country` |
| `XSC_OKTA_COMPANY_CLAIM` | config | optional, default `company`; falls back to the email domain |
| `XSC_OKTA_STATE_CLAIM` | config | optional, default `state`; falls back to `address.region` (profile display only, not used for ABAC) |
| `XSC_OKTA_CITY_CLAIM` | config | optional, default `city`; falls back to `address.locality` (profile display only, not used for ABAC) |
| `XSC_SESSION_TTL` | config | optional, seconds, default `28800` |
| `XSC_ORIGIN_HOSTNAME` | config | optional, default `main--xsc-demo--ynaka-adobe.aem.live` |
| `XSC_PUBLIC_ORIGIN` | config | optional, default `https://xsc-demo.ynaka-adobe.com` |
| `XSC_OKTA_CLIENT_SECRET` | secret | Cloud Manager secret `XSC_OKTA_CLIENT_SECRET` |
| `XSC_DEMO_OKTA_ISSUER`, `XSC_DEMO_OKTA_CLIENT_ID` | config | optional; xsc-demo only signs in through this Okta app (e.g. `https://adobe.okta.com`) while other hosts keep the shared one. Both must be set. Sign-out then only ends the local session (no Okta sign-out redirect) |
| `XSC_DEMO_OKTA_CLIENT_SECRET` | secret | client secret for the xsc-demo Okta app above |
| `XSC_SESSION_SECRET` | secret | Cloud Manager secret `XSC_SESSION_SECRET`, at least 32 random characters (`openssl rand -base64 48`) |

> **Important:** create both Cloud Manager **secret** environment variables
> *before* running the config pipeline. A missing secret fails the deploy for
> **every** site on this CDN.

### Sandbox programs (p154856)

Sandbox programs have no config or secret stores, so the function falls back to:

- built-in defaults for `XSC_OKTA_ISSUER` / `XSC_OKTA_CLIENT_ID` (see `src/index.js`);
- values injected at build time from a gitignored `.env` (copy `.env.example`):
  `npm run build` runs `scripts/gen-build-env.mjs`, which writes any `XSC_*`
  values to `src/generated/build-env.js`.

These values are embedded in the deployed package. Store values still take
priority when the stores exist.

## Knowledge AI suggestions proxy (`/kai/suggestions`)

On every host routed here (e.g. hitachienergy, xsc-demo), `GET /kai/suggestions?limit=N`
forwards to `https://guidesai.adobe.io/flameback/api/v1/suggested-questions?limit=N` (the only
upstream; `limit` defaults to 5, max 10; other parameters are dropped), passing the request's
`x-api-key` header (the public Guides chat widget key). The upstream sends no CORS headers, so
pages call this same-origin route instead. It returns the upstream JSON
(`{ suggestions: [{ query_id, question, hit_count }], source }`) with `Cache-Control: public, max-age=300`.
Errors are JSON `{ error }`: 401 missing key, 400 bad key/limit, 405 non-GET, 401/403/429
passed through from upstream, otherwise 502. No session is required.

## Dynamic Media secure delivery (`/auth/dm-token`)

`GET /auth/dm-token` returns `{ token: "sd:…", expiryTime, delivery, groups }`
for the signed-in user (401 when signed out). The function:

1. gets an IMS access token for the OAuth Server-to-Server tech account (an AEM
   admin) and caches it in memory;
2. calls `POST {delivery}/adobe/assets/token` with the user's Okta `groups`.

Pages append `?token=sd:…` to Dynamic Media delivery URLs. Assets whose
`accessgroups` metadata matches one of the groups return 200; others return 404.

Settings (`XSC_` prefix, store or `.env`):

| Key | Default |
|---|---|
| `XSC_DM_CLIENT_ID`, `XSC_DM_CLIENT_SECRET` (secret), `XSC_DM_SCOPE` | required |
| `XSC_DM_DELIVERY` | `https://delivery-p154856-e1944736.adobeaemcloud.com` |
| `XSC_DM_TOKEN_TTL` | `900` seconds |

## Okta setup

1. Create an **OIDC Web Application** app integration (grant type: Authorization Code).
   - Sign-in redirect URI: `https://xsc-demo.ynaka-adobe.com/auth/callback`
   - Sign-out redirect URI: `https://xsc-demo.ynaka-adobe.com/`
2. Add a **groups claim** to the ID token:
   - Org authorization server: app **Sign On** tab, Groups claim filter
     `groups` matches regex `.*`.
   - Custom authorization server: add a `groups` claim (ID token, filter
     regex `.*`), and set `XSC_OKTA_SCOPES` to `openid profile email`.
3. Create the groups used in the site's `closed-user-groups` sheet (for
   example `partners`) and assign users.

## Site (DA) setup

1. Preview and publish `closed-user-groups` at the site root.
2. Add the **Protected Pages** plugin to the DA `prepare` config sheet
   (`https://main--aem-apps--adobe-rnd.aem.live/tools/plugins/cug/cug.html`)
   and apply page access. The CUG headers only appear after this step.

## Customer demo guest codes

- `/customer-demo` (public) hosts the `demo-access` block: a single access-code form.
- `POST /auth/code` checks the code against the employee-only DA sheet
  `/internal/demo-codes` (columns `code | customer | path | expires | notes`),
  read from the site-token-protected preview origin (`XSC_CODES_URL`), so codes
  only need *preview*, never publish. A valid, unexpired code sets a guest
  session granting that row's `path` (must be under `/customer-demo/`).
- Guests see only their granted paths (plus page media). They never match CUG
  groups, so `/internal/**` and other CUG folders stay closed to them.
- The CUG group keyword `employees` matches anyone signed in through the IdP.
  `/customer-demo/**` and `/internal/**` use it; `/customer-demo/**` sets
  `x-aem-cug-login-path: /customer-demo` so anonymous visitors land on the form.
- `GET /auth/demos` returns all rows + codes for employees, granted demos for guests.
- Guest sessions last 8h (`XSC_SESSION_TTL`) or until the code's expiry, whichever
  is sooner. Deleting a row blocks new redemptions; existing guest cookies run out.

## Build, test and deploy

```bash
npm install
npm run build                 # builds bin/main.wasm
fastly compute serve --skip-build --file bin/main.wasm   # local Viceroy on :7676
```

Deploy (requires the AEM Administrator product profile and `aio aem edge-functions setup`):

```bash
aio aem edge-functions build
aio aem edge-functions deploy xsc-demo-cug
aio aem edge-functions tail-logs xsc-demo-cug
```

Then run the Edge Delivery config pipeline for `/config-eds`.

## Notes

- Site authentication is enabled for `*.aem.page` / `*.aem.live`. The function
  sends `Authorization: token $XSC_SITE_TOKEN` (admin API `secrets.json`) on
  every origin request, so the CDN routes all xsc-demo paths, including code
  paths, through it.
- Responses from the function are never cached (`skipCache` and `CacheOverride('pass')`).
