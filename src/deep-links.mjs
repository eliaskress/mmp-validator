import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { argumentEvidence, argumentName } from './link-flow.mjs';

const methods = {
  appsflyer: { universal: 'continue', scheme: 'handleOpen', launch: 'handleLaunchOptions' },
  branch: { universal: 'continue', scheme: 'application', launch: 'initSession' },
  adjust: { universal: 'processDeeplink', scheme: 'processDeeplink' },
  singular: { universal: 'start', scheme: 'start' },
};

const name = value => typeof value === 'string' && /^[A-Za-z_]\w*$/.test(value);
const symbol = value => typeof value === 'string' && /^(?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*(?:\((?:\w+:)*\))?$/.test(value);
const domain = value => typeof value === 'string' &&
  /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(value);

export function validateDeepLink(provider, policy) {
  if (!Object.hasOwn(methods, provider) || !policy || typeof policy.entitlements !== 'string' ||
      policy.entitlements.startsWith('/') || !policy.entitlements.endsWith('.entitlements') ||
      !Array.isArray(policy.domains) || !policy.domains.length || !policy.domains.every(domain) ||
      !symbol(policy.registration) || !symbol(policy.callback) || !symbol(policy.route) ||
      !name(policy.payload) || (provider === 'branch' && (!name(policy.error) || policy.error === policy.payload)) ||
      !Array.isArray(policy.ingress) || !policy.ingress.length || !policy.ingress.every(item =>
        item && Object.hasOwn(methods[provider], item.kind) && symbol(item.entry) && name(item.input))) {
    throw Error('Deep link policy requires a supported iOS provider, entitlements, domains, ingress, registration, callback, route and payload.');
  }
}

function entitlements(root, file, domains) {
  try {
    const path = realpathSync(resolve(root, file));
    if (!path.startsWith(root + sep) || !statSync(path).isFile() || statSync(path).size > 1024 * 1024) {
      return ['unresolved', 'Entitlements must be a regular file inside the checkout, up to 1 MiB'];
    }
    const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '--', path], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, maxBuffer: 2 * 1024 * 1024,
    }));
    const entries = plist['com.apple.developer.associated-domains'] ?? [];
    if (!Array.isArray(entries) || entries.some(entry => typeof entry !== 'string' || entry.includes('$'))) {
      return ['unresolved', 'Resolve the release build’s Associated Domains values'];
    }
    const missing = domains.filter(host => !entries.includes('applinks:' + host));
    return missing.length
      ? ['missing', 'Missing release Associated Domains entries for ' + missing.join(', ')]
      : ['verified', 'Declared hosts are present in the release entitlements file'];
  } catch {
    return ['unresolved', 'Cannot read the configured release entitlements file'];
  }
}

function matches(fn, selector) {
  return [fn.owner, fn.name].filter(Boolean).join('.') === selector ||
    [fn.owner, fn.signature].filter(Boolean).join('.') === selector;
}

function argument(node, index) {
  return node.children.find(item => item.kind === 'argument_list')?.children[index];
}

function ingressStatus(provider, ingress, argument, input, state, path) {
  if (!state.certain || path.length !== 1) return 'unresolved';
  if (provider === 'adjust') {
    if (argument?.kind !== 'adjustLink') return 'unresolved';
    const expected = ingress.kind === 'universal' ? 'webpageURL' : 'input';
    return argument.source === input && argument.via === expected ? 'verified' : 'incorrect';
  }
  if (provider === 'singular') {
    if (argument?.kind !== 'singularConfig') return 'unresolved';
    const key = ingress.kind === 'universal' ? 'userActivity' : 'openUrl';
    if (!Object.hasOwn(argument, key)) return 'missing';
    if (argument[key]?.kind !== 'input') return 'unresolved';
    return argument[key].source === input ? 'verified' : 'incorrect';
  }
  return argument?.kind !== 'input' ? 'unresolved' : argument.source === input ? 'verified' : 'incorrect';
}

export function checkDeepLinks({ provider, policy, root, functions, add, analyze, sourceComplete, hasImport }) {
  const check = (id, status, detail, path) => add('deeplink.' + id, status, detail, path);
  check('entitlements', ...entitlements(root, policy.entitlements, policy.domains));
  const getFunction = selector => {
    const matching = functions.filter(fn => matches(fn, selector));
    return matching.length === 1 ? matching[0] : undefined;
  };
  const route = getFunction(policy.route);
  const callback = getFunction(policy.callback);

  // A match must use a parameter of the actual configured entry point.
  const forwarded = [];
  let unknownIngress = false;
  for (const ingress of policy.ingress) {
    const entry = getFunction(ingress.entry);
    const matchesIngress = [];
    const complete = analyze(ingress.entry, (call, node, state, path) => {
      const supported = call.method === methods[provider][ingress.kind] ||
        (provider === 'adjust' && call.method === 'processAndResolve');
      if (call.provider !== provider || !supported) return;
      const index = provider === 'branch' && ingress.kind === 'scheme' ? 1 : 0;
      if (provider === 'branch' && ingress.kind === 'scheme' &&
          !/ label=open(?:\s|$)/.test(argument(node, index)?.text ?? '')) return;
      const actual = argumentEvidence(node, index, state).value;
      const status = ingressStatus(provider, ingress, actual, ingress.input, state, path);
      matchesIngress.push({ status, path });
    });
    if (!hasImport || !entry?.parameters.has(ingress.input) || !complete || !sourceComplete) unknownIngress = true;
    if (!matchesIngress.length) forwarded.push({ status: 'missing' });
    else forwarded.push(...matchesIngress);
  }
  const problem = forwarded.find(item => item.status === 'incorrect')
    ?? (unknownIngress ? { status: 'unresolved' } : forwarded.find(item => item.status !== 'verified'));
  check('forwarding', problem?.status ?? 'verified', problem
    ? 'Check that each declared entry forwards its input to the provider SDK'
    : 'All declared entries forward their input to the provider SDK', problem?.path ?? forwarded[0]?.path);

  let registrationPath;
  let ambiguousRegistration = false;
  const registrationComplete = analyze(policy.registration, (call, node, state, path) => {
    if (['branch', 'singular'].includes(provider) && callback && call.destination === callback && state.linkCallback && state.certain) {
      const { parameters, depth } = state.linkCallback;
      if (path.length === depth && parameters?.length === (provider === 'branch' ? 2 : 1) &&
          parameters.every((name, index) => name && name === argumentName(node, index))) registrationPath = path;
      else ambiguousRegistration = true;
      return true;
    }
    if (provider === 'adjust' && call.provider === 'adjust' && call.method === 'initSdk') {
      const config = argumentEvidence(node, 0, state).value;
      if (config?.kind !== 'adjustConfig') ambiguousRegistration = true;
      else if (config.owner && config.owner === callback?.owner &&
          callback.name === 'adjustDeferredDeeplinkReceived' && state.certain) registrationPath = path;
      else if (Object.hasOwn(config, 'owner')) ambiguousRegistration = true;
    }
    if (provider === 'singular' && call.provider === 'singular' && call.method === 'start') {
      const config = argumentEvidence(node, 0, state).value;
      if (config?.kind !== 'singularConfig') ambiguousRegistration = true;
      else if (config.handlerSymbol && callback && callback.parameters.size === 1 &&
          matches(callback, config.handlerSymbol) && state.certain) registrationPath = path;
      else if (Object.hasOwn(config, 'handler') && !config.handler) ambiguousRegistration = true;
    }
    if (provider === 'appsflyer' && call.method === 'deepLinkDelegate') {
      if (callback?.name === 'didResolveDeepLink' && call.delegateOwner === callback.owner && state.certain) registrationPath = path;
      else ambiguousRegistration = true;
    }
  });
  check('callback', hasImport && registrationPath && sourceComplete && registrationComplete && !ambiguousRegistration ? 'verified'
    : !hasImport || ambiguousRegistration || !sourceComplete || !registrationComplete || !callback ? 'unresolved' : 'missing',
  {
    branch: 'Trace Branch session callback to the configured handler',
    appsflyer: 'Trace AppsFlyer delegate registration to didResolveDeepLink',
    adjust: 'Verify the config passed to Adjust registers the deferred deep-link delegate',
    singular: 'Verify the config passed to Singular connects the configured handler',
  }[provider], registrationPath);

  const paths = [];
  const required = {
    branch: [policy.error + '==nil', policy.payload + '.branchClicked'],
    appsflyer: [policy.payload + '.status==.found'],
    adjust: [policy.payload + '!=nil'],
    singular: [],
  }[provider];
  const resolved = analyze(policy.callback, (call, node, state, path) => {
    if (route && call.destination === route) {
      const { value } = argumentEvidence(node, 0, state);
      const guarded = required.every(guard => state.guards.has(guard)) ||
        (provider === 'adjust' && value?.kind === 'input' && value.source === policy.payload && value.guarded);
      const expectedKind = provider === 'singular' ? 'singularLink' : 'input';
      paths.push({ direct: path.length === 1, path, payload: value?.kind === expectedKind ? value.source : undefined,
        guarded: provider === 'singular' ? Boolean(value?.guarded && value.kind === 'singularLink' &&
          value.source === policy.payload) : guarded,
        certain: state.certain });
      return true;
    }
  });
  const complete = sourceComplete && resolved && callback?.parameters.has(policy.payload) &&
    (provider !== 'branch' || callback.parameters.has(policy.error)) && route;
  const wrongPayload = complete && paths.find(item => item.direct && item.certain && item.payload && item.payload !== policy.payload);
  const routing = !complete ? 'unresolved' : wrongPayload ? 'incorrect' : !paths.length ? 'missing'
    : paths.every(item => item.direct && item.certain && item.payload === policy.payload) ? 'verified' : 'unresolved';
  check('routing', routing, 'Trace the callback payload into the configured destination router', wrongPayload?.path ?? paths[0]?.path);

  const unguarded = complete && paths.find(item => item.direct && item.certain && !item.guarded);
  const guardStatus = unguarded ? 'incorrect' : routing !== 'verified' || !paths.every(item => item.guarded) ? 'unresolved' : 'verified';
  check('fallback', guardStatus, {
    branch: 'Route only after checking for a Branch link click and no SDK error',
    appsflyer: 'Route only after checking that the AppsFlyer result status is found',
    adjust: 'Route only after checking that Adjust supplied a deferred URL',
    singular: 'Route only after unwrapping the URL returned by getDeepLink',
  }[provider], unguarded?.path ?? paths[0]?.path);
}
