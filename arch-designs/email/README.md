# Email subscriptions: architecture and cost

This design covers the Azure email backend and its connection to the Cloudflare
Pages website. For commands, use the [setup guide](../../infra/email/README.md)
and [recovery runbook](../../infra/email/RECOVERY.md).

## What exists today

| Component | Responsibility |
| --- | --- |
| Cloudflare Pages | Serve the static site and signup forms. Website deployment is independent of the backend. |
| Cloudflare Turnstile | Challenge visitors; the Function verifies the token and checks the `nidiyan.com` hostname. |
| Azure Function App | Run signup, confirmation, and unsubscribe on Linux classic Consumption with Node.js 22. This is not Flex Consumption. |
| Azure Storage | Hold the private `Subscribers` table and Function hosting/deployment data. The script provisions Standard LRS StorageV2. |
| Email Communication Services | Manage the verified sending domain and sender address. |
| Azure Communication Services | Send confirmation emails using the linked domain. It does not host a reply inbox. |
| Optional Azure Monitor Workbook and Log Analytics | Centralize private subscriber snapshots/activity, sanitized HTTP traffic/status/errors/latency, external endpoint availability, and Resource Health. Separate manual provisioning/deployment. |

The operator reported a working paused response after remote-build deployment.
End-to-end confirmation delivery and disaster recovery still need verification.
New-post announcements, delivery-event processing, automated backups, and
monitoring alerts are not implemented.
The [optional dashboard setup](../../infra/email/README.md#optional-azure-monitor-dashboard)
adds 30-day custom tables and a managed-identity ingestion rule. The daily
collector publishes status counts; separate request events record fixed endpoint
names, status, duration, and committed transitions, not addresses or token-bearing
URLs. Application Insights receives only fixed-URL external Standard test results;
automatic Function tracing stays disabled. Table-level RBAC still grants
the identity read access to the whole subscriber table. Dashboard viewers need
separate workspace access, not table access.

## Current email flow

```text
Visitor -> Cloudflare Pages signup form
        -> Turnstile challenge
        -> POST Azure Function /api/subscribe
           -> validate address and verify Turnstile server-side
           -> check subscription state, cooldown, and daily send budget
           -> write pending subscriber and token hashes to Table Storage
           -> send confirmation through Communication Services
Mailbox -> GET /api/confirm -> confirmation page
        -> explicit POST -> mark subscriber active
Mailbox -> GET /api/unsubscribe -> cancellation/unsubscribe page
        -> explicit POST -> mark subscriber unsubscribed
```

Confirmation links expire after 24 hours. An explicit button click prevents
ordinary email link-preview GETs from activating a subscription. Unsubscribe
also requires a button click in this implementation; one-click email headers
are future work.

The browser's Function endpoint and Turnstile site key are intentionally public.
The Turnstile secret and Azure connection strings stay in Function settings.
Subscriber addresses and token hashes are private; hashed row keys do not make
the table anonymous. Do not log addresses or token-bearing URLs.

New confirmation requests have a 15-minute per-address cooldown and a global
limit of 50 confirmation attempts per UTC day. Failed sends consume a slot.
`SIGNUP_ENABLED=false` stops new confirmation sends but leaves confirmation
and unsubscribe available. It does not stop every Azure charge.

## Planned post-announcement flow

This is a design, not an available feature:

```text
Published post -> authenticated manual campaign trigger -> dry run
               -> campaign ledger and queued deliveries
               -> recheck active status -> individual recipient emails
               -> delivery events -> delivery state and bounce suppression
```

Use stable post/subscriber identifiers to avoid ordinary reruns creating
duplicate campaigns. Reconcile uncertain provider outcomes instead of blindly
resending. Include unsubscribe links, check status immediately before sending,
and keep operator controls authenticated. Automatic sending should only follow
successful publication of a new post, not edits or deployment reruns.

## Cost model

Planning estimates in USD before tax, reviewed December 9, 2026. Actual charges
depend on region, agreement, subscription eligibility, message size, and usage.
Use Azure's pricing calculator and Cost Analysis for the selected subscription;
these figures are neither a quote nor a spending ceiling.

| Component | Cost driver |
| --- | --- |
| Communication Services Email | Published rate: $0.00025 per recipient-email plus $0.00012 per MB transferred. Confirmations count as well as future announcements. |
| Classic Consumption Functions | Execution count and GB-seconds. Eligible paid Consumption subscriptions have a shared monthly grant of 1 million requests and 400,000 GB-seconds across their Function apps. Do not assume credits or other subscription types qualify. |
| Storage | Stored tables, blobs, Function content files, deployment packages, and transactions. Storage is separately billed even within the Function execution grant. |
| Turnstile | The free plan supports this shared widget with unlimited challenges; no paid plan is required for the current design. |
| Optional monitoring and future operations | The opt-in dashboard adds daily full-partition Table reads, Function runs, per-request Log Analytics ingestion/retention/queries, and paid Standard availability tests (8,640 nominal executions per 30 days from one location, about $4.32 at $0.0005/execution, plus retries and other usage). Allow $5-$7/month for low-traffic monitoring, not a cap. Delivery events, queues, backups, and alerts remain future work. Automatic Function Application Insights tracing remains disabled. |

At an assumed **0.2 MB per email**:

```text
recipient-emails = confirmation emails + (active recipients x posts sent)
email cost = recipient-emails x ($0.00025 + 0.2 x $0.00012)
           = recipient-emails x $0.000274
```

Count retries or additional sends separately. The formula estimates sending
only; it excludes compute, storage, monitoring, taxes, and existing domain/site
costs.

| Example | Recipient-emails/month | Email cost only |
| --- | ---: | ---: |
| 100 signups, one confirmation each | 100 | $0.03 |
| 100 subscribers, four posts | 400 | $0.11 |
| 1,000 subscribers, four posts | 4,000 | $1.10 |
| 10,000 subscribers, four posts | 40,000 | $10.96 |

The post examples describe future announcement sending and exclude confirmations.
For a small signup-only deployment, use **$1-$5/month as an initial planning
allowance**, assuming low traffic, small storage, and an eligible unused
Function grant. This is not an observed bill, minimum charge, or guarantee.
At 50 attempts/day, a 31-day month permits at most 1,550 confirmation attempts:
roughly $0.42 of email sending at the assumed size, if every attempt sends.
That limit does not bound HTTP requests, execution time, or storage charges.

## Cost and reliability decisions

- Start with a resource-group budget, for example $5/month, and notifications at
  50%, 80%, and 100%. Budgets notify; they do not stop spending. The setup script
  does not create them.
- Review actual costs after the first few days and after introducing campaigns.
  Keep email content small and verify sending quotas before increasing volume.
- Retain backend send limits and pause controls. Turnstile and CORS are not an
  infrastructure spending cap; rejected requests may still incur execution costs.
- Keep classic Consumption for the current deployment; evaluate Flex separately
  rather than applying its different grants and rates to today's estimates.
- Save the working deployment method and settings. The remote build fixed the
  observed missing-dependency startup failure, but the normal script still uses
  local packaging; follow the runbook before alternating deployment methods.
- LRS replication is not a backup. Budget for private backups and rehearse
  restoring consent and unsubscribe state before promising a recovery time.
- Configure retention, deletion, a monitored reply address, and privacy notices
  before broad launch. Opening signup does not implement post announcements.

## Pricing references

- [Communication Services Email pricing](https://azure.microsoft.com/en-us/pricing/details/communication-services/)
- [Functions pricing and grant eligibility](https://azure.microsoft.com/en-us/pricing/details/functions/)
- [Table Storage pricing](https://azure.microsoft.com/en-us/pricing/details/storage/tables/)
- [Blob Storage pricing](https://azure.microsoft.com/en-us/pricing/details/storage/blobs/)
- [Azure Files pricing](https://azure.microsoft.com/en-us/pricing/details/storage/files/)
- [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)
