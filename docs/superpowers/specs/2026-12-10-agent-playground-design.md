# AgentPlayground Token Exchange Design

## Intent

The frontend will become AgentPlayground and will show the identity evidence in the user's inbound token. A user action will exchange that token for a token addressed to the HR agent and show the equivalent claims.

## Goals and Constraints

The existing hero, process flow, and explanatory banner will be removed. The application name and browser title will become AgentPlayground, while sign-in and sign-out remain available. Existing scenario behavior and JWT-Lab-backed MCP calls will not change.

The user-token section will display subject, actor, audience, and scopes in compact cards. The Get token for agent button will perform the first exchange and reveal an identical agent-token section. Missing claims will display an explicit absence marker. Loading and error states will be visible.

The AIC access tokens and exchange responses will remain on the backend. The browser will receive only selected decoded claims that are necessary for the display. No client secret or raw encoded token will be sent to browser JavaScript.

## Selected Approach

The `agent-playground` client will authenticate the user with Authorization Code + PKCE and retain the user's access token in the existing server-side session. The existing scenarios endpoint will also return the selected inbound-token claims.

A new authenticated endpoint, `POST /api/agent-token`, will perform the first exchange at the realm's discovered token endpoint. `agent-playground`, the application client, will authenticate the request with its own credentials. The user's access token will be the subject token with type `urn:ietf:params:oauth:token-type:access_token`, and the requested audience will be `hr-agent`. No actor-token preflight, `hr-agent` credentials, MCP scope, or MCP audience belongs to this first exchange. The user explicitly confirmed that `actor_token` and May Act configuration are optional. `hr-agent` will perform its own later exchange for MCP tokens.

The token response will be decoded on the backend, and the endpoint will return only the subject, actor, audience, and scopes. The `hr-agent` agent will later use this delegated token for a separate exchange addressed to an MCP server. That second exchange is not part of this increment. The `hr-agent` secret will remain exclusively in the backend's git-ignored environment and will never be sent to browser JavaScript.

Sending raw JWTs to the browser was rejected because it would weaken the existing HTTP-only session boundary. Using the separate `token-exchange-test` client was rejected because `agent-playground` must perform the first exchange itself.

## Provider Selection

`OIDC_PROVIDER` supports `platform` and `jwt-lab`, with `platform` as the backward-compatible default. In `jwt-lab` mode, the application presents a local login form that accepts a demo username and dummy password. The backend mints the user's JWT through JWT-Lab's `/api/token` endpoint and performs the first exchange through `/oauth/token` as `agent-playground`, with `hr-agent` as the target audience. The raw subject and exchanged tokens remain private; the browser receives only the four displayed claim fields. Local logout deletes the provider session and presents a fresh login form. The AIC flow remains isolated for a later correction and is not used during JWT-Lab end-to-end verification.

## Verification

Tests will cover the exact RFC 8693 form parameters, retention of the user token without exposing it, endpoint authentication, error handling, and preservation of existing scenario behavior. The frontend suite will run before completion. Manual browser verification will confirm the renamed UI, removed introductory content, real claim cards, and the exchange result.
