const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, copyFileSync, chmodSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function run(t, stage, overrides = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'email-setup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const az = path.join(directory, 'az');
  copyFileSync(path.join(__dirname, 'fixtures/az'), az);
  chmodSync(az, 0o700);
  if (stage === 'redeploy') {
    for (const [name, fixture] of [['node', 'node'], ['npm', 'package-tool'], ['zip', 'package-tool']]) {
      const target = path.join(directory, name);
      copyFileSync(path.join(__dirname, 'fixtures', fixture), target);
      chmodSync(target, 0o700);
    }
  }
  const log = path.join(directory, 'commands');
  const env = {
    ...process.env, PATH: `${directory}:${process.env.PATH}`,
    AZURE_SUBSCRIPTION_ID: 'test', RESOURCE_GROUP: 'email',
    LOCATION: 'eastus', NAME: 'testemail', EMAIL_DATA_LOCATION: 'United States',
    AZ_TEST_LOG: log, AZ_TEST_REAL_NODE: process.execPath,
    AZ_TEST_DNS_STATES: JSON.stringify(Object.fromEntries(
      ['Domain', 'SPF', 'DKIM', 'DKIM2'].map(key => [key, { status: 'Verified' }])
    )),
    ...overrides
  };
  delete env.TURNSTILE_SITE_KEY;
  delete env.TURNSTILE_SECRET_KEY;
  const result = spawnSync('bash', [path.resolve(__dirname, '../../setup.sh'), stage], {
    env, encoding: 'utf8'
  });
  return { ...result, commands: readFileSync(log, 'utf8') };
}

test('verification skips completed checks and does not deploy resources', t => {
  const result = run(t, 'verify');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /All DNS checks verified/);
  assert.doesNotMatch(result.commands, /initiate-verification|functionapp|storage account create/);
});

test('pending DNS starts verification but blocks progression', t => {
  const result = run(t, 'verify', {
    AZ_TEST_DNS_STATES: JSON.stringify({
      Domain: { status: 'Verified' }, SPF: { status: 'NotStarted' },
      DKIM: { status: 'VerificationInProgress' }, DKIM2: { status: 'Verified' }
    })
  });
  assert.notEqual(result.status, 0);
  assert.match(result.commands, /--verification-type SPF/);
  assert.doesNotMatch(result.commands, /--verification-type (Domain|DKIM|DKIM2)\b/);
  assert.match(result.stderr, /DNS verification is incomplete/);
});

test('missing providers fail before provisioning with a recovery command', t => {
  const result = run(t, 'create', { AZ_TEST_PROVIDER_STATE: 'NotRegistered' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /az provider register --namespace Microsoft.Communication --wait/);
  assert.doesNotMatch(result.commands, /group create|extension add/);
});

test('enable and pause need no email secrets or provisioning permissions', t => {
  for (const [stage, enabled] of [['enable', true], ['pause', false]]) {
    const result = run(t, stage);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.commands, new RegExp(`SIGNUP_ENABLED=${enabled}`));
    assert.doesNotMatch(result.commands, /provider|extension|communication/);
  }
});

test('code-only recovery keeps storage and secrets untouched and leaves signup paused', t => {
  const configPath = path.resolve(__dirname, '../../../../public/subscription-config.js');
  const before = readFileSync(configPath, 'utf8');
  const result = run(t, 'redeploy');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.commands, /SIGNUP_ENABLED=false/);
  assert.match(result.commands, /npm ci --omit=dev/);
  assert.match(result.commands, /functionapp deployment source config-zip/);
  assert.match(result.commands, /readiness probe/);
  assert.doesNotMatch(result.commands, /SIGNUP_ENABLED=true|storage|communication|provider|list-key/);
  assert.match(result.stdout, /existing credentials and subscriber storage are unchanged/);
  assert.equal(readFileSync(configPath, 'utf8'), before);
});

test('failed recovery readiness does not report success or enable signup', t => {
  const result = run(t, 'redeploy', { AZ_TEST_READINESS_EXIT: '1' });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Code redeployed/);
  assert.doesNotMatch(result.commands, /SIGNUP_ENABLED=true/);
});

test('missing Function App stops code-only recovery before packaging', t => {
  const result = run(t, 'redeploy', { AZ_TEST_MISSING_APP: 'true' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Function App not found/);
  assert.doesNotMatch(result.commands, /npm ci|config-zip|readiness probe/);
});
