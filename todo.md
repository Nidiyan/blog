# TODO

Pick a task below and keep its implementation in a focused pull request.
Update its checkbox when complete. Start with the [email setup guide](infra/email/README.md),
[recovery runbook](infra/email/RECOVERY.md), and
[architecture and cost design](arch-designs/email/README.md).

## Email dashboards

- [ ] Add dashboards for email-related resources, functions, and endpoints.

Show current active/confirmed subscriptions, pending subscriptions, and
unsubscribed records. Separately show signup, confirmation, and unsubscribe
activity over a selectable time range; current record counts are not a
historical event log.

Include resource and Function health, endpoint availability, traffic per
function/endpoint, response status codes, errors, and latency for subscribe,
confirm, and unsubscribe. Distinguish the expected paused-signup response from
an outage. Exclude email addresses, tokens, and token-bearing URLs from
telemetry. Document how to access the dashboards and any added monitoring cost.

## Email signup scalability

- [ ] Design scalable email signup handling to replace the fixed 50 confirmation
  attempts per day cap.

Handle signup bursts, provider quotas, and reliable retries without unnecessarily
rejecting legitimate subscribers. Review database contention and request latency,
and retain abuse and cost controls appropriate to the expected signup volume.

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
