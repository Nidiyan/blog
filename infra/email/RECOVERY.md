# Subscription recovery

This runbook covers the signup/confirmation/unsubscribe service only. Post
announcements, dashboards, and monitoring are not implemented yet. Website
Blob Storage and Front Door provisioning are also outside this folder.

## Keep these available before an incident

- The known-good Git commit and the matching Azure deployment configuration.
  Copy `config.example.sh` outside the repository, fill it in once, and keep it
  in an operator-accessible location. Names, region, subscription, and domain
  must match the deployed service; changing `NAME` creates different resources.
- Azure access, Cloudflare DNS access, and the Turnstile widget configuration.
  Keep the Turnstile secret in a password manager, never in the config example
  or Git. Azure connection strings can be retrieved from surviving resources
  by an authorized operator.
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
subscriber storage, and leaves signup disabled. It installs dependencies from
the lockfile and probes for the expected disabled-signup response after upload.
It does not fix bad credentials or recreate a missing Function App.

If a deployment fails, inspect Azure deployment logs, fix the error, and rerun
`redeploy`. Failure does not enable signup. Never use `enable` to bypass a
failed readiness check.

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

Publish the regenerated `public/subscription-config.js` through the normal site
workflow if its public URL or Turnstile site key changed. Its values are public;
no credentials belong there. If rebuilding changed the Function hostname,
previous emailed confirmation/unsubscribe links using the old hostname may
stop working; communicate that limitation rather than assuming they migrate.

Check that DNS is verified, Turnstile permits `nidiyan.com`, Azure credentials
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
