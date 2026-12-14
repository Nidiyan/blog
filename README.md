# blog

A dependency-free personal blog with Home, Posts, About, and a custom 404 page.
The complete site lives in `public/`: plain HTML and CSS with no build step or
external fonts. The optional subscription form uses JavaScript, Cloudflare
Turnstile, and an Azure Functions backend.

The shared editorial styling uses a warm paper palette, plum accents, responsive
post cards, and latest-post and subscription cards on the home page. The home
introduction pairs the original autumn-leaves photo with the title on desktop
and uses centered typography without the image on mobile. Subtle entrance
animations respect the visitor's reduced-motion preference.

Every page links to `public/favicon.svg`, a tilted, stencil-style smiley in the
site's brown and cream palette. Include the same icon link when adding pages.

## Preview and test

From the repository root, serve the site with Python 3:

```sh
python3 -m http.server 8080 --directory public
```

Open `http://localhost:8080`. To run site and subscription tests, use Node.js 22
or later and install the backend test dependencies first:

```sh
npm ci --prefix infra/email/app
npm test
```

## Creating posts with Copilot

Use the [`create-post` skill](.github/skills/create-post/SKILL.md) by asking
Copilot to create a post and supplying its title and complete content. You can
also supply a publication date and slug.

The skill creates the static page and updates the post listings while preserving
the supplied wording and formatting. It then lists grammar and punctuation
suggestions in numbered order, without applying them. Approve specific numbers
to make only those changes. If formatting was lost during pasting, the skill
asks for clarification rather than guessing. Creating a page does not deploy it.

## Hosting and routing

The site is hosted on Cloudflare Pages and served at
[nidiyan.com](https://nidiyan.com). Cloudflare manages DNS and HTTPS.
Pages' GitHub integration automatically deploys `public/` when changes reach
`main`; no website build step or GitHub Actions deployment workflow is needed.
Configure the Pages project with framework preset None, build command `exit 0`,
and build output directory `public`.

## Email subscriptions

The [Azure email setup guide](infra/email/README.md) includes a two-stage setup
script and an on-site signup form backed by a Function with email confirmation
and unsubscribe.
Setup is manual and signup defaults to disabled; merging does not deploy email
resources. Post announcements and delivery monitoring are follow-up work.
The subscription backend remains on Azure, independent of website hosting.
The current [Azure Monitor dashboard draft](infra/email/README.md#optional-azure-monitor-dashboard)
implements the email portion of the broader monitoring scope below.
Provisioning and backend deployment are manual.

See the [email architecture and cost design](arch-designs/email/README.md) for
the current flow, planned announcements, cost estimates, and operational tradeoffs.

## Monitoring and analytics

The target is one **Blog operations** overview with sections covering the whole
service: the Cloudflare-hosted website, Azure backend and dependencies,
subscriptions, deployments, and costs. Email is one section, not the scope of
the entire dashboard. This is the agreed analytics inventory; it does not mean
all sources are integrated or collecting data.

| Area | Analytics to show | Source and implementation status |
| --- | --- | --- |
| Website | Page views/top posts, aggregate referrers, HTTP errors, availability, and page performance | Cloudflare analytics and, where needed, privacy-reviewed browser performance data. Not integrated; available metrics depend on enabled Cloudflare products/plan. |
| Backend health | App reachability, external response time, and latest probe time | Target: one `/api/health` check every 15 minutes from one location. Not implemented yet; draft still probes the three email endpoints. A basic health response will not prove dependency health. |
| Function performance | Requests by endpoint/method, response statuses, errors, median/P95 handler duration, and trends | Privacy-safe custom request telemetry exists in the local draft for subscribe/confirm/unsubscribe. Expected paused-signup responses are separate from outages. Duration excludes telemetry publishing and is not end-to-end latency. |
| Azure resources | Azure-reported resource health; storage availability, transactions, errors, and latency; other resource metrics where supported | Draft queries Resource Health for the email resource group only. Broader resource scopes and storage metric panels remain to be integrated. Missing/unsupported health is not healthy. |
| Subscriptions | Daily active/confirmed, pending, unsubscribed, other, and total counts; separate signup, confirmation, and unsubscribe activity over a selectable range | Draft collector is daily at midnight UTC. Activity telemetry is separate from snapshots and is best-effort, not an audit log. Workbook freshness/text still need alignment with daily collection. |
| Email delivery | Send attempts, provider acceptance/failures, delivery reports, and bounces | Not integrated. Provider events are needed for delivery status; acceptance or a pending subscription does not prove inbox delivery. |
| Deployments | Latest website/backend deployment, deployed revision, success/failure, and age | Cloudflare Pages and backend deployment records. Not integrated; automated backend CI/CD is a separate task. |
| Cost and alerts | Azure spending by resource/service, monitoring usage, budget notifications, and active health/error alerts; Cloudflare costs separately where available | Draft has an Azure resource-group Cost Analysis link only. Cost charts, budgets, notifications, and cross-provider cost integration are not configured. Billing data is delayed. |

Use Azure-native health and metrics wherever available; add custom collection
only for missing application-specific signals. Cloudflare traffic and deployment
data are not automatically available in Azure Monitor: begin with linked
provider views and add supported integrations explicitly. The overview should
show each source's scope and last update, and distinguish missing/stale data
from zero activity or healthy status.

The low-cost target is one external health probe, real-request telemetry, and
daily subscriber counts. Resource Health is not an end-to-end test. Automatic
Function Application Insights tracing remains disabled pending token-URL privacy
review. The single probe would cost about $1.44 per 30 days at the previously
estimated $0.0005/scheduled execution, before other usage; verify current regional
pricing before deployment. This is not a total monitoring budget or spending cap.

Keep monitoring private and access-controlled. Do not collect email addresses,
subscriber identifiers, tokens, token-bearing URLs, request bodies, secrets, or
visitor-level identifiers. Review each new source's privacy settings, retention,
permissions, and added cost before enabling it. This session has not deployed
monitoring; the inventory above distinguishes the local draft from future work.
