const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, copyFileSync, chmodSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function run(t, stage, overrides = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'email-dashboard-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const az = path.join(directory, 'az');
  copyFileSync(path.join(__dirname, 'fixtures/az'), az);
  chmodSync(az, 0o700);
  const log = path.join(directory, 'commands');
  const result = spawnSync('bash', [path.resolve(__dirname, '../../dashboard.sh'), stage], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${directory}:${process.env.PATH}`,
      AZURE_SUBSCRIPTION_ID: 'test', RESOURCE_GROUP: 'email',
      NAME: 'testemail', LOCATION: 'eastus', AZ_TEST_LOG: log, ...overrides
    }
  });
  return { ...result, commands: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

test('dashboard provisioning scopes identity and leaves collection disabled without changing signup or deploying code', t => {
  const result = run(t, 'provision');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.commands, /functionapp identity assign -g email -n testemail-subscriptions/);
  assert.match(result.commands, /--parameters name=testemail location=eastus collectorPrincipalId=00000000-0000-0000-0000-000000000001/);
  assert.match(result.commands, /EMAIL_MONITORING_ENABLED=false/);
  assert.match(result.commands, /EMAIL_MONITORING_STORAGE_ACCOUNT=testemailstore/);
  assert.match(result.commands, /EMAIL_MONITORING_RULE_ID=dcr-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
  assert.doesNotMatch(result.commands, /SIGNUP_ENABLED=|list-key|show-connection-string|config-zip|EMAIL_MONITORING_ENABLED=true/);
  assert.match(result.stdout, /monitoring remains DISABLED/);
});

test('missing prerequisites stop dashboard provisioning before changing the Function', t => {
  for (const overrides of [
    { AZ_TEST_PROVIDER_STATE: 'NotRegistered' },
    { AZ_TEST_MISSING_APP: 'true' },
    { AZ_TEST_TABLE_EXIT: '3' }
  ]) {
    const result = run(t, 'provision', overrides);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.commands, /appsettings set|identity assign|deployment group create/);
  }
});

test('failed infrastructure deployment never enables collection or reports success', t => {
  const result = run(t, 'provision', { AZ_TEST_DASHBOARD_DEPLOY_EXIT: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.commands, /EMAIL_MONITORING_ENABLED=false/);
  assert.doesNotMatch(result.commands, /EMAIL_MONITORING_ENABLED=true|EMAIL_MONITORING_ENDPOINT=/);
  assert.doesNotMatch(result.stdout, /Dashboard provisioned/);
});

test('dashboard enable requires configuration; enable and disable leave signup unchanged', t => {
  const missing = run(t, 'enable', { AZ_TEST_METRICS_SETTINGS: '' });
  assert.notEqual(missing.status, 0);
  assert.doesNotMatch(missing.commands, /appsettings set/);
  for (const [stage, enabled] of [['enable', true], ['disable', false]]) {
    const result = run(t, stage, { LOCATION: '' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.commands, new RegExp(`EMAIL_MONITORING_ENABLED=${enabled}`));
    assert.match(result.commands, /rest --method post .*\/syncfunctiontriggers/);
    assert.match(result.commands, new RegExp(`"Enabled":${enabled}`));
    assert.match(result.commands, /"FollowRedirects":false/);
    assert.match(result.commands, /"tags":\{"test":"preserve"\}/);
    assert.doesNotMatch(result.commands, /SIGNUP_ENABLED=|identity assign|deployment group create|provider show/);
  }
});

test('failed trigger sync is surfaced rather than reporting the collector ready', t => {
  const result = run(t, 'enable', { AZ_TEST_SYNC_EXIT: '1' });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Monitoring enabled/);
});

test('subscribe probe expects paused content or an unfollowed redirect according to the signup switch', t => {
  for (const [signup, status] of [['false', 503], ['true', 303]]) {
    const result = run(t, 'sync', {
      AZ_TEST_MONITORING_ENABLED: 'true', AZ_TEST_SIGNUP_ENABLED: signup
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.commands, new RegExp(`"ExpectedHttpStatusCode":${status}`));
    assert.equal(result.commands.includes('Subscriptions are not open yet.'), signup === 'false');
    assert.doesNotMatch(result.commands, /appsettings set/);
  }
  const disabled = run(t, 'sync');
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.doesNotMatch(disabled.commands, /rest --method put/);
});

test('probe configuration failure is surfaced without claiming monitoring is enabled', t => {
  const result = run(t, 'enable', { AZ_TEST_PROBE_UPDATE_EXIT: '1' });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Monitoring enabled/);
});
