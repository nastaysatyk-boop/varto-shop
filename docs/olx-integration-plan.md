# OLX Partner API integration preparation

Status: OAuth connection flow implemented on this branch only. It has not been deployed, the D1 migration has not been applied, and nothing has been published to OLX.

## Confirmed from the current OLX Ukraine documentation

- The Partner API is country-specific; this integration targets `www.olx.ua`.
- The Developer Portal must approve an application and issue `client_id` and `client_secret`.
- Seller actions, including creating adverts, require a User-context token from OAuth `authorization_code`. A Client-context `client_credentials` token cannot publish adverts.
- Authorization URL: `https://www.olx.ua/oauth/authorize/`.
- Token URL: `https://www.olx.ua/api/open/oauth/token`.
- Authorization request parameters: `client_id`, `response_type=code`, a cryptographically random `state`, `scope=read+write+v2`, and the registered `redirect_uri`.
- The authorization-code token exchange is a POST to the token URL with JSON fields `grant_type=authorization_code`, `client_id`, `client_secret`, `code`, `scope=v2 read write`, and the same `redirect_uri` when it was included in the authorization request.
- OLX's current API reference demonstrates advert creation at `POST https://www.olx.ua/api/partner/adverts`; advert calls use a User-context Bearer token and API version header. The exact request schema and category requirements must still be checked per category before publishing.
- Refresh tokens are rotated/renewed; the latest refresh token must be stored. OLX says refresh tokens are valid for one month. Access-token expiry must be taken from each response's `expires_in`.
- Access and refresh tokens must remain server-side and must never be exposed to the browser or committed to Git.

## Proposed application details

- App name: `VARTO OLX Integration`
- App website: `https://divine-hat-e7ac.varto-shop.workers.dev/`
- Proposed HTTPS redirect URI: `https://divine-hat-e7ac.varto-shop.workers.dev/api/olx/callback`
- Description: `VARTO uses the OLX Partner API to publish and manage product adverts from its own catalog, and to synchronize advert status and stock. The seller authorizes the application through OLX OAuth. All API credentials and tokens are stored server-side.`

The redirect URI is a proposed callback address. It is not implemented or deployed yet, so it must not be entered in the Developer Portal until that work is complete and verified.

## Planned server-side routes

1. `GET /api/olx/connect`
   - Must be owner-authorized; do not expose an unauthenticated public connect action.
   - Require configured OLX client credentials.
   - Generate a cryptographically random OAuth state, store it server-side with a short expiry, and redirect to the verified OLX authorization URL and parameters above.
2. `GET /api/olx/callback`
   - Validate and consume the one-time state.
   - Exchange the returned authorization code at the verified token endpoint using the documented request format.
   - Store access token, refresh token, and expiry server-side only, encrypted at rest.
   - Return a plain success/failure page without printing tokens or authorization codes.
3. Internal OLX API client
   - Refresh the User-context token when needed, rotating the stored refresh token.
   - Send the required OLX API version header and Bearer token.
   - Never log credentials, tokens, authorization codes, or full sensitive responses.
4. Advert publishing
   - Read products from D1 and build payloads using OLX category IDs and required attributes verified from OLX category/reference endpoints.
   - Start with one explicitly approved test advert; do not bulk-publish the prepared 15 until the user reviews the mapping and explicitly approves publication.
   - Save OLX advert IDs and statuses in D1 to prevent duplicate publication and enable later synchronization.

## Required Cloudflare Worker secrets / storage

- `OLX_CLIENT_ID`
- `OLX_CLIENT_SECRET`
- A separate encryption key for protecting the stored OAuth token bundle at rest.

The OAuth user access token and refresh token must be encrypted in a protected server-side store. Do not put them in source files, GitHub commits, browser storage, or chat messages. Do not reuse the catalog-import key as the token-encryption key.

## Current blockers

- The Developer Portal's Register app / Sign in navigation has repeatedly returned a Page Not Found for this user. No application has been confirmed as registered or approved.
- No OLX client credentials exist yet.
- The callback and owner-key protected connect page are implemented in `olx-integration.js` and wired into `worker.js` on this branch; they are not deployed yet.
- Migration `migrations/0006_olx_oauth.sql` creates one-time OAuth state storage and encrypted credential storage. It has not been applied to the live D1 database.
- Before deployment, configure Worker secrets `VARTO_OLX_ADMIN_KEY` and `OLX_TOKEN_ENCRYPTION_KEY` (32 random bytes, base64-encoded). After the app is created, configure `OLX_CLIENT_ID` and `OLX_CLIENT_SECRET` as Worker secrets.
- Owner connection page after deployment: `https://divine-hat-e7ac.varto-shop.workers.dev/olx-connect`.
- OAuth callback stores access and refresh tokens encrypted with AES-GCM; the raw tokens are never returned to the browser. The state value is random, hashed in D1, expires after 10 minutes, and is consumed once.
- Category/attribute mapping and the exact advert payload schema still need to be checked for each product category before any publication.
- The Developer Portal form asks for Company name and Tax ID. However, the Ukrainian Developer Portal terms define a User/Developer as potentially an adult natural person as well as a legal entity. This suggests an individual may be eligible in principle, but the form's Company/Tax ID fields do not explain how an individual should complete them. Do not invent company/tax details or assume an individual tax number is accepted as a company Tax ID; verify the form's accepted values before proceeding.

## Safe next steps

1. Resolve app registration in the OLX Developer Portal and confirm whether OLX accepts the user's intended individual-seller/business status.
2. Review and deploy this branch's additive OAuth routes and apply migration `0006` before registering the redirect URI.
3. Add client credentials and a separate encryption key as Cloudflare Worker secrets; never ask the user to paste secrets into chat.
4. Connect the user's OLX account through the OAuth consent screen.
5. Verify category/attribute mappings and publish one test advert only after explicit approval.
6. Only after the test advert succeeds and the user approves, publish the remaining prepared adverts with duplicate protection.
