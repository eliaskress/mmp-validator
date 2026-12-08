import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { scan } from '../src/scan.mjs';

const examples = new URL('../examples/', import.meta.url);
const policy = JSON.parse(readFileSync(new URL('policy.json', examples)));
const has = (report, id, status) => report.findings.some(f => f.id === id && f.status === status);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mmp-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(examples, root, { recursive: true });
  return {
    root,
    edit(file, before, after) {
      const path = join(root, 'Sources', file);
      const source = readFileSync(path, 'utf8');
      assert.ok(source.includes(before));
      writeFileSync(path, source.replace(before, after));
    },
  };
}

test('both providers trace the clean cross-file fixture and retain path evidence', t => {
  const { root } = fixture(t);
  const result = scan(root, policy);
  assert.equal(result.coverage.status, 'complete');
  assert.ok(result.findings.every(f => f.status === 'verified'));
  for (const provider of ['appsflyer', 'adjust']) {
    const purchase = result.findings.find(f => f.id === provider + '.purchase.success');
    assert.deepEqual(purchase.path.map(e => e.symbol), ['Checkout.paymentConfirmed', 'Analytics.trackPurchase']);
  }
});

test('wrong trigger, wrong payload and consent bypass surface independently', t => {
  const { root, edit } = fixture(t);
  edit('Checkout.swift', 'func payTapped() {}', 'func payTapped() { Analytics.trackPurchase() }');
  edit('Analytics.swift', '"af_revenue": 10', '"af_revenue": "10"');
  edit('App.swift', 'guard consentGranted else { return }', '');
  const result = scan(root, policy);
  assert.ok(has(result, 'appsflyer.purchase.disallowed', 'incorrect'));
  assert.ok(has(result, 'adjust.purchase.disallowed', 'incorrect'));
  assert.ok(has(result, 'appsflyer.purchase.field.af_revenue', 'incorrect'));
  assert.ok(has(result, 'appsflyer.startup.trigger', 'incorrect'));
  assert.ok(has(result, 'adjust.startup.trigger', 'verified'));
});

test('conditional source and dynamic calls remain unresolved', t => {
  const { root, edit } = fixture(t);
  edit('Checkout.swift', 'func paymentCanceled() {}', 'func paymentCanceled() { callback() }');
  let result = scan(root, policy);
  assert.ok(has(result, 'appsflyer.purchase.disallowed', 'unresolved'));
  edit('Analytics.swift', 'import AppsFlyerLib', '#if DEBUG\nimport AppsFlyerLib\n#endif');
  result = scan(root, policy);
  assert.equal(result.coverage.status, 'incomplete');
  assert.ok(has(result, 'appsflyer.presence.logEvent', 'unresolved'));
});

test('the mobile app resolves its readiness closure, immutable receiver and purchase triggers', t => {
  const app = new URL('../mobile-test-app/', import.meta.url);
  const appPolicy = JSON.parse(readFileSync(new URL('validator-policy.json', app)));
  const root = mkdtempSync(join(tmpdir(), 'mmp-mobile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('Integration/', app), join(root, 'Integration'), { recursive: true });

  const clean = scan(root, appPolicy);
  assert.equal(clean.coverage.status, 'complete');
  assert.equal(clean.findings.length, 27);
  assert.ok(clean.findings.every(f => f.status === 'verified'));
  assert.ok(clean.findings.some(f => f.id === 'appsflyer.startup.trigger' &&
    f.path.some(step => step.symbol === 'Analytics.handleReadiness')));

  const checkout = join(root, 'Integration', 'Checkout.swift');
  const source = readFileSync(checkout, 'utf8');
  const seededBug = source.replace('public func payTapped() {', 'public func payTapped() {\n        analytics.trackAppsFlyerPurchase()');
  writeFileSync(checkout, seededBug);
  const broken = scan(root, appPolicy);
  assert.ok(has(broken, 'appsflyer.purchase.disallowed', 'incorrect'));
  for (const provider of ['adjust', 'branch', 'singular']) {
    assert.ok(has(broken, provider + '.purchase.disallowed', 'verified'));
  }

  const ambiguous = source.replace('public func paymentConfirmed()', 'public func paymentConfirmed(analytics: Any)');
  writeFileSync(checkout, ambiguous);
  assert.ok(has(scan(root, appPolicy), 'appsflyer.purchase.success', 'unresolved'));
});

test('Branch and Singular detect early purchase and a missing consent guard', t => {
  const app = new URL('../mobile-test-app/', import.meta.url);
  const policy = JSON.parse(readFileSync(new URL('validator-policy.json', app)));
  const root = mkdtempSync(join(tmpdir(), 'mmp-branch-singular-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('Integration/', app), join(root, 'Integration'), { recursive: true });
  const checkout = join(root, 'Integration', 'Checkout.swift');
  writeFileSync(checkout, readFileSync(checkout, 'utf8').replace('public func payTapped() {',
    'public func payTapped() {\n        analytics.trackBranchPurchase()\n        analytics.trackSingularPurchase()'));
  const analytics = join(root, 'Integration', 'Analytics.swift');
  writeFileSync(analytics, readFileSync(analytics, 'utf8')
    .replace('import Singular\n', '')
    .replace('private func startSingularIfAllowed() {\n        guard consentGranted else { return }', 'private func startSingularIfAllowed() {')
    .replace('currency: "USD", amount: 19.95', 'currency: "USD", amount: amount'));
  writeFileSync(join(root, 'Bridge.h'), '#import <Singular/Singular.h>\n');
  const findings = scan(root, { ...policy, bridgingHeader: 'Bridge.h' });
  assert.ok(has(findings, 'branch.purchase.disallowed', 'incorrect'));
  assert.ok(has(findings, 'singular.purchase.disallowed', 'incorrect'));
  assert.ok(has(findings, 'singular.startup.trigger', 'incorrect'));
  assert.ok(has(findings, 'singular.purchase.field.amount', 'unresolved'));
});

const deepLinks = new URL('../examples/deep-links/', import.meta.url);
const linkPolicy = JSON.parse(readFileSync(new URL('policy.json', deepLinks)));
const linkIds = ['entitlements', 'forwarding', 'callback', 'routing', 'fallback'];

test('Branch and OneLink each verify all five deep-link checks in the clean fixture', () => {
  const report = scan(fileURLToPath(deepLinks), linkPolicy);
  for (const provider of ['branch', 'appsflyer']) {
    for (const id of linkIds) assert.ok(has(report, provider + '.deeplink.' + id, 'verified'));
  }
});

test('deep-link checks catch missing domains, wrong input, disconnected callbacks, dropped routing and missing guards', t => {
  const root = mkdtempSync(join(tmpdir(), 'mmp-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(deepLinks, root, { recursive: true });
  const source = join(root, 'Sources', 'Links.swift');
  const original = readFileSync(source, 'utf8');
  const upgrade = (before, after, id, status) => {
    assert.ok(original.includes(before), before);
    writeFileSync(source, original.replace(before, after));
    assert.ok(has(scan(root, linkPolicy), id, status), id);
  };
  const plist = join(root, 'Fixture.entitlements');
  const originalPlist = readFileSync(plist, 'utf8');
  writeFileSync(plist, originalPlist.replace('applinks:branch.example.test', 'webcredentials:branch.example.test'));
  assert.ok(has(scan(root, linkPolicy), 'branch.deeplink.entitlements', 'missing'));
  writeFileSync(plist, originalPlist);

  upgrade('Branch.getInstance().continue(activity)', 'Branch.getInstance().continue(app)', 'branch.deeplink.forwarding', 'incorrect');
  upgrade('AppsFlyerLib.shared().handleOpen(url, options: options)', '', 'appsflyer.deeplink.forwarding', 'missing');
  upgrade('self?.handle(payload, error)', '', 'branch.deeplink.callback', 'missing');
  upgrade('AppsFlyerLib.shared().deepLinkDelegate = self', '', 'appsflyer.deeplink.callback', 'missing');
  upgrade('self?.handle(payload, error)', 'self?.handle(error, payload)', 'branch.deeplink.callback', 'unresolved');
  upgrade('DestinationRouter.openBranch(payload)', '', 'branch.deeplink.routing', 'missing');
  upgrade('DestinationRouter.openOneLink(result)', '', 'appsflyer.deeplink.routing', 'missing');
  upgrade('guard payload?["+clicked_branch_link"] as? Bool == true else { return }', 'guard payload != nil else { return }', 'branch.deeplink.fallback', 'incorrect');
  upgrade('guard result.status == .found else { return }', '', 'appsflyer.deeplink.fallback', 'incorrect');
  upgrade('guard result.status == .found else { return }', 'guard externalPolicy(result) else { return }',
    'appsflyer.deeplink.fallback', 'unresolved');
});

const parityLinks = new URL('../examples/deep-links-parity/', import.meta.url);
const parityPolicy = JSON.parse(readFileSync(new URL('policy.json', parityLinks)));

test('Adjust and Singular each verify the five deep-link checks', () => {
  const report = scan(fileURLToPath(parityLinks), parityPolicy);
  for (const provider of ['adjust', 'singular']) {
    assert.deepEqual(report.findings.filter(f => f.provider === provider && f.id.includes('.deeplink.'))
      .map(f => [f.id, f.status]), [...linkIds].map(id => [provider + '.deeplink.' + id, 'verified']));
  }
});

test('Adjust and Singular detect failures independently at all five deep-link stages', t => {
  const root = mkdtempSync(join(tmpdir(), 'mmp-parity-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(parityLinks, root, { recursive: true });
  const source = join(root, 'Sources', 'Links.swift');
  const original = readFileSync(source, 'utf8');
  const mutate = (before, after, id, status) => {
    assert.ok(original.includes(before), before);
    writeFileSync(source, original.replace(before, after));
    assert.ok(has(scan(root, parityPolicy), id, status), id + ' expected ' + status);
  };

  const plist = join(root, 'Fixture.entitlements');
  const originalPlist = readFileSync(plist, 'utf8');
  writeFileSync(plist, originalPlist.replaceAll('applinks:', 'webcredentials:'));
  const wrongDomains = scan(root, parityPolicy);
  assert.ok(has(wrongDomains, 'adjust.deeplink.entitlements', 'missing'));
  assert.ok(has(wrongDomains, 'singular.deeplink.entitlements', 'missing'));
  writeFileSync(plist, originalPlist);

  mutate('ADJDeeplink(deeplink: url)', 'ADJDeeplink(deeplink: app)', 'adjust.deeplink.forwarding', 'incorrect');
  mutate('Adjust.processDeeplink(link)', 'Adjust.processAndResolve(link) { _ in }', 'adjust.deeplink.forwarding', 'verified');
  mutate('config.userActivity = activity', 'config.userActivity = app', 'singular.deeplink.forwarding', 'incorrect');
  mutate('config.openUrl = url', '', 'singular.deeplink.forwarding', 'missing');
  mutate('config?.delegate = self', 'let unused = ADJConfig(appToken: "fixture", environment: ADJEnvironmentSandbox)\n        unused?.delegate = self',
    'adjust.deeplink.callback', 'missing');
  mutate('config?.delegate = self', 'config?.delegate = self\n        if consentGranted { config?.delegate = nil }',
    'adjust.deeplink.callback', 'unresolved');
  mutate('config.singularLinksHandler = { [weak self] params in\n            self?.resolved(params)\n        }',
    'let unused = SingularConfig(apiKey: "fixture", andSecret: "fixture")\n        unused.singularLinksHandler = resolved',
    'singular.deeplink.callback', 'missing');
  mutate('config.singularLinksHandler = { [weak self] params in\n            self?.resolved(params)\n        }',
    'config.singularLinksHandler = resolved', 'singular.deeplink.callback', 'verified');
  mutate('DestinationRouter.openAdjust(destination)', '', 'adjust.deeplink.routing', 'missing');
  mutate('DestinationRouter.openSingular(destination)', '', 'singular.deeplink.routing', 'missing');
  mutate('guard let destination = url else { return false }', 'let destination = url', 'adjust.deeplink.fallback', 'incorrect');
  mutate('guard let destination = params?.getDeepLink() else { return }', 'let destination = params?.getDeepLink()',
    'singular.deeplink.fallback', 'incorrect');
});
