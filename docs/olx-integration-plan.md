# OLX Partner API integration preparation

Status: preparation only. This branch does not change the deployed Worker or publish anything to OLX.

## Confirmed from OLX documentation

- The Partner API is country-specific; this integration targets Ukraine (www.olx.ua).
- The Developer Portal must approve an application and issue `client_id` and `client_secret`.
- Publishing and other seller actions require a User-context token obtained through OAuth `authorization_code`; a Client-context token (`client_credentials`) cannot publish ads.
- The token endpoint documented by OLX is `POST /api/open/oauth/token`.
- Access and refresh tokens must remain server-side and must never be exposed to the browser or committed to Git.

## Proposed application details

- App name: `VARTO OLX Integration`
- App website: `https://divine-hat-e7ac.varto-shop.workers.dev/`
- Proposed HTTPS redirect URI: `https://divine-hat-e7ac.varto-shop.workers.dev/api/olx/callback`
- Description: `VARTO uses the OLX Partner API to publish and manage product adverts from its own catalog, and to synchronize advert status and stock. The seller authorizes the application through OLX OAuth. All API credentials and tokens are stored server-side.`

The redirect URI is a proposed callback address. It must be implemented and deployed before it is entered in the Developer Portal.

## Planned server-side routes

1. `GET /api/olx/connect`
   - Require configured OLX client credentials.
   - Generate a cryptographically random OAuth state, store it server-side with a short expiry, and redirect the seller to the exact OLX authorization URL and parameters specified by the current OLX docs.
   - Do not guess the authorization URL or scopes; verify them from OLX's current API reference before implementation.

2. `GET /api/olx/callback`
   - Validate and consume the one-time state.
   - Exchange the returned authorization code at `POST /api/open/oauth/token` using the documented request format.
   - Store access token, refresh token, and expiry server-side only.
   - Return a plain success/failure page without printing tokens or authorization codes.

3. Internal OLX API client
   - Refresh the User-context token when needed, rotating the stored refresh token if OLX returns a new one.
   - Send the required OLX API version header and Bearer token.
   - Never log credentials, tokens, authorization codes, or full sensitive responses.

4. Advert publishing
   - Read products from D1 and build payloads using OLX category IDs and required attributes verified from OLX category/reference endpoints.
   - Start with a single explicitly approved test advert; do not bulk-publish the prepared 15 until the user reviews the mapping and explicitly approves publication.
   - Save OLX advert IDs and statuses in D1 to prevent duplicate publication and enable later synchronization.

## Required Cloudflare Worker secrets

- `OLX_CLIENT_ID`
- `OLX_CLIENT_SECRET`

The OAuth user access token and refresh token should be stored in a protected server-side store (preferably encrypted at rest); do not put them in source files, GitHub commits, browser storage, or chat messages.

## Current blockers

- The Developer Portal's Register app / Sign in navigation has repeatedly returned a Page Not Found for this user. No application has been confirmed as registered or approved.
- No OLX client credentials exist yet.
- OLX's exact authorization URL, required scopes, token request fields, category requirements, and advert payload schema must be checked against the current API reference before coding the live flow.

## Safe next steps

1. Resolve Developer Portal registration and obtain OLX approval.
2. Implement and deploy the callback route before registering the redirect URI (or update the app's redirect URI after deployment).
3. Add client credentials as Cloudflare Worker secrets; never ask the user to paste the client secret into chat.
4. Connect the user's OLX account through the OAuth consent screen.
5. Verify category/attribute mappings and publish one test advert only after explicit approval.
