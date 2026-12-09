# AI PAZ Demo Deployment Design

## Intent

The new project will reproduce the working agentgateway and PingAuthorize integration as `ai-paz-demo`, with distinct resource names and public hostnames so it does not collide with the source deployment.

## Approach

The selected approach copies the `agentgateway/` subtree from `ai-mcp-gateways-paz-integrations` and applies a naming-only migration. Rebuilding the deployment or converting it to plain Kubernetes descriptors would discard the working Ping Helm configuration, so those alternatives are rejected.

The project will retain the official `ping-devops` Helm chart dependency and the existing container images. The Helm release, chart, resource names, and profile references will use `ai-paz-demo`. The public endpoints will be `https://ai-paz-demo-ag.ping-devops.com` and `https://ai-paz-demo-pap.ping-devops.com`.

Local `.env` files, `node_modules`, `.DS_Store`, editor settings, and other machine-local files will not be copied. The policy and test constants will be updated consistently with the new public hostname. The server-profile repository URL will remain unchanged until the renamed project is pushed to a reachable repository.

## Verification

The Helm chart will render locally, and the existing adapter unit suite will run against the copied source. Deployment verification will use the cluster's existing namespace context and include the chart tests and the end-to-end MCP policy matrix. DNS and TLS-dependent public checks may require the corresponding names to resolve to the lab ingress controller.

## Outward-Facing Steps

Creating or pushing a remote repository requires separate confirmation. Kubernetes authentication will be performed manually by Federico before any Helm or kubectl command, and any authentication error stops the deployment attempt immediately.
