# Azure email subscriptions: setup plan

Status: proposal only. This folder does not yet provision resources, deploy
Functions, collect subscribers, or send email.

The existing `.github/workflows/deploy.yml` uploads `public/` to the existing
`nidsblog` account. There is no checked-in provisioning for that account, its
permissions, or Azure Front Door. Reproducing the website infrastructure is
separate work; email subscriptions do not require changing it.

## Proposed resources

Use a dedicated resource group for email so permissions, costs, and eventual
cleanup are separate from the live website.

| Resource | Purpose |
| --- | --- |
| Email Communication Services | Own the verified sending domain and sender address. |
| Azure Communication Services | Send email through the Email SDK, linked to the verified domain. |
| Standard LRS StorageV2 account | Private subscriber/delivery tables, work queues, and Function storage/deployment blobs. Not a static website. |
| Function App on Flex Consumption | Signup, confirmation, unsubscribe, announcement preparation, queue processing, and delivery-event handling. No always-ready instances initially. |
| Managed identity and scoped role assignments | Let Functions access storage and send email without embedding credentials. |
| Event Grid subscription | Route email delivery reports to a Function for permanent-bounce suppression and delivery tracking. |
| Monitoring and budget alerts | Detect failures, poison messages, and unexpected spending; cap log retention and ingestion. |

Use a supported Node.js runtime for the Functions; the public site can remain
plain HTML and CSS. Select a Flex-supported region and compatible email data
location before provisioning. Email data location is not the same setting as
the Function/Storage Azure region.

## Decisions and access needed before deployment

- Azure subscription and confirmation that its credits cover these services.
- Resource group name, Azure region, and email data location.
- Sending domain: proposed `updates.nidiyan.com`.
- Sender: proposed `posts@updates.nidiyan.com`, with a real, monitored Reply-To
  mailbox chosen separately. Communication Services does not host an inbox.
- Access to add Cloudflare DNS records.
- An Azure operator able to create resources and assign roles. Contributor
  alone cannot create role assignments.
- An approved GitHub deployment identity/environment for the email resources.
  Do not assume the website identity currently has these permissions.
- Initial subscriber/send-volume estimate, budget threshold, and an operator
  destination for failure alerts.

Keep actual subscriber addresses, confirmation tokens, credentials, and
deployment outputs containing sensitive values out of Git.

## Provisioning sequence

1. Add resource-group-scoped Bicep templates and example non-secret parameters
   here. Preview them with `az deployment group what-if` before deployment.
   Keep this separate from the existing website deployment workflow.
2. Create the email resources and customer-managed domain with engagement
   tracking disabled. Use matching supported email data locations.
3. Copy the domain-specific ownership, SPF, and DKIM records Azure provides
   into Cloudflare. DKIM CNAMEs must be DNS-only, not proxied. Do not overwrite
   existing SPF records or publish multiple SPF records at the same name.
   Configure DMARC for the sending domain and verify alignment.
4. Initiate domain/SPF/DKIM verification and wait for success. Link the verified
   domain to Communication Services, then register the sender username.
   Domain linking must be a second deployment stage because DNS verification
   cannot finish in the first template deployment.
5. Create storage tables/queues, Functions hosting/deployment storage, the
   managed identity, scoped role assignments, and delivery-event routing.
   Use Entra authentication for storage and the Email SDK; confirm the exact
   email send/status permissions with a test before enabling public signup.
   Runtime identities must not receive subscription-wide Contributor/Owner.
6. Deploy Function code through a separate OIDC-authenticated GitHub workflow.
   Grant its identity only the deployment/storage access it needs. Keep public
   signup and announcement sending disabled until the checks below pass.

No Front Door change is required initially: the site can call the Function
App's HTTPS hostname, with CORS restricted to the site's actual origins.
CORS is not authentication or abuse protection.

## Application behavior to build

- `POST /subscribe`: validate input, verify a bot challenge server-side, apply
  per-address and per-source cooldowns and global send limits, and return a
  generic response that does not reveal whether an address is subscribed.
  Store a pending subscription and send a short-lived confirmation link.
- Confirmation: store only a hash of the random confirmation token; require
  an explicit confirmation action rather than activating on a link-preview
  GET request. Only confirmed addresses receive announcements. Record consent
  time and the consent-text version.
- Unsubscribe: include a tokenized link in every announcement and support
  one-click unsubscribe headers/POST semantics. Never require login. Check
  active status immediately before sending, not just when creating the queue.
- Subscriber storage: retain email, status, consent metadata, and token hashes
  privately. Define pending-record expiry, deletion, and minimal suppression
  retention before launch. Do not log addresses or tokens.
- Sending: create one delivery record per stable post ID and subscriber ID.
  Queue individual messages so recipients never see other subscribers.
  Use atomic claims/conditional updates to prevent concurrent sends.
- Retries: respect the actual Communication Services quota, retry transient
  failures with backoff, and alert on poison messages. Track the provider
  operation ID and reconcile unknown send outcomes rather than blindly
  resending after a timeout. Do not promise exactly-once email delivery.
- Delivery reports: process Event Grid events idempotently; distinguish API
  acceptance from delivery, and persist suppression for permanent bounces.
  Azure's temporary suppression is not a replacement for list hygiene.

Do not treat Function keys in browser code as secrets. Protect operator-only
announcement operations with Entra authentication, not CORS. If a third-party
bot challenge is used, document it in the site's privacy notice.

## Publishing integration

Start with an authenticated, manually dispatched workflow accepting a stable
post ID. The backend must resolve that ID against the published post manifest,
not accept arbitrary email bodies or URLs. A dry run should report counts and
the post URL without sending or exposing subscriber addresses.

Later, automatically enqueue only newly published post IDs after the existing
site deployment succeeds and the post is reachable. Bootstrap existing posts
as already published so the first run does not announce the archive. Edits,
CSS changes, and workflow reruns must not create new campaigns.

Keep a campaign ledger in Table Storage rather than relying solely on git
diffs, which do not cover missed deployments or workflow retries reliably.
Enforce a global sending pause and per-campaign cap in the backend.

## Rollout checks

1. Send only to an explicit operator allowlist; verify sender authentication,
   plain-text/HTML content, Reply-To, and delivery reports.
2. Exercise pending signup, expired/reused confirmation tokens, duplicate
   signup, unsubscribe, and suppression without disclosing list membership.
3. Simulate throttling, duplicate queue events, send timeouts, worker crashes,
   and poison messages; confirm alerts and no blind resend on unknown outcomes.
4. Confirm an unsubscribed address is skipped even if its message is queued.
5. Run a dry-run campaign, then one real allowlisted campaign. Verify that
   rerunning it, editing the post, and publishing a styling change do not
   produce another announcement.
6. Enable public signup only after abuse controls, privacy/consent text, and
   operational alerts are ready. Enable automatic announcements separately.

## Cost controls

Use on-demand Flex Consumption without always-ready instances, LRS storage,
small messages, and bounded monitoring retention/ingestion. Check current
regional pricing and subscription eligibility before deployment. Email is
metered per recipient and data volume; confirmations also count.

Budget alerts are notifications, not a spending cap. Application send limits
and a pause switch limit email exposure but do not cap the entire Azure bill.
Check initial sending quotas before choosing worker throughput; request a
quota increase if required.

## Microsoft references

- [Custom domain verification](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/email/add-custom-verified-domains)
- [Sender addresses](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/email/add-multiple-senders)
- [Email JavaScript SDK and Entra credentials](https://learn.microsoft.com/en-us/javascript/api/overview/azure/communication-email-readme?view=azure-node-latest)
- [Flex Consumption hosting](https://learn.microsoft.com/en-us/azure/azure-functions/flex-consumption-plan)
- [Email delivery events](https://learn.microsoft.com/en-us/azure/event-grid/communication-services-email-events)
- [Sender reputation and suppression](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email/sender-reputation-managed-suppression-list)
- [Email quota increases](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email/email-quota-increase)
- [Communication Services pricing](https://azure.microsoft.com/en-us/pricing/details/communication-services/)
