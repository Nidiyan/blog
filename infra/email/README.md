# Azure email subscriptions: setup plan

Status: an initial setup script and subscription Function are implemented.
Nothing is deployed by committing or merging this folder. This branch includes
a disabled-by-default, comparison-only timer POC, not a production recommendation.
The detailed plan below also includes future delivery features not yet implemented.

## Folder map and recovery

For the implemented flow, planned announcements, and cost model, see the
[email architecture design](../../arch-designs/email/README.md).

| Path | Responsibility |
| --- | --- |
| `setup.sh` | Resource creation, verification, deployment, code-only redeployment, enable/pause. |
| `config.example.sh` | Non-secret deployment settings to copy and fill in outside the checkout. |
| `app/` | Function source, pinned dependency lockfile, runtime configuration, and tests. |
| `app/src/presentation.js` | Styled confirmation email (HTML and plain text) and confirmation/unsubscribe/result pages. Uses inline email styling and a shared smiley image hosted on the blog, with no tracking identifiers. |
| `../../public/` | Website signup forms and generated public endpoint/site-key configuration. |
| [RUNBOOK.md](RUNBOOK.md) | Plain-language service flow, safe checks, controlled tests, pause/reopen, and symptom-based triage. |
| [RECOVERY.md](RECOVERY.md) | Incident triage, code rollback, rebuilding resources, and data-loss limitations. |

The standalone signup page lives in `public/subscribe.html`, with scoped styling
in `public/styles.css`; Home and About have their own inline forms. All three
use `public/subscribe.js`. Website changes publish through Cloudflare Pages.
Email templates and confirmation/unsubscribe pages live in
`app/src/presentation.js` and require `setup.sh redeploy` on Azure after merging;
redeploy leaves signup paused. The email includes both HTML and plain text,
and opening a valid confirmation link activates signup immediately.
Cancellation/unsubscribe still requires a button press on the linked page.

**Rebuilding infrastructure is not restoring subscribers.** This repository does
not yet configure table backups or a data-restore command; private backups and a
recovery rehearsal are required before promising quick disaster recovery.

## Launch checklist

For routine testing and diagnosis, start with the
[testing and operations runbook](RUNBOOK.md). It explains what each component
does, the expected HTTP responses and subscriber states, and which checks do not
prove email delivery.

**Ready in code:** resource setup script, on-site signup forms, bot verification,
confirmation emails, explicit opt-in, unsubscribe, and confirmation-send limits.
Local tests use mocked Azure services; they do not prove cloud provisioning or
email delivery works.

**Not ready for a complete new-post subscription service:** the timer sender
is only a disabled comparison POC and has not been deployed. Enabling signup
alone collects confirmed subscribers but does not notify them when posts publish.
Keep public signup disabled until the intended launch scope is ready.

### Azure setup and verification (operator)

- [ ] Choose the subscription, credit eligibility, region, unique resource prefix,
  email data location, and budget. Use a dedicated email resource group.
- [ ] Sign in with an identity allowed to create the resources and read their
  keys. Do not copy connection strings into GitHub or browser configuration.
- [ ] Ensure `Microsoft.Communication`, `Microsoft.Storage`, and `Microsoft.Web`
  resource providers are registered in the subscription. An administrator may
  need to register them if the deploying identity cannot.
- [ ] Run `bash infra/email/setup.sh create` with the variables below.
- [ ] Add the returned Cloudflare DNS records, verify Domain/SPF/DKIM/DKIM2 in
  Azure with `bash infra/email/setup.sh verify`, and configure DMARC without
  replacing unrelated domain records.
- [ ] Create a Turnstile widget permitting `nidiyan.com` and `www.nidiyan.com` and obtain its public/secret keys.
- [ ] Run `bash infra/email/setup.sh deploy`. Check the disabled-signup readiness
  probe succeeds. An operator deployment reached Azure but failed readiness with
  a missing `@azure/functions` dependency; a subsequent remote build produced
  the expected paused response. See the recovery runbook. Successful end-to-end
  email operation has not yet been confirmed.
- [ ] Publish the generated `public/subscription-config.js` through the website
  deployment. Only the endpoint and public Turnstile site key belong there.
- [ ] During a controlled test, temporarily enable signup and use an operator's
  address. Verify all three forms, receipt of the confirmation email, one-click
  confirmation, duplicate signup, expired links, cancellation, and unsubscribe.
  Pause signup again until public launch is approved.
- [ ] Check sender authentication in the received email headers and delivery
  status in Azure; an accepted send operation does not prove inbox delivery.
- [ ] Configure cost/failure alerts, review storage/configuration access, and
  define privacy, pending-record cleanup, and deletion procedures before launch.

Monitoring, subscriber-count dashboards, mail-domain checks, and disposable-email
blocking have been discussed but are **not implemented** by this script.
Existing address validation checks syntax; confirmation verifies mailbox access.

### Timer comparison POC

**CI/CD remains the recommendation.** This alternative is isolated in the
`poc/post-announcements-poller` worktree and deliberately has no GitHub Actions
announcement workflow. Do not enable both approaches against production.

`app/src/index.js` registers `postPoller`, a monitored Azure timer scheduled
every ten minutes, without startup execution. `app/src/post-poller.js` fetches
the live `https://nidiyan.com/sitemap.xml`, selects canonical post URLs, and
compares them with a private Table Storage discovery cursor. The **first enabled
run only baselines existing posts**, even if active subscribers exist. Subsequent
runs fetch newly discovered live pages, validate their metadata/canonical URL,
and send individual HTML/plain-text emails with unsubscribe links.

The same sender implementation as the CI alternative uses a private
`post-<hash of canonical URL>` campaign partition and subscriber-hash delivery
rows in `Subscribers`. It freezes the active-recipient cutoff, claims each
delivery before calling ACS, rechecks consent, and never automatically resends
an accepted, skipped, or uncertain claimed delivery. Each post accepts at most
100 emails per run; the next timer run can continue unclaimed recipients.
Provider acceptance is not proof of inbox delivery.

The `post-poller/cursor` row stores only public URLs. It advances only after all
newly discovered campaigns complete. A cursor-write failure can rediscover a post,
but the shared send ledger prevents ordinary duplicates. Deleted URLs remain
known so their reappearance does not resend them. A failed/uncertain provider
request leaves a `sending` claim and requires private operator reconciliation
against ACS, not a blind retry. Never reset the production cursor or delete
campaign claims merely to force sending.

Deploy this branch's Function code only to an isolated test Function/account.
Use the existing `AzureWebJobsStorage`, `EMAIL_CONNECTION_STRING`, `EMAIL_SENDER`,
and HTTPS-origin `PUBLIC_BASE_URL` settings, with an operator-only subscriber list.
The updated unsubscribe handler must be deployed with the sender: it accepts
HMAC tokens derived from the existing private unsubscribe hash, without rotating
or invalidating old confirmation/cancellation links.

`POST_POLLER_ENABLED` must be exactly `true` to poll/send; it defaults to disabled.
For a deployed test app, also set `AzureWebJobs.postPoller.Disabled=true` until
ready, then set it to `false` alongside the enable flag. The application flag
alone prevents network/sending work but does not prevent timer invocations.
Neither flag is managed by the setup script. `SIGNUP_ENABLED=false` only pauses
signup, not the timer. Disable/cancel processing before changing credentials,
and reconcile any in-flight delivery claim.

**Why this is not recommended:** notification delay is up to the polling interval
under normal operation and can be longer after failures; there are up to 144
timer invocations and sitemap requests per day even with no new post; discoveries
depend on sitemap completeness/freshness rather than an explicit publication
event; first activation deliberately skips posts published before the baseline;
and uncertain sends repeatedly fail until reconciled. Missing the baseline row
after data loss must not be treated as a normal reset. The POC stores the growing
URL list in one Table property, so it must be redesigned before it approaches
Azure's property-size limit. There are no bounce handlers, monitoring alerts,
or backups. Prefer the post-folder-only CI workflow for this repository; a
deployment-success webhook could be a future event-driven alternative.

No Azure resources, production settings, or subscriber data are changed by
building this POC locally.

### Production announcements (follow-up work)

- [ ] Add an authenticated, manually triggered campaign flow with a dry run.
- [ ] Send only to active subscribers, include working unsubscribe links, and
  check subscription status immediately before sending.
- [ ] Persist campaign/delivery state, handle uncertain send outcomes and retries,
  respect provider quotas, and prevent ordinary reruns from duplicating mail.
- [ ] Process delivery reports and permanently suppress invalid recipients.
- [ ] Test an operator-only announcement end to end before opening public signup.
- [ ] Optionally automate campaigns after successful website deployment; do not
  announce edits, styling changes, or the pre-existing post archive.

Changes merged to `main` deploy the static website through Cloudflare Pages, but
does **not** create email resources or deploy the subscription backend.
The checked-in site configuration contains only the public endpoint and Turnstile
site key. Regenerate it when the Function hostname or widget changes; publishing
it does not enable backend signup.

## Quick start: create the service and deploy signup

The setup has eight commands. Only DNS changes, Turnstile setup, and publishing
the public configuration require switching to another service or workflow.

| Command | Result |
| --- | --- |
| `bash infra/email/setup.sh create` | Create the email resources and display DNS records. |
| `bash infra/email/setup.sh verify` | Start outstanding DNS checks and report all four statuses. Rerun after propagation if needed. |
| `bash infra/email/setup.sh deploy` | Require verified DNS, deploy storage and Functions, check readiness, and generate public site configuration. Signup stays off. |
| `bash infra/email/setup.sh redeploy` | Replace code on an existing Function without recreating infrastructure or requiring the Turnstile secret. Signup stays off. |
| `bash infra/email/setup.sh config` | Generate public website configuration from the existing Function hostname and exported public Turnstile site key. No deployment or Azure settings changes. |
| `bash infra/email/setup.sh cors` | Repair Azure's allowed origins for both `nidiyan.com` and `www.nidiyan.com`, without redeployment or enabling signup. |
| `bash infra/email/setup.sh enable` | Enable signup for testing or approved launch, after publishing site configuration. |
| `bash infra/email/setup.sh pause` | Disable signup without deleting subscribers; confirmation and unsubscribe remain available. |

Run from the repository root in Azure Cloud Shell (Bash), or install Azure CLI,
Node.js 22 and zip locally. Azure installs application dependencies from the
lockfile during a source-only remote build. Sign in with `az login` first. The operator
needs permission to create resources in the selected subscription.
Use a checkout of `main` or a recorded known-good revision.
Run `node --version` to confirm Node.js 22
or later. Cloud Shell may not have the required Node.js version by default.
Do not run the script with shell tracing (`bash -x`), which can expose keys.

On macOS, start a Bash session with `bash` before pasting these commands, then
load your saved configuration in that session. The default interactive zsh can
report `command not found: #` for pasted comment lines, and its `read -p`
behavior differs from Bash. Alternatively, `setopt interactivecomments` enables
comments in zsh, but the secret-reading examples below still require Bash.

```sh
export AZURE_SUBSCRIPTION_ID="your-subscription-id"
export RESOURCE_GROUP="blog-email"
export LOCATION="eastus"
export EMAIL_DATA_LOCATION="United States"
export NAME="youruniqueprefix"
export DOMAIN="blog.nidiyan.com"
```

For reuse and recovery, copy `infra/email/config.example.sh` to an operator
location outside this checkout, fill in actual non-secret settings, and
`source /absolute/path/to/email-config.sh` instead of retyping them.

`NAME` must be 3-16 lowercase alphanumeric characters starting with a letter;
it forms globally unique storage and Function names. Use a new dedicated group.
This script does not configure Cloudflare Pages website hosting.
Keep this shell open for both stages. If you start a new shell, export the same
six variables again before running any stage; do not change `NAME` or the domain
between stages. `DOMAIN` defaults to `updates.nidiyan.com` for compatibility;
the example explicitly selects your preferred `blog.nidiyan.com`.

Check provider registration in the selected subscription:

```sh
az account set --subscription "$AZURE_SUBSCRIPTION_ID"
az provider show --namespace Microsoft.Communication --query registrationState -o tsv
az provider show --namespace Microsoft.Storage --query registrationState -o tsv
az provider show --namespace Microsoft.Web --query registrationState -o tsv
```

If any is not `Registered`, have an authorized operator run
`az provider register --namespace <provider-name> --wait`, then retry.
The script checks these states before provisioning, so missing registration
fails with an actionable message instead of partway through resource creation.

Create the email resources and print the DNS records:

```sh
bash infra/email/setup.sh create
```

Add the displayed ownership/SPF/DKIM records in Cloudflare (CNAMEs DNS-only).
In the Email Communication Services domain page, verify Domain, SPF, DKIM and
DKIM2. Configure DMARC for the sending subdomain as well.
Find the records and verification controls in Azure Portal: open
`<NAME>-email`, select **Provision domains**, then `blog.nidiyan.com`
(or your configured domain). Copy Azure's exact record names and values;
DNS propagation can take time. Do not proceed until all four statuses show
verified. The Communication Services resource is separate: `<NAME>-acs`.

After adding the DNS records:

```sh
bash infra/email/setup.sh verify
```

This starts checks that are neither verified nor already in progress, then
prints all statuses. A nonzero exit means verification is not complete:
wait for propagation, check the records, and rerun `verify`. `deploy` refuses
to continue until all checks pass.

Create a Cloudflare Turnstile widget that permits both `nidiyan.com` and
`www.nidiyan.com`. Use the same widget/site key on all forms. Set its keys without committing them
or putting the secret in shell history:

```sh
export TURNSTILE_SITE_KEY="your-public-site-key"
read -rs -p "Turnstile secret: " TURNSTILE_SECRET_KEY; echo
export TURNSTILE_SECRET_KEY
bash infra/email/setup.sh deploy
unset TURNSTILE_SECRET_KEY
```

The **site key** is public and goes into the generated website configuration.
The **secret key** stays in Azure Function settings. A readiness failure is not
proof that either key is invalid: the paused readiness request does not validate
a Turnstile challenge. Do not rotate keys to troubleshoot a missing Function route.

The second stage refuses to proceed unless all four DNS checks are verified.
It creates a separate LRS storage account, Subscribers table, and a Linux
Consumption Function App with Node.js 22, then deploys the Function package.
This initial script uses classic Consumption rather than the proposed Flex
plan to keep deployment small. Check regional availability before running it.
Resources incur Azure charges; the script never deletes them.

The script generates `public/subscription-config.js` with the public Function
URL and Turnstile site key only. Commit/publish that file through the normal
website deployment. No credentials belong in that file.
If the PR is still open, push the generated configuration to the PR branch and
merge when ready; the production Pages deployment runs when changes reach `main`.
Do not edit `subscribe.js` or paste an Azure access key into the site.

During `deploy`, configuration is generated only **after** readiness succeeds. If the
script says `Function did not become ready`, keep signup disabled and follow
[the startup and deployment checks](RECOVERY.md#diagnosing-a-404-or-failed-readiness-check).
After an out-of-band recovery, the runbook also explains how to generate the
public configuration without rerunning infrastructure provisioning.

If the backend is already deployed, load your saved `AZURE_SUBSCRIPTION_ID`,
`RESOURCE_GROUP`, and `NAME`, and export `TURNSTILE_SITE_KEY`. Then run:

```sh
bash infra/email/setup.sh config
```

This needs Azure CLI access and Node.js 22 or later, but no Turnstile secret,
region settings, npm install, or deployment. It writes
`public/subscription-config.js` from any working directory using the script's
location. It does not check backend readiness or validate the key with
Cloudflare; verify the paused response and matching widget before enabling.
Publish the generated file through the normal website workflow.

Signup defaults to **disabled**, including on redeploy. After publishing the
site configuration and configuring the Turnstile hostname, enable it explicitly:

```sh
bash infra/email/setup.sh enable
```

Run `bash infra/email/setup.sh pause` after the controlled test or whenever
signup needs to stop. Neither command needs the Turnstile secret.

Use the compact inline signup forms on `https://nidiyan.com/`, beside the latest
post below the introduction (stacked on mobile),
or in About's "Say hello" section, or visit `https://nidiyan.com/subscribe.html`.
All forms use the same signup
script and configuration without redirecting users on submission.
The Function permits cross-origin requests from
`https://nidiyan.com` and `https://www.nidiyan.com` and validates both Turnstile
hostnames server-side. `deploy`, `redeploy`, and `enable` apply these CORS origins
automatically. Never use wildcard CORS to troubleshoot.
Users enter
their address and confirm it by opening the emailed link, with no second button.
Email security scanners or link previews that fetch the link can also activate
signup; one-click confirmation intentionally accepts this tradeoff.
The confirmation email also includes a cancellation/unsubscribe link.
Confirmation and cancellation pages are served by the Function.
The `pause` command sets `SIGNUP_ENABLED=false`.

The initial implementation caps confirmation attempts at 50 per UTC day across
the app, with a 15-minute per-address cooldown and server-verified Turnstile.
Failed sends consume a slot; users must wait for the cooldown before retrying.
Failures return an explicit error and log only error code/status, not addresses.
The daily counter is conservative under concurrent requests.

**Initial-version limitations:** announcement sending is only a disabled timer
POC; delivery-event processing, automatic pending-record cleanup, and monitoring
alerts are not implemented yet.
Unconfirmed records and unsubscribe records currently remain until an operator
removes them. Establish retention and privacy policies before broad rollout.
The script uses Azure-managed connection strings in Function settings, not
managed identity yet; restrict access to configuration and rotate keys as needed.
Application Insights is disabled initially to avoid storing token-bearing URLs.
Use Function log streaming for initial troubleshooting. Do not enable request
URL logging without redacting subscription tokens.

Local checks: `cd infra/email/app && npm ci && npm test`.

Cloudflare Pages deploys `public/` through its GitHub integration when changes
reach `main`. There is no Azure website deployment workflow. The subscription
Function is deployed separately with this folder's setup script; switching
website hosting does not deploy or remove the Azure email resources.

## Full target architecture (follow-up work)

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
   Keep this separate from Cloudflare Pages website deployments.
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

No Front Door is required: the site's signup form calls the
Function App's HTTPS hostname, with CORS restricted to the site's actual origins.
CORS is not authentication or abuse protection.

## Application behavior to build

- `POST /subscribe`: validate input, verify a bot challenge server-side, apply
  per-address and per-source cooldowns and global send limits, and return a
  generic response that does not reveal whether an address is subscribed.
  Store a pending subscription and send a short-lived confirmation link.
- Confirmation: store only a hash of the random confirmation token; opening
  the valid link activates signup immediately, including link-preview GETs.
  Only confirmed addresses receive announcements. Record consent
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

## Estimated costs and controls

### Simple signup-only estimate

The current flow sends one confirmation email for each eligible new signup.
Confirmation link opens and unsubscribe button clicks do not send another email. Active
duplicates and requests inside the cooldown do not send one either.

Using the published email rates below and a conservative **0.2 MB per message**:

`email cost = messages sent x ($0.00025 + 0.2 x $0.00012)`

| Confirmation emails per month | Email cost only |
| ---: | ---: |
| 100 | $0.03 |
| 500 | $0.14 |
| 1,000 | $0.27 |
| 1,550 | $0.42 |

For the whole small signup service, plan **$1-$5/month**, assuming low traffic,
small storage, and an available eligible Functions free grant. This is not a
guaranteed maximum: storage/requests and future monitoring are additional.
Azure credits can offset eligible charges; they do not change the underlying
rates. Verify your subscription's eligibility and actual bill in Cost Analysis.
Pausing stops new confirmation sends, not all infrastructure charges.

### Where subscriber data and emails live

- **Subscriber addresses:** private Azure Table Storage in the `Subscribers`
  table (`${NAME}store`). Records include the email, pending/active/unsubscribed
  status, consent timestamps, and token hashes. The address is stored as a
  readable field; the hashed row key is not encryption. Only authorized
  operators/runtime should have table access. Unsubscribe marks a record; it
  does not delete it.
- **Message templates:** code in `app/src/presentation.js`, deployed to the
  Function. The app generates each message when sending; it does not maintain a
  sent-mail inbox or archive message bodies in the subscriber table.
- **Delivered messages:** recipients' mailbox providers store their copies.
  Azure Communication Services processes delivery and can retain service data
  under its own policies; do not assume this application controls provider
  retention. Raw confirmation/unsubscribe tokens are carried in the email,
  while only their hashes are stored in the subscriber record.
- **Future dashboards:** not implemented. Prefer private, aggregate metrics
  (subscriber states, signup/error counts, sends/delivery, and cost). Delivery
  metrics need provider events; a successful send API result or pending row
  cannot establish inbox delivery. Subscriber-state counts need authorized
  storage access or an aggregate collector; they are not automatically
  available as built-in Function metrics. Logs, alerts, and collectors may add
  costs and must exclude addresses and token-bearing URLs.

### Detailed assumptions and future sending

The current script creates **classic Consumption**, not Premium, Dedicated, or
Flex hosting. There is no dedicated database server, additional Front Door,
or paid Turnstile plan. The existing website/domain bill is separate.
Estimates below are USD before tax, checked December 9, 2026; regional rates,
subscription offers, and credit eligibility must be checked before deployment.

| Component | How it is charged |
| --- | --- |
| Communication Services Email | Published rate: $0.00025 per recipient-email plus $0.00012 per MB transferred. Confirmation emails count too. |
| Classic Consumption Functions | Eligible paid Consumption subscriptions receive a shared monthly grant of 1 million executions and 400,000 GB-seconds; a small signup app is likely within it if other apps have not consumed it. Do not assume credit subscriptions qualify. |
| Storage | Metered tables, deployment/host blobs, Function content files, and transactions. Subscriber records are small, but the Function's storage is not free just because execution is within a grant. |
| Cloudflare Turnstile | Free plan is sufficient for the single widget used by all three forms. |
| Monitoring | Application Insights is disabled by this script. Future logs, alerts, and delivery-event processing may add charges. |

For planning, reserve **$1-$5 per month for a small signup-only deployment**
with low traffic, small storage use, and an eligible unused Function grant.
This is a budget estimate, not a quoted minimum or guaranteed ceiling.
Confirm it in Cost Analysis after deploying; resource creation alone does not
reveal all runtime storage transactions.

At 0.2 MB per email, each recipient-email costs approximately $0.000274:

| Example | Recipient-emails/month | Email sending cost only |
| --- | ---: | ---: |
| 100 new signups, one confirmation each | 100 | $0.03 |
| 100 subscribers, four posts | 400 | $0.11 |
| 1,000 subscribers, four posts | 4,000 | $1.10 |
| 10,000 subscribers, four posts | 40,000 | $10.96 |

The post examples describe future announcement sending, which is not yet
implemented, and exclude confirmations, compute, storage, and other services.
The current 50-confirmation-attempts/day guard allows at most 1,550 attempts in
a 31-day month: about $0.42 in email charges at the assumed message size.
That guard does not cap requests, Function execution, storage, or future
announcement costs.

In Azure Portal, use **Cost Management > Budgets** at the email resource-group
scope to set a monthly budget (for example $5) and notifications at 50%, 80%,
and 100%. The script does not create this budget. Review actual costs after
the first few days and after adding announcement sending.

Budget alerts are notifications, not a spending cap. Application send limits
and a pause switch limit email exposure but do not cap the entire Azure bill.
Check initial sending quotas before choosing worker throughput; request a
quota increase if required.
`SIGNUP_ENABLED=false` pauses confirmation sends but does not stop all storage
or request charges. Verify that your particular Azure credits cover every
selected service; credits offset eligible charges rather than changing rates.

Pricing sources:
[Email](https://azure.microsoft.com/en-us/pricing/details/communication-services/),
[Functions](https://azure.microsoft.com/en-us/pricing/details/functions/),
[Storage tables](https://azure.microsoft.com/en-us/pricing/details/storage/tables/),
[Turnstile](https://developers.cloudflare.com/turnstile/plans/).

## Microsoft references

- [Custom domain verification](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/email/add-custom-verified-domains)
- [Sender addresses](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/email/add-multiple-senders)
- [Email JavaScript SDK and Entra credentials](https://learn.microsoft.com/en-us/javascript/api/overview/azure/communication-email-readme?view=azure-node-latest)
- [Flex Consumption hosting](https://learn.microsoft.com/en-us/azure/azure-functions/flex-consumption-plan)
- [Email delivery events](https://learn.microsoft.com/en-us/azure/event-grid/communication-services-email-events)
- [Sender reputation and suppression](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email/sender-reputation-managed-suppression-list)
- [Email quota increases](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email/email-quota-increase)
- [Communication Services pricing](https://azure.microsoft.com/en-us/pricing/details/communication-services/)
