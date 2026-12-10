# AgentPlayground Token Exchange Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the frontend to AgentPlayground, display inbound AIC token claims, and exchange the user token for a token addressed to `hr-agent`.

**Architecture:** The dependency-free Node backend retains the user's AIC access token in its private session and exposes only normalized display claims. A new authenticated endpoint performs the first RFC 8693 exchange as `agent-playground`; the browser renders matching claim-card sections without receiving raw tokens.

**Tech Stack:** Node.js 22+, built-in `fetch`, `node:test`, browser JavaScript, HTML, CSS.

**Spec:** `docs/superpowers/specs/2026-12-10-agent-playground-design.md`

## Global Constraints

- The first exchange uses `agent-playground` credentials, the user access token as subject, and audience `hr-agent`. It has no `hr-agent` credentials, actor-token preflight, MCP scope, or MCP audience; `hr-agent` performs its own later MCP exchange.
- The second exchange performed by `hr-agent` and all JWT-Lab scenario behavior remain unchanged.
- Never expose raw AIC tokens or client secrets through HTML, JavaScript, cookies, or API responses.
- Add no third-party dependencies.
- Do not create commits unless explicitly requested.

## Review Focus

- An expired or unknown session must return `401`, tested in Task 2.
- A non-JSON exchange request must return `415` before contacting AIC, tested in Task 2.
- A failed AIC exchange must produce the existing safe `502` JSON response without token material, tested in Task 2.
- Audience arrays and absent actor or scope claims must render predictably, tested in Task 1.
- Existing logins that omit `access_token` must fail explicitly when asked to exchange, tested in Task 1.

---

### Task 1: Private User Token and RFC 8693 Exchange

**Files:**
- Modify: `app/oidc.mjs`
- Test: `app/test/oidc.test.mjs`

**Interfaces:**
- Consumes: Existing `createOidc(configuration)` and server-side `sessions` map.
- Produces: `oidc.inboundToken(sessionId)` returning normalized claims or `null`; `await oidc.exchangeForAgent(sessionId)` returning normalized claims. Claims have the shape `{ subject, actor, audience, scopes }`, with `null` for absent values.

- [ ] **Step 1: Write failing tests for inbound claims and the exchange.** Extend the fixture with access-token JWTs containing `sub`, `aud`, `scope`, and no `act`. Return an exchanged JWT with user `sub`, audience `hr-agent`, `act.sub` equal to `hr-agent`, and scope `openid profile`. Assert that `inboundToken()` exposes no encoded token, returns `null` after expiry, and normalizes missing actor/scope claims to `null`. Capture the exchange request and assert its Basic credentials use `clientId:clientSecret`, the subject token exactly matches the login access token, and the form contains exactly the RFC 8693 grant, access-token subject type, `client_id`, and `audience=hr-agent` without `resource` or a new `scope`. Also assert that a missing login access token rejects clearly.

- [ ] **Step 2: Run the focused tests and verify the failures.** Run `node --test app/test/oidc.test.mjs`. Expected: failures because inbound and exchange methods do not exist.

- [ ] **Step 3: Implement the private session and exchange methods.** Add optional `agentAudience` to `createOidc`, store `tokens.access_token` only in the session, and add a helper that maps raw claims to `{ subject, actor, audience, scopes }`. Use `act.sub` for object actors and `act` for string actors. Require a valid session, user access token, and configured `agentAudience` before exchanging. Resolve `token_endpoint` from the existing discovery cache, authenticate using the existing `clientId` and `clientSecret`, post the exact form from Step 1 with the existing 20-second timeout, decode the returned `access_token`, and return only normalized claims.

- [ ] **Step 4: Run the focused tests and verify success.** Run `node --test app/test/oidc.test.mjs`. Expected: all tests pass, including existing signature, nonce, issuer, audience, expiry, and session tests.

### Task 2: Authenticated Token APIs and Configuration

**Files:**
- Modify: `app/server.mjs`
- Modify: `.env` (local, git-ignored)
- Test: `app/test/server.test.mjs`

**Interfaces:**
- Consumes: `oidc.inboundToken(sessionId)` and `oidc.exchangeForAgent(sessionId)` from Task 1.
- Produces: `inboundToken` in `GET /api/scenarios`; normalized agent claims from `POST /api/agent-token`.

- [ ] **Step 1: Write failing endpoint tests.** Extend the OIDC stub with representative inbound claims and an exchange spy. Assert scenario configuration includes `inboundToken` without raw token fields. A valid JSON POST to `/api/agent-token` must return the stub's agent claims and receive the current session ID. Add assertions for unauthenticated `401`, non-JSON `415`, and failed-exchange `502` responses whose bodies contain neither raw token fixture values nor client secrets.

- [ ] **Step 2: Run the focused tests and verify the failures.** Run `node --test app/test/server.test.mjs`. Expected: missing claim data and a `404` for the new endpoint.

- [ ] **Step 3: Implement the two API integrations and local setting.** Add `inboundToken: auth.inboundToken(sessionId(request))` to the scenario-configuration response. Handle only `POST /api/agent-token`, require the exact `application/json` content type already used by scenario POSTs, and return `await auth.exchangeForAgent(sessionId(request))`. Set `AGENT_CLIENT_ID=hr-agent` in the local `.env` and pass it to `createOidc` as `agentAudience`; do not add `hr-agent` credentials.

- [ ] **Step 4: Run the focused tests and verify success.** Run `node --test app/test/server.test.mjs`. Expected: all tests pass and no token/credential material appears in API bodies or cookies.

### Task 3: AgentPlayground Claim Cards

**Files:**
- Modify: `app/public/index.html`
- Modify: `app/public/app.js`
- Modify: `app/public/styles.css`
- Test: `app/test/server.test.mjs`

**Interfaces:**
- Consumes: `inboundToken` from `GET /api/scenarios` and agent claims from `POST /api/agent-token`.
- Produces: The two claim sections and the Get token for agent interaction described in the spec.

- [ ] **Step 1: Extend the authenticated HTML test.** Assert that the document title and visible brand contain `AgentPlayground`, the Get token for agent button is present, and the removed hero text and four-step flow are absent. Run `node --test app/test/server.test.mjs` and confirm these new assertions fail.

- [ ] **Step 2: Replace the introductory UI.** Rename the title, home accessibility label, and brand. Remove the hero, flow, laboratory note, and superseded status text while retaining sign-in identity and sign-out. Add a user-token section containing `#inbound-token`, and an initially hidden agent-token section containing `#agent-token`, `#agent-token-status`, and a button with label `Get token for agent`.

- [ ] **Step 3: Render and exchange claims in `app/public/app.js`.** Use the existing DOM helper to create exactly four labeled cards for Subject, Actor, Audience, and Scopes. Render absent values as an em dash and audiences as a readable list. Populate inbound cards from the scenario response. On button activation, post JSON to `/api/agent-token`, redirect on `401`, show progress and safe error text, disable the button during the request, reveal the agent section only after success, and restore the button in `finally`.

- [ ] **Step 4: Replace obsolete hero styling with responsive token styling.** Remove CSS belonging only to the deleted hero, flow, and note. Add a compact responsive four-card grid, readable wrapping for long identifiers, a visible exchange button, status/error styles, and hidden-section support. Preserve the existing scenario cards and mobile layout.

- [ ] **Step 5: Run complete automated verification.** Run `npm --prefix app test` and `git diff --check`. Expected: all tests pass and no whitespace errors are reported.

- [ ] **Step 6: Verify the running UI.** Start or restart `npm --prefix app start` on `127.0.0.1:8400`, sign in using `agent-playground`, confirm both real claim sections and the removed introductory content, then stop only the test process started for this verification. Report any live AIC configuration failure exactly as returned; do not substitute fabricated token cards.
