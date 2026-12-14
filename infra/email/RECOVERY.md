# Subscription recovery

For the service flow, controlled end-to-end tests, and routine pause/reopen,
start with [RUNBOOK.md](RUNBOOK.md). This guide focuses on incident recovery.

## Website signup troubleshooting

Diagnose the browser and backend separately. Enabling Azure signup does not
enable the website field by itself: the field is enabled after public
configuration and the Turnstile script load. Visiting the page does not query
the backend for the signup switch.

Turnstile stays hidden until **Subscribe** is pressed. Submission starts the bot
check; the browser sends the signup request only after verification succeeds.
An empty bot-check area before submitting is expected, not a loading failure.

| Symptom | Check and next action |
| --- | --- |
| Email field disabled, `Subscriptions are not open yet` | Open `/subscription-config.js` on the actual site hostname. Verify a nonempty endpoint and public site key, and the latest successful Cloudflare Pages deployment. Regenerate with `setup.sh config` and publish if necessary. |
| Published config is correct but browser shows old values | Hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on Mac Chrome/Firefox), or test a private window. Check Pages deployment/cache before changing Azure. |
| Bot protection does not load | Inspect browser Console/Network for blocked `challenges.cloudflare.com` requests. Try without blockers; verify the public site key and widget's permitted hostnames. |
| `Could not reach the subscription service` | The browser fetch failed or timed out; it does not prove an Azure application error. Inspect Console/Network for CORS, DNS/TLS, blocked requests, or a timeout. |
| Console reports CORS from `https://www.nidiyan.com` | Run `bash infra/email/setup.sh cors`. Ensure the deployed backend includes the two-hostname Turnstile check and the widget permits both hostnames. |
| Request returns HTTP 400 | Check input and Turnstile validation; a valid challenge for an unrelated hostname is intentionally rejected. If CORS is broken, repair it first so the browser can read the response. |
| HTTP 503 | Check whether signup is paused; otherwise inspect sanitized Function errors and credentials/storage. A successful readiness probe does not prove email delivery. |

For the `www` fix on an existing deployment, update to the code containing this
fix, load your saved configuration, and run:

```sh
bash infra/email/setup.sh cors
bash infra/email/setup.sh redeploy
```

`redeploy` updates backend hostname validation and leaves signup paused. Check
the Turnstile widget permits both hostnames, then `setup.sh enable` for a
controlled test on **both** URLs. No public site configuration change is needed
if the Function URL and site key did not change. CORS repair alone does not
update backend code or widget configuration.

To inspect CORS without modifying it:

```sh
az functionapp cors show -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions"
```

Share only HTTP status and sanitized error text when debugging. Never paste
subscriber addresses, Turnstile response tokens, connection strings, or emailed
confirmation/unsubscribe URLs into public discussions.

This runbook covers the signup/confirmation/unsubscribe service only. Post
announcements and automated monitoring alerts are not implemented yet.
The optional [operations dashboard](README.md#optional-azure-monitor-dashboard)
requires separate provisioning; it is not a request trace or a subscriber backup.
Cloudflare Pages website hosting is also outside this folder.

Run commands from the repository root in **Bash**. On macOS, enter `bash`
first, then load the saved configuration in that shell. This avoids zsh's
`command not found: #` for pasted comments and incompatible `read -p` behavior.
Never use `bash -x`, dump all app settings, or share connection strings,
subscriber records, or package/confirmation URLs containing tokens.

## Keep these available before an incident

- The known-good Git commit and the matching Azure deployment configuration.
  Copy `config.example.sh` outside the repository, fill it in once, and keep it
  in an operator-accessible location. Names, region, subscription, and domain
  must match the deployed service; changing `NAME` creates different resources.
- Azure access, Cloudflare DNS access, and the Turnstile widget configuration.
  Keep the Turnstile secret in a password manager, never in the config example
  or Git. Azure connection strings can be retrieved from surviving resources
  by an authorized operator.
- A private inventory of the subscription ID, resource group, Function hostname,
  sending domain, DNS records, Turnstile widget/allowed hostnames, and any manual
  configuration changes. Record the deployment method, runtime, CLI versions,
  and known-good commit after a successful rehearsal. Save secrets separately
  in a password manager, not in this inventory or Git.
- A private backup and tested restore procedure for the `Subscribers` table.
  **No automatic subscriber backup or restore is implemented yet.** LRS
  replication is not a backup against deletion, corruption, or regional loss.
  Recreating resources cannot restore subscribers without a backup.

The table contains pending, active, and unsubscribed records, token hashes,
consent metadata, and daily send counters. Any future backup must preserve these
states, not just email addresses. Treat exports as sensitive; never save them in
this checkout or attach them to a public issue or PR. Restoring an old snapshot
can lose recent unsubscribes; reconcile those before sending any announcements.

## 1. Identify the failure before rebuilding

Sign into Azure, load your saved configuration, and select the subscription:

```sh
az login
source /absolute/path/to/your/private-location/email-config.sh
az account set --subscription "$AZURE_SUBSCRIPTION_ID"
az resource list --resource-group "$RESOURCE_GROUP" --output table
```

If Azure says a resource group does not exist even though it appears in the
portal, verify the CLI account, tenant, and selected subscription first:

```sh
az account show --query "{Subscription:name,ID:id,Tenant:tenantId}" -o table
az account list --query "[].{Name:name,ID:id,Selected:isDefault}" -o table
az account set --subscription "$AZURE_SUBSCRIPTION_ID"
az group list --query "[].{Name:name,Location:location}" -o table
az functionapp list --query "[].{Name:name,Host:defaultHostName,ResourceGroup:resourceGroup}" -o table
```

If the intended subscription is missing, sign in with the appropriate identity
and tenant; do not create a replacement group in the wrong subscription.
`NAME` is the prefix **without** the Function's `-subscriptions` suffix.
Updating the CLI selection does not update a previously exported
`AZURE_SUBSCRIPTION_ID`; correct and reload the saved configuration as well.

Check Azure Service Health and whether the problem is the site, Function,
Turnstile, DNS, or email delivery. A provider outage is not generally fixed by
recreating resources. Do not delete the resource group or storage account as a
troubleshooting step. Do not share token-bearing request URLs in logs.

If needed, pause new signups:

```sh
bash infra/email/setup.sh pause
```

Confirmation and unsubscribe remain available while signup is paused. If the
Function App itself is missing, `pause` fails explicitly; proceed to rebuilding.

## 2. Broken application, resources still present

Check out a known-good revision in a separate clean checkout containing this
setup script, restore the saved environment, and run:

```sh
bash infra/email/setup.sh redeploy
```

`redeploy` replaces application code only, keeps existing secret settings and
subscriber storage, and leaves signup disabled. It uploads source and the
lockfile for Azure to install dependencies with a
remote build, then probes for the expected disabled-signup response after upload.
It enables both remote-build flags and removes `WEBSITE_RUN_FROM_PACKAGE` to
avoid conflicting deployment modes. This override is deployment configuration,
not a subscriber credential. It does not fix bad credentials or recreate a
missing Function App. Record previous build settings and any package reference
securely before deployment if you need rollback.

If a deployment fails, inspect Azure deployment logs, fix the error, and rerun
`redeploy`. Failure does not enable signup. Never use `enable` to bypass a
failed readiness check.

### Diagnosing a 404 or failed readiness check

Resolve the actual hostname instead of guessing it:

```sh
FUNCTION_HOST="$(az functionapp show \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --query defaultHostName -o tsv)"
test -n "$FUNCTION_HOST" || { echo "Missing Function hostname" >&2; exit 1; }
curl -i --max-time 60 "https://$FUNCTION_HOST/api/subscribe"
az functionapp function list \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --query "[].name" -o json
```

| Result | Meaning / next step |
| --- | --- |
| HTTP 503 with `Subscriptions are not open yet.` | Expected paused response; the handler loaded. This does not prove credentials, storage, Turnstile, or email delivery work. |
| HTTP 404 and function list `[]` | Route is unavailable and Azure reports no functions. Inspect startup/package loading before changing Turnstile or DNS. |
| HTTP 503 with another body | Not a successful readiness check; inspect the startup/request error. |
| HTTP 303 redirect to the signup page | Handler is enabled; pause signup before continuing recovery. |
| DNS, TLS, or connection error | Check hostname, connectivity, Azure status, and access restrictions; do not assume a code failure. |

Inspect only non-secret runtime/build settings:

```sh
az functionapp config show \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --query "{Runtime:linuxFxVersion}" -o json
az functionapp config appsettings list \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --query "[?name=='FUNCTIONS_WORKER_RUNTIME' || name=='FUNCTIONS_EXTENSION_VERSION' || name=='SCM_DO_BUILD_DURING_DEPLOYMENT' || name=='ENABLE_ORYX_BUILD'].{Setting:name,Value:value}" \
  -o table
az functionapp log deployment show \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" -o json
npm ls --prefix infra/email/app --omit=dev --depth=0
```

The current script configures Node 22 (`Node|22` / `NODE|22`), worker `node`,
and Functions runtime `~4`. Missing build-setting rows mean they are not
explicitly configured, not that deployment necessarily failed. Deployment logs
may return `[]`; that is not proof of success or failure. Local `npm ls` only
proves dependencies exist locally, not in Azure's deployed package.

In Azure Portal, open the Function App's **Diagnose and solve problems** and
search for **Function App Down or Reporting Errors**. Choose a recent time range,
refresh, and compare error timestamps with the latest deployment/restart.
Do not treat old entries as evidence that a recovery attempt failed.
Application Insights is disabled by this setup; do not enable unredacted request
URL logging to troubleshoot startup.

The operator-reported startup error was:
`Worker was unable to load entry point 'src/index.js': Cannot find module '@azure/functions'`.
Azure also reported a missing `package.json` during an earlier startup.
The dependency is declared in `app/package.json`; successful local installation
and a code-only redeploy did not establish a working cloud deployment.
`No job functions found` can be a consequence of that entry-point failure.
Node end-of-support and obsolete Dashboard-setting warnings do not explain
the missing module. Track runtime upgrades separately.

A restart can trigger fresh startup diagnostics, but it does not install missing
dependencies and briefly interrupts confirmation/unsubscribe as well:

```sh
az functionapp restart -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions"
```

### Remote-build recovery

The setup script now uses the same source-only
[remote build](https://learn.microsoft.com/en-us/azure/azure-functions/deployment-zip-push)
used in the earlier recovery. An operator reported the
expected paused HTTP 503 response after this procedure; full email delivery and
a disaster-recovery rehearsal are still unverified. It replaces deployed
code and changes build settings, but does not intentionally recreate resources,
change email/Turnstile credentials, or clear subscriber storage.

Before changing anything, record the current non-secret build flags privately
and whether `WEBSITE_RUN_FROM_PACKAGE` exists. Its value may contain a SAS token:
do not print it into shared logs or commit it. An authorized operator should
preserve the current deployment reference securely for rollback. Pause signup
first; if any command fails, stop and inspect the failure.

With the correct subscription selected and saved variables loaded, run in Bash:

```sh
(
  set -euo pipefail
  : "${RESOURCE_GROUP:?Load the saved resource group}"
  : "${NAME:?Load the saved resource prefix}"
  DEPLOY_DIR="$(mktemp -d)"
  trap 'rm -f "$DEPLOY_DIR/app.zip"; rmdir "$DEPLOY_DIR"' EXIT

  (
    cd infra/email/app
    zip -qr "$DEPLOY_DIR/app.zip" host.json package.json package-lock.json src
  )

  az functionapp config appsettings set \
    -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --settings SIGNUP_ENABLED=false \
      SCM_DO_BUILD_DURING_DEPLOYMENT=true ENABLE_ORYX_BUILD=true \
    --output none

  az functionapp config appsettings delete \
    -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --setting-names WEBSITE_RUN_FROM_PACKAGE --output none

  az functionapp deployment source config-zip \
    -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --src "$DEPLOY_DIR/app.zip" --build-remote true --output none
)
```

Remote builds must not use an existing `WEBSITE_RUN_FROM_PACKAGE` override.
Azure installs dependencies from the uploaded source. Recheck `/api/subscribe`
and function discovery afterward; allow time for startup, but do not equate an
accepted upload with readiness. If still unavailable, capture fresh deployment
and startup errors rather than repeatedly uploading the same package.

Prefer `setup.sh redeploy`, which applies this remote-build flow, repairs CORS,
and checks readiness. The manual flow above does not generate
`public/subscription-config.js` or repair CORS.
For rollback, select the recorded known-good commit
and deployment method, restore the previous build flags (remove previously
absent settings), and redeploy its matching package. Restore a saved package
reference only if it is still valid, using a secure operator workflow.
Keep signup paused and repeat readiness and end-to-end checks. If no deployment
has worked yet, there is no known-good cloud rollback to promise.

## 3. Missing email resources or Function App

From a checkout containing the desired infrastructure/application revision,
load the original configuration. Reuse surviving resources; do not delete them.

```sh
bash infra/email/setup.sh create
bash infra/email/setup.sh verify
```

Compare the DNS records returned by `create` with Cloudflare. Recreated email
domains can require different verification records even with the same name.
Update them and rerun `verify` after propagation; do not assume old DNS is valid.
If the email resources survived, skip `create` and run `verify` directly.

Set the public Turnstile site key and read its secret securely:

```sh
export TURNSTILE_SITE_KEY="your-existing-public-site-key"
read -rs -p "Turnstile secret: " TURNSTILE_SECRET_KEY; echo
export TURNSTILE_SECRET_KEY
bash infra/email/setup.sh deploy
unset TURNSTILE_SECRET_KEY
```

`deploy` provisions resources and settings and uploads code. It never issues
delete commands or deliberately empties the table, but it does reapply resource
configuration and keeps signup disabled. The script's recovery behavior still
needs an actual Azure rehearsal; it is not a tested disaster-recovery guarantee.
If a resource name is unavailable or a region cannot host the service, choose a
new configuration deliberately and repeat setup, including data restoration.

If storage was lost, **stop here until a private data restore is completed**.
The newly created table will be empty, not recovered. If no backup exists, the
old list is unrecoverable through this repository.

## 4. Check connections and resume

### Restore the website configuration after manual recovery

`setup.sh deploy` writes public configuration only after readiness succeeds.
`redeploy` and the manual remote-build flow never generate it. Once the paused
response has been verified, load the saved `AZURE_SUBSCRIPTION_ID`,
`RESOURCE_GROUP`, and `NAME`, then generate it without reprovisioning:

```sh
export TURNSTILE_SITE_KEY="your-existing-public-site-key"
bash infra/email/setup.sh config
```

If `TURNSTILE_SITE_KEY` is already exported, run only the `config` command.
It looks up the current Function hostname and writes the public file without
redeploying, reading Azure secrets, or changing app settings. It does not probe
readiness or validate the Turnstile widget; those remain separate checks.

Use the **site key**, never the Turnstile secret. Ensure the matching Turnstile
widget allows `nidiyan.com`. The secret remains in Function settings.
The paused readiness request does not validate Turnstile keys.

Publish the regenerated `public/subscription-config.js` through the normal site
workflow if its public URL or Turnstile site key changed. Its values are public;
no credentials belong there. If rebuilding changed the Function hostname,
previous emailed confirmation/unsubscribe links using the old hostname may
stop working; communicate that limitation rather than assuming they migrate.

Check that DNS is verified, Turnstile permits `nidiyan.com` and `www.nidiyan.com`, Azure credentials
match the current resources, and the website points to the right Function.
Temporarily enable signup for an operator test:

```sh
bash infra/email/setup.sh enable
```

Verify signup, confirmation delivery, explicit confirmation, duplicate signup,
and unsubscribe. Pause again if any check fails. For a replacement environment,
compare private active/pending/unsubscribed counts with the recovery source.
Recreate any manually configured budgets/alerts if their resource group was
lost. Keep broad public launch gated on the remaining launch checklist.

Recovery time depends on DNS propagation, Azure provisioning, available names,
and data restoration. Neither a recovery time nor a data-loss window is
guaranteed until backups and a full recovery drill have been implemented.

## 5. Prove repeatable recovery before public launch

- Complete one successful deployment and operator-only signup, confirmation,
  duplicate signup, cancellation, and unsubscribe test.
- Save the working commit, deployment method, non-secret configuration, and
  required manual settings in the private operator inventory.
- Configure private subscriber backups and rehearse restoring all consent and
  unsubscribe state in an isolated environment before sending any mail.
- Rehearse code rollback and rebuilding infrastructure in an isolated
  environment with a separate Turnstile widget/domain configuration as needed;
  never use the production subscriber list for test announcements.
- Record measured recovery time, data loss limits, and any missing steps.
  Until these pass, recovery is documented but not proven painless or automatic.
