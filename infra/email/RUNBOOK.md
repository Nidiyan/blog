# Subscription testing and operations runbook

Use this for routine operation and controlled testing. Use
[RECOVERY.md](RECOVERY.md) for startup failures, rollback, or lost resources.
Run commands from the repository root in **Azure Cloud Shell, Bash**, with the
correct subscription selected. Do not recreate resources to diagnose a problem.

For suspected abuse or unexpected sends, start with
[Emergency: stop outgoing email](#emergency-stop-outgoing-email).

## 1. What exists today

| Component | What it does | Where to inspect it |
| --- | --- | --- |
| Cloudflare Pages | Serves the website and signup JavaScript. Merging `main` triggers website deployment, not Azure backend deployment. | Cloudflare Pages deployment status; browser Network tab |
| Public website configuration | Supplies the Function URL and public Turnstile site key. Contains no backend credentials. | `/subscription-config.js` on the actual website hostname |
| Cloudflare Turnstile | Runs on Subscribe, then supplies a bot-verification token. The widget stays hidden before submission and may verify without an interactive challenge. | Browser Console/Network; Turnstile widget configuration |
| Azure Function | Validates signup, verifies Turnstile server-side, stores pending records, sends confirmation, and handles confirmation/unsubscribe. | Function App `nidiyanemail-subscriptions` in resource group `nids-blog` |
| Azure Table Storage | Holds subscriber state, daily confirmation-send counters, and announcement campaign/delivery rows. | Storage account `nidiyanemailstore`, table `Subscribers` |
| Azure Communication Services Email | Sends individual confirmation and enabled announcement emails from the configured sender. Provider acceptance is not proof of inbox delivery. | Azure email service/domain configuration; received email and headers |
| GitHub Actions | Selects new posts in post-folder pushes and waits for publication; defaults to dry run. | Post announcements workflow and `post-announcements` environment |

The announcement sender **defaults to disabled**; deployed settings control
whether it is currently enabled.
See [announcement setup and recovery](README.md#new-post-announcements) for
environment settings, backend deployment prerequisites, pause controls, and
uncertain-send reconciliation. Pausing signup does not pause announcements.
No subscriber dashboard, automated monitoring, bounce processing, pending-record
cleanup, or backup/restore automation is implemented. Signup is not a complete
newsletter service; keep it paused outside controlled testing until launch.

### Request flow

1. The browser loads public configuration and the Turnstile script. This enables
   the email field and Subscribe button; it does **not** check Azure's signup flag.
2. Subscribe starts Turnstile. Only successful verification triggers
   `POST /api/subscribe`.
3. Azure checks signup is enabled, validates the email, and verifies the token
   with Turnstile. Only `nidiyan.com` and `www.nidiyan.com` are accepted.
4. For a new eligible request, Azure stores a `pending` subscriber and asks the
   email service to send confirmation. Active subscribers and recent requests
   receive the same generic success message without another email.
5. Opening the email's valid confirmation link changes `pending` to `active`
   and displays success immediately. Link scanners can also trigger this.
6. Opening the cancellation/unsubscribe link displays a button. Pressing it
   changes the record to `unsubscribed`; the record is not deleted.

The browser intentionally displays generic errors rather than every backend
message. Use Network response status/body to distinguish failures.

## 2. Operator session and safe checks

Load your private configuration file; replace the example path:

```sh
source /absolute/path/to/your/saved-config.sh
export RESOURCE_GROUP="nids-blog"
export NAME="nidiyanemail"
: "${AZURE_SUBSCRIPTION_ID:?Load your saved Azure subscription ID}"
az account set --subscription "$AZURE_SUBSCRIPTION_ID"
az account show --query "{Subscription:name,ID:id}" -o table
```

`NAME` is the prefix, not the full Function name. Do not change it to provision
replacement resources. Save the subscription ID privately, not in this runbook.

Inspect hostname, signup switch, and CORS without modifying anything:

```sh
FUNCTION_HOST="$(az functionapp show \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --query defaultHostName -o tsv)"
test -n "$FUNCTION_HOST" || { echo "Missing Function hostname"; exit 1; }
printf 'Function hostname: %s\n' "$FUNCTION_HOST"
az functionapp config appsettings list \
  -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --query "[?name=='SIGNUP_ENABLED'].{Setting:name,Value:value}" -o table
az functionapp cors show -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions"
curl -i --max-time 60 "https://$FUNCTION_HOST/api/subscribe"
```

Do not use `curl -L` here: the redirect itself is useful evidence.

| GET `/api/subscribe` result | Interpretation |
| --- | --- |
| 503, `Letters are on hold.` | Handler loaded; signup is paused **or** the Turnstile secret is missing. This does not test storage, email credentials, or delivery. |
| 303, Location `https://nidiyan.com/subscribe.html` | Handler loaded, signup flag is true, and a nonempty Turnstile secret is configured. It does not prove the secret is valid. |
| 404 | Wrong URL or the Function route is not loaded. Follow startup checks in recovery, not Turnstile fixes. |
| Other 503 | Inspect fresh startup/request errors; not the expected paused response. |
| DNS/TLS error or timeout | Check actual hostname, connectivity, access restrictions, and Azure service health. |

A command returning success is not the same as an end-to-end signup passing.
Likewise, a `pending` row does not prove an email was sent: storage is written
before sending.

## Emergency: stop outgoing email

There are **two independent send paths**: GitHub Actions sends post announcements;
the Azure Function sends signup confirmation emails. Pause both during suspected
abuse. Website changes, CORS, the test-recipient filter, and reverting a post
are not security shutdown controls. These steps require authorized GitHub/Azure
access; if denied, contact an administrator rather than assuming sending stopped.

### 1. Stop announcements in GitHub

In **Settings > Environments > post-announcements > Environment variables**, set
`POST_ANNOUNCEMENTS_ENABLED=false`. Then open **Actions > Post announcements**,
disable the workflow from its menu, and cancel every queued, waiting-for-approval,
or in-progress run. Also check for pending deployment approvals; do not approve
or rerun them during containment. Disabling the workflow or changing the variable
does not cancel a run that has already started with the old settings.

Equivalent commands for an operator with GitHub CLI access:

```sh
gh variable set POST_ANNOUNCEMENTS_ENABLED \
  --repo Nidiyan/blog --env post-announcements --body false
gh workflow disable post-announcements.yml --repo Nidiyan/blog
gh run list --repo Nidiyan/blog --workflow post-announcements.yml \
  --limit 100 --json databaseId,status,conclusion,url
```

For **each** non-completed run, cancel its numeric ID; check older runs too if
the list reaches 100 entries:

```sh
gh run cancel RUN_ID --repo Nidiyan/blog
```

Verify the environment variable is false, the workflow is disabled, and no active
runs remain. If normal cancellation does not stop a run, an authorized operator
can use `gh run cancel RUN_ID --repo Nidiyan/blog --force`, then verify its state.
A cancellation request alone is not proof that execution has stopped.
Leave `ANNOUNCEMENT_TEST_EMAIL` in place if configured. Removing or emptying it
**broadens the audience to all eligible subscribers**; it does not stop sending.

### 2. Stop confirmation emails in Azure

Load the operator session from section 2, verifying the Azure subscription first.
Pause signup without deploying or changing credentials:

```sh
az functionapp config appsettings set \
  --resource-group nids-blog --name nidiyanemail-subscriptions \
  --settings SIGNUP_ENABLED=false --output none
az functionapp config appsettings list \
  --resource-group nids-blog --name nidiyanemail-subscriptions \
  --query "[?name=='SIGNUP_ENABLED'].{Setting:name,Value:value}" --output table
```

Use the hostname check in section 2. Expect **HTTP 503 with "Letters are on hold."**
on `/api/subscribe`, not just any 503. Confirmation and unsubscribe remain
available while paused. A request already in progress may still send.
This Azure switch does **not** stop GitHub announcements.

If requests continue causing harm or costs, an authorized operator can stop the
entire Function App:

```sh
az functionapp stop --resource-group nids-blog --name nidiyanemail-subscriptions
az functionapp show --resource-group nids-blog --name nidiyanemail-subscriptions \
  --query state --output tsv
```

Expect `Stopped`. This takes **confirmation and unsubscribe offline too** and
does not stop GitHub Actions or a sender using stolen ACS credentials directly.
It is containment, not an infrastructure spending cap; storage and other
resources can still incur charges.

### 3. If credentials or accounts may be compromised

Application flags cannot revoke credentials. Remove unauthorized GitHub/Azure
access and involve an administrator. In the **Azure Communication Services
resource > Keys**, regenerate any exposed sending key. If the key used is
unknown, rotate **both** primary and secondary keys, accounting for other clients
that use them. Removing a GitHub secret or an Azure setting does not invalidate
a copied connection string. New send requests using a revoked key should fail,
but provider-accepted messages may still be delivered and cannot be recalled.

Keep both send paths paused while replacing the Azure Function
`EMAIL_CONNECTION_STRING` and GitHub `ANNOUNCEMENT_EMAIL_CONNECTION_STRING` secret
with a valid post-rotation connection string. If storage credentials were exposed,
revoke/rotate those separately, investigate possible subscriber-data access, and
update the affected Function/Actions settings securely. Storage key rotation can
also affect Function hosting; coordinate it rather than changing keys blindly.
Never paste keys, addresses, tokens, or connection strings into incident logs.

### 4. Verify containment and recover deliberately

Record UTC containment times privately. Check that the workflow is disabled,
no runs are still active, and signup is paused (or the app is stopped).
Review available ACS send activity and billing for new unexpected submissions;
delivery can lag behind submission, so later delivery is not itself proof of a
new send. Preserve subscribers, unsubscribe state, and campaign/delivery rows.
Reconcile any `sending` claims against provider evidence; never delete the ledger
or reset send budgets to retry uncertain emails.

After securing access and investigating the cause, start a stopped Function App
with `SIGNUP_ENABLED=false` and verify its paused response before reopening.
Set `ANNOUNCEMENT_TEST_EMAIL` to the confirmed test account before testing
announcements; an empty or absent secret targets everyone eligible. Test the
backend and confirm unsubscribe works. Re-enable the workflow with the
announcement variable still false for a dry run. Enable live announcements and signup separately,
only after review; do not automatically rerun old campaigns. See the
[announcement recovery guide](README.md#new-post-announcements).

## 3. Pause, test, and reopen

| Command | Effect |
| --- | --- |
| `bash infra/email/setup.sh pause` | Blocks new signup requests; preserves subscribers and permits confirmation/unsubscribe. Does not disable website fields or stop all charges. |
| `bash infra/email/setup.sh enable` | Repairs both CORS origins and enables signup. Use only after readiness succeeds and for approved testing/launch. |
| `bash infra/email/setup.sh cors` | Repairs allowed origins without code deployment or changing the signup flag. |
| `bash infra/email/setup.sh redeploy` | Pauses signup, repairs CORS, uploads a source-only remote build, normalizes build settings, and probes readiness. Does not recreate storage or change email/Turnstile credentials. |
| `bash infra/email/setup.sh config` | Regenerates public configuration using the exported public site key. Requires website publication afterward; does not deploy or enable Azure. |

Do not run `enable` to bypass a failed redeploy. A deploy/redeploy is needed for
backend code changes; a website merge alone never updates Azure.

For each test session:

1. Check the current switch and endpoint using section 2.
2. Record the website and backend revisions separately. The deployed backend
   revision is the checkout used for the last successful Azure deployment.
3. Temporarily enable signup. Wait for the expected GET 303 before testing.
4. Perform the tests below using only addresses you control.
5. Pause signup afterward and verify the expected GET 503 paused response.

## 4. End-to-end test checklist

Wait for the latest Cloudflare Pages deployment and hard-refresh the browser
(Ctrl+Shift+R, or Cmd+Shift+R on Mac Chrome/Firefox). Open Developer Tools before
testing. In Network, filter for `subscribe` and inspect the **POST**, not just
Turnstile requests. Do not export/share request payloads or emailed URLs.

| Test | Action | Expected result |
| --- | --- | --- |
| Deferred bot check | Load a signup page without submitting. | Field/button enabled after scripts load; no visible widget before submission; no signup POST. |
| New signup | Use a fresh address you control; press Subscribe and complete a challenge if prompted. | One signup POST after verification; HTTP 200 and generic confirmation message. A `pending` subscriber row and confirmation email should follow. |
| Confirm | Open the email's valid confirmation link. | HTTP 200, `You're on the list.`; subscriber becomes `active` without another button. |
| Invalid/expired/reused confirmation | Open an invalid, expired, or already-used confirmation link. | HTTP 400; subscriber state does not change. |
| Active duplicate | Submit the same active address with a fresh challenge. | HTTP 200 generic success; no new confirmation email. |
| Unsubscribe link safety | Open the cancellation link from the original email without pressing the button. | HTTP 200 unsubscribe page; subscriber remains `active`. |
| Unsubscribe | Press Unsubscribe. | HTTP 200, `You are unsubscribed.`; subscriber becomes `unsubscribed`. Keep the email until this check is complete. |
| Pause | Pause, then try a fresh signup with a fresh challenge. | Signup POST returns HTTP 503, `Letters are on hold.`; browser shows generic failure; no new subscriber row/email. |
| Confirm while paused | With a separate pending test signup created before pausing, open its link and confirm. | Confirmation still works while new signup is paused. Unsubscribe also remains available. |

Test all three forms: Home, About, and `/subscribe.html`. Exercise both website
hostnames, `https://nidiyan.com` and `https://www.nidiyan.com`, with fresh addresses
for independent email-delivery checks. An active duplicate is not a delivery test.

In Azure Portal, open the storage account's **Storage browser**, then **Tables**
and `Subscribers` (your identity needs authorized data access). Find the test
address privately. Subscriber rows use partition `subscriber`; their row key is
the SHA-256 hash of the normalized lowercase email, not the email itself.
Inspect only your test rows. Do not edit/delete production records for testing.

Optional edge checks: an invalid input should be blocked by browser validation;
a used confirmation link should return HTTP 400; a pending link older than
24 hours should return HTTP 400. Test expiry by waiting, not modifying records.

### Limits that can look like failures

- A repeat request within 15 minutes of the stored request returns generic
  success without another email, even after a send failure. Do not expect an
  immediate retry to resend; use a fresh controlled address or wait.
- Confirmation links expire after 24 hours. A subsequent eligible signup
  replaces the pending tokens, invalidating earlier links.
- Active signup never resends confirmation. A resubscribe after unsubscribe
  must also pass the cooldown and confirmation flow.
- The global cap is 50 reserved confirmation attempts per UTC day, not 50
  delivered emails. Failed sends can consume the budget. Concurrent budget
  updates can also return HTTP 429. Do not exhaust or edit the budget to test it.
- Browser signup requests time out after 30 seconds. A timeout does not cancel
  all server work; an email or pending row may still appear.

## 5. Pinpoint a failure

Start with the **first failing step**, not the last visible message.

| Evidence | Likely layer | Next check/action |
| --- | --- | --- |
| Field stays disabled | Website configuration/script loading | Inspect `/subscription-config.js` on that hostname, Pages deployment/cache, and blocked Turnstile script requests. Azure enable will not fix missing public config. |
| Submit starts a bot check but no signup POST | Browser/Turnstile | Inspect challenge errors, widget's two allowed hostnames, matching site key, and blockers. Do not redeploy Azure just because an interactive widget appeared. |
| Console explicitly reports CORS | Azure origin allowlist | Run `setup.sh cors`; verify both exact HTTPS origins. Server-side Turnstile hostname checks still require current backend code. Never enable wildcard CORS. |
| Signup POST 400 | Input or Turnstile verification | Read the response body privately; check input, fresh token, matching site/secret keys, and widget hostname. Do not paste tokens or secret settings. |
| Signup POST 404 | Function URL/startup | Compare public endpoint to section 2 hostname; check function discovery and fresh startup errors in recovery. |
| Signup POST 429 | Send-budget limit/contention | Stop repeated submissions. Review private `send-budget` rows and wait as directed; do not reset the cap. |
| Signup POST 503, paused body | Signup gate | Check `SIGNUP_ENABLED`. If true, an authorized operator must check the Turnstile secret exists securely. Reopen only deliberately. |
| Signup POST 503, other body | Function, storage, verification service, or email | Inspect sanitized Function error code/status at the same time as the request. Check credentials/service health privately. |
| HTTP 200 but no email | Suppression or delivery | Was the address already active/recent? Check pending row, spam, sender/domain verification, provider delivery diagnostics if available, and cooldown. Generic 200 intentionally does not guarantee a new send. |
| Pending row after a 503/timeout | Partial signup | Storage precedes email sending. Check send diagnostics/inbox before retrying; do not assume the row proves delivery. |
| Confirmation/unsubscribe 400 | Link/state | Check the latest original link, confirmation expiry, and whether confirmation was already used. Inspect the test row privately. |
| `Could not reach...`, no readable status | Network, CORS, blocker, or timeout | Read Console/Network evidence first. A browser catch message alone cannot identify the cause. |

For 404, the earlier incident was a missing `@azure/functions` at startup.
A source-only Azure remote build restored the paused endpoint. Current
`redeploy` uses that method: both build flags enabled, no conflicting
`WEBSITE_RUN_FROM_PACKAGE`, and explicit `--build-remote true`. Do not switch back
to uploading local dependencies or repeatedly redeploy without fresh evidence.
See [startup diagnostics and recovery](RECOVERY.md#diagnosing-a-404-or-failed-readiness-check).

## 6. Safe test/incident record

Keep a short record **outside the public repository** with UTC time, tested form
and hostname, website/backend revisions, signup flag, HTTP status, sanitized
error text, and pass/fail for delivery/confirmation/unsubscribe. Record the
action taken and its observed result. Do not claim delivery from a readiness
probe or claim a cloud test passed because local mock tests passed.

Never attach email addresses, table exports, Turnstile response tokens, secret
keys, connection strings, raw app settings, or full confirmation/unsubscribe
URLs to a public issue. Do not use `bash -x` or enable unredacted request logging.
Application Insights is not configured by this setup; do not assume a dashboard
or historical request trace exists. Use the recovery guide for the available
deployment logs and Portal startup diagnostics.

End a session by pausing signup, checking the paused endpoint, and saving the
last known-good backend revision/build method. Pausing is not a backup or a
shutdown; infrastructure and confirmation/unsubscribe remain running.
