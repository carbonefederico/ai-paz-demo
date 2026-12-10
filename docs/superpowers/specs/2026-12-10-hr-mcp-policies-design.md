# Employee and Payroll MCP Authorization Design

## Intent

The existing AgentGateway decision structure will add Employee and Payroll MCP leaves without modifying the Portfolio MCP leaf, its token machinery, or its policy behavior. Both new leaves will allow only acting agent `hr_agent`. Read policies will accept user roles `hr_employee` or `hr_manager`; write policies will require `hr_manager`.

## Policy Structure

Employee will retain four policies: session methods, read operations for `get_employee`, `search_employees`, and `list_direct_reports`, write operations for `update_employee_profile`, and default deny. It will have no salary bands, approval mirrors, or HITL policies.

Payroll will retain the six-policy shape of Portfolio: session methods, read operations for `get_payroll_summary` and `list_payslips`, rejection of non-positive or missing salary values, rejection of salary values above €100,000, a write policy, and default deny. `draft_payroll_proposal` and `approve_payroll_proposal` are ordinary write tools requiring a manager role and `payroll:write`; neither has a transaction mirror.

`update_salary` will use `employeeId`, positive numeric `newValue`, and `txn` in euros. Values through €50,000 require the manager role and `payroll:update_salary`. Values above €50,000 through €100,000 additionally require an explicit approval and an exact mirror of `tool`, `employeeId`, `newValue`, and `txn`, with `approved_for=update_salary`. Values above €100,000 are rejected without an approval opportunity. The six-policy shape is preserved by incorporating these conditions into the existing write-policy family.

## Scopes and Audiences

Employee uses `employee:read` and `employee:write`. Payroll uses `payroll:read`, `payroll:write`, and `payroll:update_salary`. Their intended audience values are `https://ai-paz-demo-ag.ping-devops.com/mcp/employee` and `https://ai-paz-demo-ag.ping-devops.com/mcp/payroll`.

## Implementation and Safety

The sibling demo MCP will gain the described `update_salary` handler without loss of existing uncommitted work. Its output will explicitly identify simulated, non-persistent behavior, and its source documentation will name the payload mirror requirements.

A local generator will clone and adapt the relevant policy families from an exported current PAP snapshot, then validate object identifiers, raw salary strings used for equality matching, scope checks, and transaction mirrors before any PAP write. PAP administration will use its existing public admin URL and default lab credentials; no Kubernetes authentication or Pod configuration change is involved. The export and current production policy objects will be preserved, and the final committed branch will be exported back to the repository. Publication of the modified MCP backend or gateway routes is separate and will not be claimed.

## Verification

Static checks will assert read/write role separation, salary scope separation, all band boundaries, and the approval mirror. Read-only dry-run validation will precede the PAP branch merge. Where the supplied branch endpoint allows decision evaluation, valid and invalid HR requests will exercise an existing agent, employee and manager roles, normal proposal writes, low and middle salary bands, oversized salaries, audience mismatches, and mirrored payload mismatch. The work is uncommitted unless a later explicit commit/push request is made.
