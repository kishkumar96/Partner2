# Signing in through the Ocean Portal (TC04)

The dashboard will be served under the Ocean Portal, on the same host. The portal signs people in and sets a
`session` cookie: an HS256 JWT (signed with `jose`, using its `SESSION_SECRET`) holding `countryId`,
`userId` and `expiresAt`, valid 24 hours. With the same secret, the dashboard accepts that cookie, so people
sign in once, at the portal, instead of using the country passwords.

## Settings (server-side, see `.env.example`)

| Setting | Effect |
|---|---|
| `PORTAL_AUTH_ENABLED=true` | Accept the portal's session. A valid session for a country opens that country's pages and country APIs without its password. Others still use the password. |
| `PORTAL_AUTH_REQUIRED=true` | Require it: every country page and country API needs a portal session for that country, public or not. No session: to `PORTAL_LOGIN_URL` (or a 401). A session for another country: to that country's page. |
| `PORTAL_SESSION_SECRET` | The portal's `SESSION_SECRET`. At least 32 characters; turning the feature on without it stops startup. |
| `PORTAL_SESSION_COOKIE` | The cookie's name, `session` by default. |
| `PORTAL_LOGIN_URL` | Where to send someone with no session. A path (`/login`) is on the portal's host. |
| `PORTAL_COUNTRY_IDS` | Only if `countryId` is not a code or slug: `12=VU,13=WS,14=TO,15=CK`. |

The check is in `src/lib/portalSession.ts`, used by `src/proxy.ts`. The token is verified with Web Crypto
(the same HMAC-SHA256 `jose` signs with); only HS256 is accepted, and both `exp` and `expiresAt` must be in the
future.

## Rolling out

1. Staging under the portal's host, `PORTAL_AUTH_ENABLED=true`: sign in at the portal, open the user's country.
2. Then `PORTAL_AUTH_REQUIRED=true`, and remove the country passwords.

## Still to agree with the portal team

1. What `countryId` holds (a code, or a database id needing `PORTAL_COUNTRY_IDS`).
2. Roles: the token has none, so the separate Post-disaster permission (TC05) needs a role in the token or a
   lookup by `userId`.
3. How the shared secret is handed over and rotated (rotating it signs everyone out of both).
4. Users who should see more than one country: the token names one.
5. What happens at logout and expiry (the cookie expires after 24 hours; the dashboard then sends people to
   `PORTAL_LOGIN_URL`).

Not covered: `/api/partner-proxy` and other APIs that are not country-scoped stay as they are today.
