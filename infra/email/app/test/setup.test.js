const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, copyFileSync, chmodSync, readFileSync, existsSync, rmSync } = require('node:fs');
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
  if (stage !== 'config') delete env.TURNSTILE_SITE_KEY;
  delete env.TURNSTILE_SECRET_KEY;
  let script = path.resolve(__dirname, '../../setup.sh');
  const configPath = path.join(directory, 'public/subscription-config.js');
  if (stage === 'config') {
    const scriptDirectory = path.join(directory, 'infra/email');
    mkdirSync(scriptDirectory, { recursive: true });
    mkdirSync(path.dirname(configPath));
    copyFileSync(script, path.join(scriptDirectory, 'setup.sh'));
    script = path.join(scriptDirectory, 'setup.sh');
    delete env.LOCATION;
    delete env.EMAIL_DATA_LOCATION;
  }
  const result = spawnSync('bash', [script, stage], {
    env, encoding: 'utf8'
  });
  return {
    ...result,
    commands: existsSync(log) ? readFileSync(log, 'utf8') : '',
    config: existsSync(configPath) ? readFileSync(configPath, 'utf8') : null
  };
}

test('config generates public values without secrets, provisioning, or deployment', t => {
  const result = run(t, 'config', { TURNSTILE_SITE_KEY: 'public-test-key' });
  assert.equal(result.status, 0, result.stderr);
  const window = {};
  require('node:vm').runInNewContext(result.config, { window });
  assert.equal(window.blogSubscription.endpoint, 'https://test.azurewebsites.net/api/subscribe');
  assert.equal(window.blogSubscription.turnstileSiteKey, 'public-test-key');
  assert.deepEqual(Object.keys(window.blogSubscription).sort(), ['endpoint', 'turnstileSiteKey']);
  assert.equal(result.commands, 'account set --subscription test\nfunctionapp show -g email -n testemail-subscriptions --query defaultHostName -o tsv\n');
  assert.match(result.stdout, /Generated public\/subscription-config.js/);
});

test('config requires the public site key before accessing Azure', t => {
  const result = run(t, 'config', { TURNSTILE_SITE_KEY: '' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Set TURNSTILE_SITE_KEY/);
  assert.equal(result.commands, '');
  assert.equal(result.config, null);
});

test('config does not generate a file when the app or hostname is missing', t => {
  for (const overrides of [
    { AZ_TEST_MISSING_APP: 'true' },
    { AZ_TEST_FUNCTION_HOST: '' },
    { AZ_TEST_FUNCTION_HOST: 'invalid.example/path' }
  ]) {
    const result = run(t, 'config', { TURNSTILE_SITE_KEY: 'public-test-key', ...overrides });
    assert.notEqual(result.status, 0);
    assert.equal(result.config, null);
    assert.doesNotMatch(result.stdout, /Generated public/);
  }
});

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
    if (enabled) assert.match(result.commands, /--allowed-origins https:\/\/nidiyan.com https:\/\/www.nidiyan.com/);
    else assert.doesNotMatch(result.commands, /cors add/);
  }
});

test('CORS repair allows both site origins without redeploying or enabling signup', t => {
  const result = run(t, 'cors', { LOCATION: '', EMAIL_DATA_LOCATION: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.commands, /--allowed-origins https:\/\/nidiyan.com https:\/\/www.nidiyan.com/);
  assert.doesNotMatch(result.commands, /config-zip|appsettings|storage|provider/);
});

test('code-only recovery keeps storage and secrets untouched and leaves signup paused', t => {
  const configPath = path.resolve(__dirname, '../../../../public/subscription-config.js');
  const before = readFileSync(configPath, 'utf8');
  const result = run(t, 'redeploy');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.commands, /SIGNUP_ENABLED=false/);
  assert.match(result.commands, /zip -qr [^\n]+ host.json package.json package-lock.json src\n/);
  assert.doesNotMatch(result.commands, /node_modules|npm ci/);
  const buildSettings = result.commands.indexOf('--settings SCM_DO_BUILD_DURING_DEPLOYMENT=true ENABLE_ORYX_BUILD=true');
  const removeOverride = result.commands.indexOf('--setting-names WEBSITE_RUN_FROM_PACKAGE');
  const deployment = result.commands.indexOf('functionapp deployment source config-zip');
  assert.ok(buildSettings >= 0 && removeOverride > buildSettings && deployment > removeOverride);
  assert.match(result.commands, /config-zip [^\n]+ --build-remote true/);
  assert.match(result.commands, /readiness probe/);
  assert.match(result.commands, /--allowed-origins https:\/\/nidiyan.com https:\/\/www.nidiyan.com/);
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

test('failed remote build stops recovery before readiness or success', t => {
  const result = run(t, 'redeploy', { AZ_TEST_DEPLOY_EXIT: '1' });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Code redeployed/);
  assert.doesNotMatch(result.commands, /readiness probe|SIGNUP_ENABLED=true/);
});

test('missing Function App stops code-only recovery before packaging', t => {
  const result = run(t, 'redeploy', { AZ_TEST_MISSING_APP: 'true' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Function App not found/);
  assert.doesNotMatch(result.commands, /npm ci|config-zip|readiness probe/);
});
