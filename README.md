# AI PAZ Demo

This project deploys PingAuthorize and the PingAuthorize Policy Editor using the official `pingidentity/ping-devops` Helm chart. The configuration is contained in `values.yaml`, and the server profiles bootstrap the Sideband endpoint, JWT-Lab token validator, and example policies.

The deployment intentionally contains no gateway, adapter, or MCP backend. PAZ serves policy decisions for external MCP enforcement points, while PAP provides the policy administration console.

## Deployment

The deployment script preserves an existing Sideband secret or creates one on the first installation before deploying the official chart. Run it after authenticating to the intended Kubernetes cluster and namespace:

```bash
./scripts/deploy.sh
```

The cluster must provide the `nginx-public` ingress controller and cert-manager with the `letsencrypt-pdo` ClusterIssuer. DNS for the public hostnames in `values.yaml` must resolve to the ingress controller.

The deployed public endpoints are the following policy services:

- Policy administration: `https://ai-paz-demo-pap.ping-devops.com/`.
- Sideband decisions: `https://ai-paz-demo-pdp.ping-devops.com/sideband/request`.

The Sideband API requires the shared secret in the `PDG-TOKEN` header. The secret is stored in `ai-paz-demo-sideband` under `SECRET_HEADER_VALUE`, not in `values.yaml`.

## Smoke Test

The smoke script issues a JWT-Lab token accepted by the example policies and checks that PAZ permits it, then checks that an invalid token receives an embedded 401 denial. Once DNS and TLS are ready, run the test against the public PDP endpoint:

```bash
export SIDEBAND_SHARED_SECRET="$(kubectl get secret ai-paz-demo-sideband -o jsonpath='{.data.SECRET_HEADER_VALUE}' | base64 --decode)"
PAZ_SIDEBAND_OVERRIDE=https://ai-paz-demo-pdp.ping-devops.com/sideband/request ./scripts/smoke.sh
```

For an internal-only test, start `kubectl port-forward pod/ai-paz-demo-pingauthorize-0 18443:1443` in a separate terminal and run `./scripts/smoke.sh` without the override.

## Delegation Lab Frontend

The local frontend presents delegation, agent-authority, and transaction-integrity scenarios as concept cards. Running a scenario obtains a short-lived JWT-Lab token, calls PingGateway, and reveals the token and actual HTTP exchange through an expandable inspector. The application does not invent successful decisions or expose PAZ credentials to the browser.

Start the local gateway in one terminal and the frontend in another:

```bash
./pinggateway/start.sh
npm --prefix app start
```

The frontend is available at `http://127.0.0.1:8400`, and the gateway listens only at `http://127.0.0.1:8080`. The gateway forwards the six MCP paths to their unauthenticated, synthetic-data Vercel backends. Its configuration uses the public PDP ingress and reads the Sideband shared secret from the root `.env` file without storing it in the gateway configuration.

Run the frontend tests with `npm --prefix app test`. The test suite requires Node.js 22 or later and no third-party packages.

The gateway's diagnostic capture can include Bearer credentials and sideband headers. Its generated `logs/`, `audit/`, and `tmp/` directories are therefore excluded from Git and must be treated as sensitive. The `pinggateway/runtime` symlink targets the local Barclays PingGateway 2026.3.0 installation and is also excluded from Git.

## AgentPlayground Provider Selection

AgentPlayground supports two identity providers through the `OIDC_PROVIDER` setting in the root `.env` file. `platform` selects the existing AIC authorization-code flow and is the default. `jwt-lab` presents a local demo login form, mints the user's token through JWT-Lab, and exchanges it for the HR agent through JWT-Lab's RFC 8693 endpoint. The browser receives only the displayed token claims; raw tokens, dummy passwords, and client secrets remain on the backend.

The current local development configuration uses `OIDC_PROVIDER=jwt-lab`. After starting the application, sign in with any demo username and a dummy password, then select **Get token for agent** to view the exchanged token details.

## AIC Playground Authentication

The playground UI and its APIs require an authorization-code + PKCE login through the Barclays AIC alpha realm. The existing `test-script-client` configuration from `../aic-token-exchange/.env` is imported into this project's git-ignored `.env` file, allowing the registered `http://127.0.0.1:8400/callback` redirect without changes in AIC.

The Node backend verifies the ID-token signature, issuer, audience, expiry, state, and nonce before creating an expiring in-memory session. The browser receives only an HTTP-only, SameSite=Lax cookie and limited profile information; AIC access tokens and client secrets never appear in the frontend. The **Sign out** link removes the application session and expires its cookie, but does not terminate the user’s tenant-wide AIC SSO session.

The current scenario buttons still obtain their MCP authorization tokens from JWT-Lab, which is what PAZ currently trusts. A future increment can migrate scenario token issuance to AIC separately from this UI authentication gate. Test both flows with:

```bash
npm --prefix app test
npm --prefix app start
# Open http://127.0.0.1:8400 and complete the AIC browser login.
```
