# HR MCP Policies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Employee and Payroll policy leaves, including the new payroll salary-change tool and its banded approval rules, without changing existing Portfolio behavior.

**Architecture:** A small implementation in the sibling MCP supplies `update_salary`; a deterministic Node generator clones the current PAP policy structures into two additional leaves. A public PAP API sync validates the structures, adds them alongside the existing leaves, and exports the resulting committed branch. Portfolio objects and the global decision-node identifier remain untouched.

**Tech Stack:** Existing Node/TypeScript demo MCP and Node.js policy artifact generator, PingAuthorize Policy Administration REST API, current JSON snapshot format.

**Spec:** `docs/superpowers/specs/2026-12-10-hr-mcp-policies-design.md`

## Global Constraints

- Preserve all existing user edits in the sibling MCP and all existing Portfolio policy objects.
- Use `hr_agent`; `hr_employee` reads and `hr_manager` performs all writes.
- Use `employee:read`, `employee:write`, `payroll:read`, `payroll:write`, and `payroll:update_salary`.
- Salary is EUR: up to 50,000 requires write authorization; >50,000 through 100,000 also requires an exact approval mirror; >100,000 is flat-deny.
- Only `update_salary` has a mirror. Proposal drafting and approval are ordinary writes.
- No Kubernetes commands, back-end publication, Git push, or deletion of a user's PAP branch.

## Review Focus

- A wrong or fabricated tool schema could make policies unreachable; the handler and payload checks must use the exact `employeeId`, positive `newValue`, and `txn` fields.
- Reusing mutable shared definitions must not alter Portfolio's actor, VIP-role, audience, scope, or amount behavior.
- Salary threshold inclusivity must produce write-only at 50,000, mirrored approval at 50,001, mirrored approval at 100,000, and flat denial at 100,001.
- Missing numeric values must not turn into runtime errors or accidental permits.
- PAP merging must preserve the existing AgentGateway children and any pending user changes; export integrity must match PAP's digest algorithm.

### Task 1: Add the Salary Change Tool

**Files:**
- Modify: `../demo-mcp/src/tools.ts`, `../demo-mcp/README.md`, `../demo-mcp/TOOLS.md`.
- Test: a focused schema/handler test under `../demo-mcp/test/` using the project's existing SDK/test conventions.

**Interfaces:**
- `buildPayrollServer()` adds the tool `update_salary`.
- Its arguments contain `employeeId` (string), positive numeric `newValue` in EUR, and `txn` (string). Its response explicitly reports simulated behavior and no persistence.

- [ ] Write a failing schema/handler test for missing parameters, permission-independent payload fidelity, and the non-persistence marker. Inspect the sibling's relevant source/module loader before choosing its test runner.
- [ ] Run the focused test and confirm failure due to the missing `update_salary` tool.
- [ ] Add only the new handler and source-documentation rows, retaining all existing uncommitted employee/payroll changes.
- [ ] Verify the new tool through the real MCP handler and run the sibling's existing build/tests.

### Task 2: Generate and Validate HR Policy Content

**Files:**
- Create: `scripts/build-hr-policies.mjs` and `scripts/build-hr-policies.test.mjs`.
- Input: an exported current PAP snapshot, stored in a non-committed work directory.
- Output: a generated snapshot with a freshly computed SHA-256 `DataStreamFooter`.

**Interfaces:**
- `augmentSnapshot(snapshot)` returns the input augmented with `Employee MCP` and `Payroll MCP` leaves beneath the existing `AgentGateway` PolicySet.
- The generator supplies deterministic identifiers and preserves the committed root ID, Token Validation, Portfolio objects, and MCP tool-resolution attributes.

- [ ] Write failing tests for two new leaves, unchanged Portfolio JSON, HR actor/roles/scopes, Employee with no approval mirror, regular proposal writes, and exact `update_salary` mirror/bindings.
- [ ] Test band cases 50,000 → write-only, 50,001 → mirror required, 100,000 → mirror required, and 100,001 → flat deny.
- [ ] Implement cloning and deliberately localized attribute/scope/rule replacements. Clone mutable policy objects rather than mutating shared definitions; references to immutable common token/tool resolvers may retain their IDs.
- [ ] Validate unique IDs, structural identity of the original Portfolio subtree, known tool names, and the footer digest before writing any output.
- [ ] Run the complete generated-content test suite and show an inventory of scopes and audiences.

### Task 3: Synchronize the PAP Branch and Export a Verified Snapshot

**Files:**
- Create: `scripts/sync-hr-policies.mjs`.
- Modify: `k8s/server-profiles/pingauthorizepap/policies/AgentGatewayPortfolioMCP.SNAPSHOT` and its policy README with the applied leaves.
- Write admin responses and exported snapshots only under `.superpowers/` scratch files.

**Interfaces:**
- Target branch name: `AgentGatewayPortfolioMCP`; PAP base inferred from `values.yaml`; default lab administrator credentials derived from the existing local PAP configuration, without printing their values.
- Current branch data is obtained with `GET /api/version-control/branches`; snapshots are exported via `POST /api/snapshot/<snapshot-id>/export` with `[]` body and appropriate admin headers.

- [ ] Export both the committed head and current tip and assert whether the user has pending changes. Preserve backups. Stop for an explicit decision if the merge would discard uncommitted user work.
- [ ] Import the generated artifact into a temporary validation branch; merge its content into the existing target branch using the PAP merge/conflict-resolution API and an explicit decision for each conflict. Do not delete the target branch or change its decision-node identifier.
- [ ] Commit the target after validating preservation of the original leaves, then export its committed head to `AgentGatewayPortfolioMCP.SNAPSHOT` with a recomputed digest.
- [ ] Exercise representative direct PDP or PAP decision calls that do not require Kubernetes: employee read/write roles, normal payroll proposal write, salary 50,000, 50,001, 100,000 and 100,001, a mirror mismatch, and wrong audience. Record anything that could not be exercised separately.
- [ ] Report actual applied state, scope/audience inventory, deployment/publication limitations, and exact PAP validation errors if a live merge cannot complete. Do not commit/push code or publish the edited MCP without further approval.
