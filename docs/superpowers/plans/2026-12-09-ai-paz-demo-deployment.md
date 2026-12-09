# AI PAZ Demo Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for this plan. Steps use checkbox syntax for tracking.

**Goal:** Copy, rename, and verify the working agentgateway/PingAuthorize stack as `ai-paz-demo`.

**Architecture:** Keep the working Helm-based architecture while consistently renaming resources and endpoints.

**Tech Stack:** Helm 3, Ping DevOps chart 0.15.0, Ping image 2607, agentgateway 1.6.0, Node.js.

**Spec:** `docs/superpowers/specs/2026-12-09-ai-paz-demo-deployment-design.md`

## Global Constraints

- Use `ai-paz-demo` for resource names and `ai-paz-demo-{ag,pap}.ping-devops.com` for public hosts.
- Copy no `.env`, `node_modules`, or `.DS_Store` files.
- Obtain separate approval before remote publishing.
- Require manual cluster authentication before cluster commands.

## Review Focus

Stale service names, policy audiences, and profile URLs can silently target the source deployment. DNS and certificate readiness must be distinguished from application health. Secret-bearing and machine-local files must not be copied.

## Tasks

### Task 1: Copy and Rename

- [ ] Copy the `agentgateway/` subtree into this root, excluding local files, and rename the chart directory to `k8s/helm/ai-paz-demo`.
- [ ] Update the existing render-check expectations to `ai-paz-demo`; run them and confirm they fail against old names.
- [ ] Rename the chart, resources, hosts, profile references, policies, tests, and active documentation consistently. Leave profile Git URLs unchanged until publication is approved.
- [ ] Search active files to confirm old release names and hosts remain only in historical material.
- [ ] Run the render check and `npm ci && npm test`; both must pass without adapter behavior changes.

### Task 2: Publish Reachable Profiles

- [ ] After explicit approval, point both `SERVER_PROFILE_URL` values at the new `ai-paz-demo` repository and set their paths to the copied `k8s/server-profiles/` layers.
- [ ] Publish those exact files and rerun the render check.

### Task 3: Deploy and Verify

- [ ] Obtain Federico's manual cluster-login confirmation and intended namespace before any cluster command.
- [ ] Install release `ai-paz-demo` using the existing Ping chart dependency, with no explicit namespace argument.
- [ ] Verify pods, profile bootstrap, and Helm tests. Stop immediately on any authentication-flavored error.
- [ ] Once DNS and TLS are ready, run the existing MCP E2E matrix against `https://ai-paz-demo-ag.ping-devops.com` with matching audiences. Report all incomplete or failed checks honestly.
