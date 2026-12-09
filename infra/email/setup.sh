#!/usr/bin/env bash
set -euo pipefail

# Run in Azure Cloud Shell (Bash) or a machine with Azure CLI, Node.js, npm and zip.
: "${AZURE_SUBSCRIPTION_ID:?Set AZURE_SUBSCRIPTION_ID}"
: "${RESOURCE_GROUP:?Set RESOURCE_GROUP to a dedicated email resource group}"
: "${LOCATION:?Set LOCATION, e.g. eastus}"
: "${NAME:?Set NAME to a unique lowercase alphanumeric prefix (3-16 characters)}"
: "${EMAIL_DATA_LOCATION:?Set EMAIL_DATA_LOCATION, e.g. United States}"
DOMAIN="${DOMAIN:-updates.nidiyan.com}"
STAGE="${1:-create}"
[[ "$NAME" =~ ^[a-z][a-z0-9]{2,15}$ ]] || { echo "Invalid NAME" >&2; exit 1; }
case "$STAGE" in
  create|verify|deploy|redeploy|enable|pause) ;;
  *) echo "Usage: setup.sh [create|verify|deploy|redeploy|enable|pause]" >&2; exit 1 ;;
esac
TOOLS=(az node)
if [[ "$STAGE" == deploy || "$STAGE" == redeploy ]]; then TOOLS+=(npm zip); fi
for tool in "${TOOLS[@]}"; do command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }; done
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) { console.error("Node.js 22 or later is required."); process.exit(1); }'
if [[ "$STAGE" == deploy ]]; then
  : "${TURNSTILE_SITE_KEY:?Set TURNSTILE_SITE_KEY}"
  : "${TURNSTILE_SECRET_KEY:?Set TURNSTILE_SECRET_KEY}"
fi
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

deploy_code() {
  (cd "$ROOT/app" && npm ci --omit=dev --quiet && zip -qr "$TEMP/app.zip" host.json package.json package-lock.json src node_modules)
  az functionapp deployment source config-zip -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --src "$TEMP/app.zip" --output none
  node --input-type=module <<'JS'
import { setTimeout } from 'node:timers/promises';
let ready = false;
for (let attempt = 0; attempt < 12; attempt++) {
  try {
    const response = await fetch(`${process.env.PUBLIC_BASE_URL}/api/subscribe`, { signal: AbortSignal.timeout(10000) });
    ready = response.status === 503 && (await response.text()).includes('Subscriptions are not open yet.');
    if (ready) break;
  } catch (error) {
    console.error('Function readiness probe failed:', error.name);
  }
  await setTimeout(5000);
}
if (!ready) throw new Error('Function did not become ready; inspect deployment logs before enabling signup.');
JS
}

az account set --subscription "$AZURE_SUBSCRIPTION_ID"

if [[ "$STAGE" == enable || "$STAGE" == pause ]]; then
  ENABLED=false
  if [[ "$STAGE" == enable ]]; then ENABLED=true; fi
  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --settings "SIGNUP_ENABLED=$ENABLED" --output none
  echo "SIGNUP_ENABLED=$ENABLED. This does not enable new-post announcements or stop all Azure charges."
  exit 0
fi

if [[ "$STAGE" == redeploy ]]; then
  # Update code in place without touching storage, DNS, or secret settings.
  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --settings SIGNUP_ENABLED=false --output none
  FUNCTION_HOST="$(az functionapp show -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --query defaultHostName -o tsv)"
  [[ -n "$FUNCTION_HOST" ]] || { echo "Function hostname is missing; recovery cannot continue." >&2; exit 1; }
  export PUBLIC_BASE_URL="https://$FUNCTION_HOST"
  umask 077
  TEMP="$(mktemp -d)"
  trap 'rm -f "$TEMP/app.zip"; rmdir "$TEMP"' EXIT
  deploy_code
  echo "Code redeployed with signup DISABLED; existing credentials and subscriber storage are unchanged."
  echo "Test before running: bash infra/email/setup.sh enable"
  exit 0
fi

for provider in Microsoft.Communication Microsoft.Storage Microsoft.Web; do
  STATE="$(az provider show --namespace "$provider" --query registrationState -o tsv)"
  if [[ "$STATE" != Registered ]]; then
    echo "$provider is not registered. Ask an authorized operator to run: az provider register --namespace $provider --wait" >&2
    exit 1
  fi
done
az extension add --name communication --only-show-errors

if [[ "$STAGE" == create ]]; then
  az group create -n "$RESOURCE_GROUP" -l "$LOCATION" --output none
  az communication email create -g "$RESOURCE_GROUP" -n "${NAME}-email" --location global --data-location "$EMAIL_DATA_LOCATION" --output none
  az communication email domain create -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --location global --domain-management CustomerManaged --output none
  az communication email domain update -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --user-engmnt-tracking Disabled --output none
  az communication create -g "$RESOURCE_GROUP" -n "${NAME}-acs" --location global --data-location "$EMAIL_DATA_LOCATION" --output none
  echo "Add the following verification records to Cloudflare (CNAMEs must be DNS-only):"
  DOMAIN_ID="$(az communication email domain show -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --query id -o tsv)"
  az resource show --ids "$DOMAIN_ID" --api-version 2023-03-31 --query properties.verificationRecords
  echo "Add DNS records, then run: bash infra/email/setup.sh verify"
  exit 0
fi

# Query the ARM representation consistently across CLI extension versions.
DOMAIN_ID="$(az communication email domain show -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --query id -o tsv)"
STATES="$(az resource show --ids "$DOMAIN_ID" --api-version 2023-03-31 --query properties.verificationStates -o json)"
export STATES
if [[ "$STAGE" == verify ]]; then
  for type in Domain SPF DKIM DKIM2; do
    STATE="$(node -e 'console.log(JSON.parse(process.env.STATES)?.[process.argv[1]]?.status || "Missing")' "$type")"
    if [[ "$STATE" != Verified && "$STATE" != VerificationInProgress ]]; then
      az communication email domain initiate-verification -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --verification-type "$type" --output none
    fi
  done
  STATES="$(az resource show --ids "$DOMAIN_ID" --api-version 2023-03-31 --query properties.verificationStates -o json)"
fi
node -e 'const s=JSON.parse(process.env.STATES); let ready=true; for(const k of ["Domain","SPF","DKIM","DKIM2"]) { const status=s?.[k]?.status || "Missing"; console.log(`${k}: ${status}`); if(status !== "Verified") ready=false; } if(!ready) { console.error("DNS verification is incomplete. Wait for propagation, check Azure records, then rerun setup.sh verify."); process.exit(1); }'
if [[ "$STAGE" == verify ]]; then
  echo "All DNS checks verified. Set Turnstile keys, then run: bash infra/email/setup.sh deploy"
  exit 0
fi
az communication update -g "$RESOURCE_GROUP" -n "${NAME}-acs" --linked-domains "$DOMAIN_ID" --output none
az communication email domain sender-username create -g "$RESOURCE_GROUP" --email-service-name "${NAME}-email" --domain-name "$DOMAIN" --sender-username posts --username posts --display-name "Nidiyan's blog" --output none
az storage account create -g "$RESOURCE_GROUP" -n "${NAME}store" -l "$LOCATION" --sku Standard_LRS --kind StorageV2 --https-only true --min-tls-version TLS1_2 --allow-blob-public-access false --output none
az functionapp create -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --storage-account "${NAME}store" --consumption-plan-location "$LOCATION" --os-type Linux --runtime node --runtime-version 22 --functions-version 4 --disable-app-insights true --output none
az functionapp update -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --set httpsOnly=true --output none
az functionapp cors add -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --allowed-origins https://nidiyan.com --output none

umask 077
TEMP="$(mktemp -d)"
trap 'rm -f "$TEMP/settings.json" "$TEMP/app.zip"; rmdir "$TEMP"' EXIT
STORAGE_CONNECTION="$(az storage account show-connection-string -g "$RESOURCE_GROUP" -n "${NAME}store" --query connectionString -o tsv)"
EMAIL_CONNECTION="$(az communication list-key -g "$RESOURCE_GROUP" -n "${NAME}-acs" --query primaryConnectionString -o tsv)"
FUNCTION_HOST="$(az functionapp show -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --query defaultHostName -o tsv)"
[[ -n "$STORAGE_CONNECTION" && -n "$EMAIL_CONNECTION" && -n "$FUNCTION_HOST" ]] || { echo "Azure returned missing credentials or hostname; deployment cannot continue." >&2; exit 1; }
export PUBLIC_BASE_URL="https://$FUNCTION_HOST"
export STORAGE_CONNECTION EMAIL_CONNECTION DOMAIN TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY
AZURE_STORAGE_CONNECTION_STRING="$STORAGE_CONNECTION" az storage table create --name Subscribers --output none
node -e 'const e=process.env; require("fs").writeFileSync(process.argv[1],JSON.stringify({EMAIL_CONNECTION_STRING:e.EMAIL_CONNECTION,EMAIL_SENDER:`posts@${e.DOMAIN}`,PUBLIC_BASE_URL:e.PUBLIC_BASE_URL,TURNSTILE_SECRET_KEY:e.TURNSTILE_SECRET_KEY,SIGNUP_ENABLED:"false",FUNCTIONS_REQUEST_BODY_SIZE_LIMIT:"8192"}));' "$TEMP/settings.json"
az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --settings "@$TEMP/settings.json" --output none
unset STORAGE_CONNECTION EMAIL_CONNECTION TURNSTILE_SECRET_KEY
deploy_code
node -e 'const e=process.env; require("fs").writeFileSync(process.argv[1],`// Public configuration generated by infra/email/setup.sh.\nwindow.blogSubscription = Object.freeze(${JSON.stringify({endpoint:`${e.PUBLIC_BASE_URL}/api/subscribe`,turnstileSiteKey:e.TURNSTILE_SITE_KEY},null,2)});\n`);' "$ROOT/../../public/subscription-config.js"
echo "Deployed with signup DISABLED. Add nidiyan.com to your Turnstile widget."
echo "Publish the generated public/subscription-config.js with your website."
echo "After publishing, run: bash infra/email/setup.sh enable"
echo "Test https://nidiyan.com/subscribe.html. To pause: bash infra/email/setup.sh pause"
