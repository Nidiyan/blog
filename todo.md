# TODO

Pick a task below and keep its implementation in a focused pull request.
Update its checkbox when complete. Start with the [email setup guide](infra/email/README.md),
[recovery runbook](infra/email/RECOVERY.md), and
[architecture and cost design](arch-designs/email/README.md).

## Blog operations dashboard

- [ ] Create a broad operations overview for the website, Azure resources,
  functions/endpoints, subscriptions, email delivery, deployments, and costs.

The [monitoring and analytics inventory](README.md#monitoring-and-analytics)
records the full scope, sources, privacy requirements, and implementation status.
The existing local Azure Monitor Workbook draft covers part of email operations,
not the entire service. Azure deployment and live verification are operator
steps, not performed by merging this task.

Start by simplifying the email draft to one `/api/health` probe from one location,
retaining daily subscriber counts and real-request telemetry, and aligning the
Workbook's stale threshold/text with daily collection. Then extend the overview
with Azure resource metrics and linked Cloudflare website/deployment views;
cross-provider integration must be explicit, not assumed.

See the [current email dashboard setup](infra/email/README.md#optional-azure-monitor-dashboard)
for the draft infrastructure. Update its setup and cost guidance as the
implementation changes. Do not mark the broad dashboard complete while the
inventory's integrations and acceptance checks remain outstanding.

Show current active/confirmed subscriptions, pending subscriptions, and
unsubscribed records. Separately show signup, confirmation, and unsubscribe
activity over a selectable time range; current record counts are not a
historical event log.

Include resource and Function health, endpoint availability, traffic per
function/endpoint, response status codes, errors, and latency for subscribe,
confirm, and unsubscribe. Distinguish the expected paused-signup response from
an outage. Exclude email addresses, tokens, and token-bearing URLs from
telemetry. Document how to access the dashboards and any added monitoring cost.

## Email backend CI/CD

- [ ] Automatically deploy email backend changes when they merge into `main`.

The static website already deploys through Cloudflare Pages; this task covers
the Azure email backend. Reuse the working remote-build deployment and readiness
checks, keep credentials out of Git and logs, and document deployment and
recovery behavior. Do not silently enable signup during deployment.

## Code and documentation cleanup

- [ ] Clean up the codebase, keeping only the documentation and code we need.

Review obsolete or duplicated material, consolidate the necessary setup,
architecture, and recovery guidance, and update links and references. Preserve
working behavior, deployment/recovery commands, and relevant tests; do not remove
operational safeguards or subscriber data as part of cleanup.
