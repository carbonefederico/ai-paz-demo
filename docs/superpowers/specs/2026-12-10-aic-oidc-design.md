# AIC Playground Authentication Design

## Intent

The first increment will protect the Delegation Lab UI and its APIs with the existing Barclays AIC alpha realm. Scenario calls will continue to use JWT-Lab because PAZ already trusts that issuer. Real AIC delegated MCP tokens are deliberately deferred to a later increment.

## Approach

The selected approach adapts the sibling `aic-token-exchange` project's authorization-code flow to the existing dependency-free Node application. The alternative, making every scenario use AIC immediately, would require new PAZ token validation and claim-mapping work outside this increment.

The browser will use Authorization Code + PKCE with the existing confidential `test-script-client`. The application will listen on `http://127.0.0.1:8400`, matching that client's registered `http://127.0.0.1:8400/callback` redirect. No AIC client configuration needs to change.

The server will validate state, nonce, the ID-token RS256 signature against the realm's JWKS document, issuer, audience, and token expiry. A successful login will create an in-memory session identified by an HTTP-only, SameSite=Lax cookie. The browser will receive only profile information, never the AIC access token or client secret. Logging out removes the application session; it does not claim to end the tenant-wide SSO session.

UI routes, scenario configuration, and scenario execution will require an authenticated session. Existing gateway, MCP, PAZ, and JWT-Lab paths remain unchanged. The root `.env` file will receive the existing realm, web-client credentials, and redirect port from the sibling project without displaying or committing their values.

## Verification

Unit tests will cover unauthenticated redirects, API rejection, state and nonce checks, ID-token validation, session cookies, and logout. Browser verification will check redirection to the live realm and return to the concept page after the user's AIC login, without reusing or exposing sibling-project tokens.
