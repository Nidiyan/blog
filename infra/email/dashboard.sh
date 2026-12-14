#!/usr/bin/env bash
set -euo pipefail

: "${AZURE_SUBSCRIPTION_ID:?Set AZURE_SUBSCRIPTION_ID}"
: "${RESOURCE_GROUP:?Set RESOURCE_GROUP to the existing email resource group}"
: "${NAME:?Set NAME to the existing email resource prefix}"
[[ "$NAME" =~ ^[a-z][a-z0-9]{2,15}$ ]] || { echo "Invalid NAME" >&2; exit 1; }
STAGE="${1:-provision}"
case "$STAGE" in
  provision) : "${LOCATION:?Set LOCATION to a supported Log Analytics region}" ;;
  enable|disable|sync) ;;
  *) echo "Usage: dashboard.sh [provision|enable|disable|sync]" >&2; exit 1 ;;
esac
for tool in az node; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
az account set --subscription "$AZURE_SUBSCRIPTION_ID"

sync_triggers() {
  az rest --method post \
    --url "https://management.azure.com/subscriptions/$AZURE_SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Web/sites/${NAME}-subscriptions/syncfunctiontriggers?api-version=2023-12-01" \
    --output none
}

update_probe() {
  local uri body
  uri="https://management.azure.com/subscriptions/$AZURE_SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Insights/webtests/${NAME}-$1-availability?api-version=2022-06-15"
  # Web-test properties require PUT; the generic resource PATCH only supports tags.
  body="$(az rest --method get --url "$uri" -o json | node -e '
    const fs = require("node:fs");
    const resource = JSON.parse(fs.readFileSync(0, "utf8"));
    const properties = { ...resource.properties, ...JSON.parse(process.argv[1]) };
    process.stdout.write(JSON.stringify({
      location: resource.location, kind: resource.kind, tags: resource.tags, properties
    }));
  ' "$2")"
  az rest --method put --url "$uri" --body "$body" --output none
}

sync_subscribe_probe() {
  local signup rules
  signup="$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --query "[?name=='SIGNUP_ENABLED'].value | [0]" -o tsv)"
  if [[ "$signup" == true ]]; then
    rules='{"ExpectedHttpStatusCode":303,"IgnoreHttpStatusCode":false,"SSLCheck":true,"SSLCertRemainingLifetimeCheck":7}'
  else
    rules='{"ExpectedHttpStatusCode":503,"IgnoreHttpStatusCode":false,"SSLCheck":true,"SSLCertRemainingLifetimeCheck":7,"ContentValidation":{"ContentMatch":"Subscriptions are not open yet.","IgnoreCase":false,"PassIfTextFound":true}}'
  fi
  update_probe subscribe "{\"ValidationRules\":$rules}"
}

set_probes() {
  local endpoint
  for endpoint in subscribe confirm unsubscribe; do
    update_probe "$endpoint" "{\"Enabled\":$1}"
  done
}

if [[ "$STAGE" == sync ]]; then
  MONITORING="$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --query "[?name=='EMAIL_MONITORING_ENABLED'].value | [0]" -o tsv)"
  if [[ "$MONITORING" == true ]]; then sync_subscribe_probe; fi
  exit 0
fi

if [[ "$STAGE" == disable ]]; then
  set_probes false
  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --settings EMAIL_MONITORING_ENABLED=false --output none
  sync_triggers
  echo "Collector, request telemetry, and probes disabled. Retained monitoring data can still incur charges."
  exit 0
fi

if [[ "$STAGE" == enable ]]; then
  SETTINGS="$(az functionapp config appsettings list -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --query "[?name=='EMAIL_MONITORING_ENDPOINT' || name=='EMAIL_MONITORING_RULE_ID' || name=='EMAIL_MONITORING_STORAGE_ACCOUNT'].value" -o tsv)"
  [[ "$(printf '%s\n' "$SETTINGS" | grep -c .)" == 3 ]] || {
    echo "Missing collector settings; run dashboard.sh provision first." >&2; exit 1;
  }
  az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
    --settings EMAIL_MONITORING_ENABLED=true --output none
  sync_triggers
  sync_subscribe_probe
  set_probes true
  echo "Monitoring enabled. Verify telemetry, endpoint probes, and the next subscriber snapshot; signup state is unchanged."
  exit 0
fi

for provider in Microsoft.OperationalInsights Microsoft.Insights; do
  STATE="$(az provider show --namespace "$provider" --query registrationState -o tsv)"
  [[ "$STATE" == Registered ]] || {
    echo "$provider is not registered. Ask an authorized operator to run: az provider register --namespace $provider --wait" >&2
    exit 1
  }
done

# Fail on missing prerequisites before changing the existing Function App.
az functionapp show -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --output none
az resource show \
  --ids "/subscriptions/$AZURE_SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Storage/storageAccounts/${NAME}store/tableServices/default/tables/Subscribers" \
  --api-version 2023-05-01 --output none
az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --settings EMAIL_MONITORING_ENABLED=false --output none
PRINCIPAL="$(az functionapp identity assign -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" --query principalId -o tsv)"
[[ -n "$PRINCIPAL" ]] || { echo "Function managed identity is missing." >&2; exit 1; }
DEPLOYMENT="${NAME}-dashboard"
az deployment group create -g "$RESOURCE_GROUP" -n "$DEPLOYMENT" \
  --template-file "$ROOT/dashboard.bicep" \
  --parameters name="$NAME" location="$LOCATION" collectorPrincipalId="$PRINCIPAL" --output none
ENDPOINT="$(az deployment group show -g "$RESOURCE_GROUP" -n "$DEPLOYMENT" --query properties.outputs.ingestionEndpoint.value -o tsv)"
RULE="$(az deployment group show -g "$RESOURCE_GROUP" -n "$DEPLOYMENT" --query properties.outputs.immutableRuleId.value -o tsv)"
[[ -n "$ENDPOINT" && -n "$RULE" ]] || { echo "Monitoring deployment outputs are missing; collector remains disabled." >&2; exit 1; }
az functionapp config appsettings set -g "$RESOURCE_GROUP" -n "${NAME}-subscriptions" \
  --settings EMAIL_MONITORING_ENABLED=false \
  "EMAIL_MONITORING_STORAGE_ACCOUNT=${NAME}store" \
  "EMAIL_MONITORING_ENDPOINT=$ENDPOINT" "EMAIL_MONITORING_RULE_ID=$RULE" --output none
echo "Dashboard provisioned; monitoring remains DISABLED. Signup state is unchanged."
echo "Deploy the backend with setup.sh redeploy (which pauses signup), then run dashboard.sh enable."
echo "Open the email resource group > Workbooks > Blog email operations."
