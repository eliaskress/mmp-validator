import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { checkDeepLinks, validateDeepLink } from './deep-links.mjs';
import { applyLinkAssignment, argumentEvidence, linkValue } from './link-flow.mjs';

export const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const profiles = {
  appsflyer: {
    major: 7, module: 'AppsFlyerLib', startup: 'start',
    required: ['initialize', 'registerSessionReadyListener', 'start'], event: 'logEvent',
  },
  branch: {
    major: 3, module: 'BranchSDK', startup: 'initSession',
    required: ['initSession'], event: 'logEvent',
  },
  singular: {
    major: 12, module: 'Singular', startup: 'start',
    required: ['start'], event: 'customRevenue',
  },
  adjust: {
    major: 5, module: 'AdjustSdk', startup: 'initSdk',
    required: ['initSdk'], event: 'trackEvent',
  },
};

function parseTree(dump) {
  const root = { children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const line of dump.split('\n')) {
    const match = /^( +)\(([a-z_]+)\b/.exec(line);
    if (!match) continue;
    const indent = match[1].length;
    while (stack.at(-1).indent >= indent) stack.pop();
    const text = line.trim().replace(/^\(original_init=/, '(');
    const kind = /^\(([a-z_]+)\b/.exec(text)[1];
    const node = { kind, text: normalizeSyntax(kind, text), children: [] };
    stack.at(-1).node.children.push(node);
    stack.push({ indent, node });
  }
  normalizeChildren(root);
  return root;
}

function normalizeSyntax(kind, text) {
  // Swift 6 quotes identifier attributes and spells a few binding nodes differently.
  if (kind === 'unresolved_decl_ref_expr' || kind === 'overloaded_decl_ref_expr') {
    return text.replace(/ name="([\w!=]+)"/, ' name=$1');
  }
  if (kind === 'unresolved_member_expr') return text.replace(/ name="(\w+)"/, " name='$1'");
  if (kind === 'unresolved_dot_expr') return text.replace(/ field="(\w+)"/, " field '$1'");
  if (kind === 'argument') return text.replace(/ label="(\w+)"/, ' label=$1');
  if (kind === 'argument_list') return text.replace(/ labels="([\w:]+)"/, ' labels=$1');
  if (kind === 'pattern_named') return text.replace(/^\(pattern_named "(\w+)"/, "(pattern_named '$1'");
  return text;
}

function normalizeChildren(node) {
  // A parser dump can show an initializer twice. Keep the original expression.
  node.children = node.children.flatMap(child => {
    if (child.kind === 'processed_init') return [];
    normalizeChildren(child);
    if (child.kind === 'conditions' && child.text.startsWith('(conditions=array')) return child.children;
    if (child.kind === 'pattern_binding' && /\bkind=let\b/.test(child.text)) child.kind = 'pattern_let';
    return [child];
  });
}

function* nodes(node) {
  yield node;
  for (const child of node.children) yield* nodes(child);
}

const decl = node => /\bname="?([\w]+)\b/.exec(node?.text ?? '')?.[1];
const field = node => / field '([\w]+)'/.exec(node?.text ?? '')?.[1];
const lineOf = node => /range=\[.*?:(\d+):\d+ -/.exec(node.text)?.[1];
const literal = node => /^.*? value="([A-Za-z0-9_-]+)" /.exec(node?.text ?? '')?.[1];

function branchEvent(node) {
  if (node?.kind !== 'call_expr') return;
  const [receiver, argumentsNode] = node.children;
  if (field(receiver) !== 'standardEvent' || decl(receiver.children[0]) !== 'BranchEvent') return;
  const argument = argumentsNode?.children[0]?.children[0];
  return argument?.kind === 'unresolved_member_expr' ? /name='(\w+)'/.exec(argument.text)?.[1] : undefined;
}

function callee(call, branchEvents) {
  const receiver = call.children[0];
  const method = field(receiver);
  const base = receiver?.children[0];
  if (base?.kind === 'call_expr') {
    const shared = base.children[0];
    if (['initSession', 'continue', 'application'].includes(method) && field(shared) === 'getInstance' && decl(shared.children[0]) === 'Branch') {
      return { provider: 'branch', method };
    }
    if (method === 'logEvent') {
      const event = branchEvent(base);
      if (event) return { provider: 'branch', method, event };
    }
    if (field(shared) === 'shared' && decl(shared.children[0]) === 'AppsFlyerLib') {
      return { provider: 'appsflyer', method };
    }
  }
  if (method === 'logEvent' && branchEvents?.has(decl(base))) {
    return { provider: 'branch', method, event: branchEvents.get(decl(base)) };
  }
  if (decl(base) === 'Singular') return { provider: 'singular', method };
  if (decl(base) === 'Adjust') return { provider: 'adjust', method };
  const owner = base?.kind === 'bind_optional_expr' && decl(base.children[0]) === 'self' ? 'self' : decl(base);
  return { owner, method: method ?? decl(receiver), qualified: Boolean(method) };
}

function collectFunctions(tree, file) {
  const result = [];
  function walk(node, owner = '', members = new Map()) {
    const type = /^(?:class|struct|enum|extension)_decl$/.test(node.kind)
      ? /\] "?(\w+)/.exec(node.text)?.[1] : null;
    if (type) {
      members = new Map();
      const immutable = new Set(node.children.filter(child => child.kind === 'var_decl' && /\blet\)$/.test(child.text))
        .map(child => /\] "(\w+)"/.exec(child.text)?.[1]));
      for (const child of node.children.filter(child => child.kind === 'pattern_binding_decl')) {
        const typed = child.children.find(pattern => pattern.kind === 'pattern_typed');
        const name = /pattern_named '(\w+)'/.exec(typed?.children[0]?.text ?? '')?.[1];
        const declaredType = typed?.children[1];
        const component = declaredType?.children[0];
        const memberType = declaredType?.kind === 'type_unqualified_ident'
          ? / id="(\w+)"/.exec(declaredType.text)?.[1]
          : declaredType?.kind === 'type_ident' && declaredType.children.length === 1
            ? / id='(\w+)'/.exec(component?.text ?? '')?.[1]
            : undefined;
        if (immutable.has(name) && memberType) members.set(name, memberType);
      }
    }
    if (node.kind === 'func_decl') {
      const signature = /\] "([\w]+\([^"]*\))"/.exec(node.text)?.[1];
      const name = signature?.split('(')[0];
      const body = node.children.find(child => child.kind === 'brace_stmt') ??
        (node.children.some(child => child.kind === 'call_expr') ? { kind: 'brace_stmt', children: node.children.filter(child => child.kind === 'call_expr') } : null);
      if (name && body) result.push({ name, signature, owner, body, file, members,
        parameters: new Set(node.children.filter(child => child.kind === 'parameter_list')
          .flatMap(child => child.children.map(parameter => /parameter "(\w+)"/.exec(parameter.text)?.[1]))),
        line: Number(lineOf(node) ?? 1) });
      return;
    }
    for (const child of node.children) walk(child, type ? [owner, type].filter(Boolean).join('.') : owner, members);
  }
  walk(tree);
  return result;
}

function sources(root, entries) {
  const files = new Set();
  function walk(path) {
    const actual = realpathSync(path);
    if (actual !== root && !actual.startsWith(root + sep)) throw Error('Source must stay inside the checkout.');
    const info = statSync(actual);
    if (!info.isDirectory()) {
      if (info.isFile() && actual.endsWith('.swift')) files.add(actual);
      return;
    }
    for (const entry of readdirSync(actual, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || /^(?:tests?|uitests|pods|build|vendor)$/i.test(entry.name)) continue;
      if (entry.isDirectory() || entry.isFile()) walk(resolve(actual, entry.name));
    }
  }
  for (const entry of entries) walk(resolve(root, entry));
  return [...files].sort();
}

function validate(config) {
  const identifiers = value => Array.isArray(value) && value.every(x => typeof x === 'string' && /^[\w.]+$/.test(x));
  if (config?.platform !== 'ios' || typeof config.target !== "string" || !/^[\w.-]+$/.test(config.target) ||
      !Array.isArray(config.sources) || !config.sources.length ||
      !config.sources.every(x => typeof x === 'string' && x && !x.startsWith('/')) ||
      !config.providers || !Object.keys(config.providers).length) throw Error('Specify an iOS target, source paths and provider policies.');
  for (const [id, policy] of Object.entries(config.providers)) {
    if (!Object.hasOwn(profiles, id) || !policy || typeof policy.version !== 'string' ||
        !/^\d+\.\d+\.\d+$/.test(policy.version) || !identifiers(policy.startup) || !policy.startup.length ||
        !identifiers(policy.guards ?? []) || (policy.readinessGuard !== undefined && !identifiers([policy.readinessGuard]))) throw Error('Invalid provider policy. Use an exact SDK version and startup symbols.');
    if (policy.deepLink !== undefined) validateDeepLink(id, policy.deepLink);
    if (policy.purchase && (!/^[\w-]+$/.test(policy.purchase.event ?? '') ||
        !identifiers(policy.purchase.success) || !policy.purchase.success.length ||
        !identifiers(policy.purchase.disallowed ?? []) ||
        Object.entries(policy.purchase.fields ?? {}).some(([key, type]) =>
          !identifiers([key]) || !['number', 'string', 'boolean'].includes(type)))) throw Error('Invalid purchase policy.');
  }
}

function branchClickGuard(node) {
  const [expression, ...condition] = node.children;
  const operator = condition.at(-2);
  const expected = condition.at(-1);
  const cast = condition.slice(0, -2);
  if (!cast.length ||
      !cast.every(part => part.kind === 'conditional_checked_cast_expr') ||
      !/ name=== function_ref=/.test(operator?.text ?? '') ||
      expected?.kind !== 'boolean_literal_expr' || !/ value=true /.test(expected.text)) return;
  const subscript = expression?.kind === 'optional_evaluation_expr' ? expression.children[0] : expression;
  const binding = subscript?.children[0];
  const key = subscript?.children[1]?.children[0]?.children[0];
  const payload = decl(binding?.children[0]);
  if (subscript?.kind === 'subscript_expr' && binding?.kind === 'bind_optional_expr' && payload &&
      key?.kind === 'string_literal_expr' && key.text.includes(' value="+clicked_branch_link" ')) return payload + '.branchClicked';
}

function comparisonGuard(node) {
  if (node.kind !== 'sequence_expr') return;
  if (node.children.length !== 3) return branchClickGuard(node);
  const [left, op, right] = node.children;
  const operator = / name=(==|!=) function_ref=/.exec(op.text)?.[1];
  if (!operator) return;
  if (left.kind === 'unresolved_decl_ref_expr') {
    if (right.kind === 'nil_literal_expr') return decl(left) + operator + 'nil';
    if (right.kind === 'unresolved_member_expr' && operator === '==') return true;
  }
  if (operator === '==' && field(left) === 'status' && decl(left.children[0]) &&
      right.kind === 'unresolved_member_expr' && / name='found' /.test(right.text)) {
    return decl(left.children[0]) + '.status==.found';
  }
}

function simpleConditions(statement) {
  const conditions = statement.children.filter(child => child.kind !== 'brace_stmt');
  const recognized = conditions.length > 0 && conditions.every(child => {
    if (child.kind === 'unresolved_decl_ref_expr') return true;
    if (child.kind === 'prefix_unary_expr') {
      return /name=! function_ref=/.test(child.children[0]?.text ?? '') &&
        child.children[1]?.children[0]?.children[0]?.kind === 'unresolved_decl_ref_expr';
    }
    return Boolean(comparisonGuard(child));
  });
  const guards = conditions.flatMap(child => {
    if (child.kind === 'unresolved_decl_ref_expr') {
      return [...child.text.matchAll(/\bname=(\w+) function_ref=/g)].map(match => match[1]);
    }
    const comparison = comparisonGuard(child);
    return typeof comparison === 'string' ? [comparison] : [];
  });
  return { recognized, guards };
}

function analyze(functions, root, observe, link = false) {
  const symbol = fn => [fn.owner, fn.name].filter(Boolean).join('.');
  const active = new Set();
  const budget = { remaining: 15000, incomplete: false };

  function visit(fn, state, chain) {
    if (active.has(fn) || chain.length >= 64) { budget.incomplete = true; return; }
    active.add(fn);
    const trail = [...chain, { symbol: symbol(fn), file: fn.file, line: fn.line }];
    const local = { linkValues: new Map(), linkCallback: state.linkCallback, branchEvents: new Map(), events: new Map(), guards: new Set(state.guards), ready: state.ready, certain: state.certain, initialized: state.initialized };
    walk(fn.body, local);
    active.delete(fn);

    function followLinkCallback(callback, context) {
      const parameters = callback.children.find(child => child.kind === 'parameter_list')?.children
        .map(child => /parameter "(\w+)"/.exec(child.text)?.[1]);
      walk(callback, { ...context, linkCallback: { parameters, depth: trail.length }, guards: new Set(context.guards) });
    }

    function walk(node, context) {
      if (--budget.remaining < 0) { budget.incomplete = true; return; }
      if (node.kind === 'brace_stmt') {
        // Local event declarations are scoped to this block.
        const block = { ...context, linkValues: new Map(context.linkValues), branchEvents: new Map(context.branchEvents) };
        for (const [index, child] of node.children.entries()) {
          if (child.kind === 'pattern_binding_decl') {
            const name = /pattern_named '(\w+)'/.exec(child.children[0]?.text ?? '')?.[1];
            const declaration = node.children[index + 1];
            const event = branchEvent(child.children[1]);
            block.branchEvents.delete(name);
            const value = linkValue(child.children[1], block);
            if (name) block.linkValues.set(name, { kind: 'unknown' });
            if (declaration?.kind === 'var_decl' && /\blet\)$/.test(declaration.text) &&
                /\] "(\w+)"/.exec(declaration.text)?.[1] === name) {
              if (event) {
                block.branchEvents.set(name, event);
                continue;
              }
              if (value && value.kind !== 'unknown') {
                block.linkValues.set(name, value);
                continue;
              }
            }
          }
          walk(child, block);
          if (child.kind === 'return_stmt' || child.kind === 'throw_stmt') break;
        }
        return block;
      }
      if (node.kind === 'guard_stmt' || node.kind === 'if_stmt') {
        const blocks = node.children.filter(child => child.kind === 'brace_stmt');
        const { recognized, guards } = simpleConditions(node);
        if (node.kind === 'guard_stmt') {
          if (blocks[0]) walk(blocks[0], { ...context, guards: new Set(context.guards), certain: false });
          const binding = node.children.find(child => child.kind === 'pattern');
          const name = /pattern_named '([\w]+)'/.exec(binding ? ([...nodes(binding)].find(child => child.kind === 'pattern_named')?.text ?? '') : '')?.[1];
          const token = binding && adjustToken(binding.children.find(child => child.kind === 'call_expr'));
          if (recognized) guards.forEach(guard => context.guards.add(guard));
          else if (name && node.children.length === 2 && binding.children[0]?.kind === 'pattern_let') {
            const value = linkValue(binding.children[1], context);
            if (token) context.events.set(name, token);
            else if (value && value.kind !== 'unknown') context.linkValues.set(name, { ...value, guarded: true });
            else context.certain = false;
          } else context.certain = false;
        } else {
          const arms = [
            blocks[0] && walk(blocks[0], { ...context, guards: new Set([...context.guards, ...guards]), certain: context.certain && recognized }),
            blocks[1] && walk(blocks[1], { ...context, guards: new Set(context.guards), certain: false }),
          ];
          const alternative = node.children.at(-1);
          if (!blocks[1] && alternative?.kind === 'if_stmt') {
            const elseContext = { ...context, linkValues: new Map(context.linkValues), guards: new Set(context.guards), certain: false };
            walk(alternative, elseContext);
            arms.push(elseContext);
          }
          for (const [name, value] of context.linkValues) {
            if (arms.some(arm => arm && arm.linkValues.get(name) !== value)) context.linkValues.set(name, { kind: 'unknown' });
          }
        }
        return;
      }
      if (node.kind === 'assign_expr' || node.kind === 'sequence_expr') {
        const [target, operator, value] = node.children;
        const name = decl(target);
        const branchProperty = field(target);
        if (operator?.kind === 'assign_expr' && applyLinkAssignment(target, value, context, fn.owner)) return;
        if (branchProperty === 'deepLinkDelegate' && operator?.kind === 'assign_expr' &&
            callee({ children: [target] }).provider === 'appsflyer') {
          if (link) observe({ provider: 'appsflyer', method: 'deepLinkDelegate', delegateOwner: decl(value) === 'self' ? fn.owner : null },
            node, context, trail);
          return;
        }
        if (node.children.length === 3 && operator?.kind === 'assign_expr' &&
            context.branchEvents.has(decl(target.children[0])) &&
            ['revenue', 'currency', 'transactionID', 'alias', 'eventDescription'].includes(branchProperty) &&
            (valueType(value) || value?.kind === 'unresolved_member_expr')) return;
        if (node.children.length === 3 && name && operator?.kind === 'assign_expr' &&
            ['boolean_literal_expr', 'unresolved_member_expr'].includes(value?.kind)) {
          for (const guard of context.guards) {
            if (guard === name || guard.startsWith(name + '.') || guard.startsWith(name + '==') || guard.startsWith(name + '!=')) {
              context.guards.delete(guard);
            }
          }
          context.events.delete(name);
          context.linkValues.set(name, { kind: 'unknown' });
          return;
        }
        context.guards.clear();
        context.events.clear();
        context.linkValues.clear();
        context.certain = false;
        if ([...nodes(node)].some(child => child.kind === 'call_expr')) budget.incomplete = true;
        return;
      }
      if (node.kind === 'call_expr') {
        const call = callee(node, context.branchEvents);
        if (call.provider) {
          observe(call, node, context, trail);
          if (link && call.provider === 'branch' && call.method === 'initSession') {
            const callback = [...nodes(node)].find(child => child.kind === 'closure_expr');
            if (callback) followLinkCallback(callback, context);
            else budget.incomplete = true;
          }
          if (link && call.provider === 'singular' && call.method === 'start') {
            const config = argumentEvidence(node, 0, context).value;
            if (config?.kind === 'singularConfig' && config.handler) followLinkCallback(config.handler, context);
          }
          if (call.provider === 'appsflyer' && call.method === 'initialize') context.initialized = true;
          if (call.provider === 'appsflyer' && call.method === 'registerSessionReadyListener') {
            const callback = [...nodes(node)].find(child => child.kind === 'closure_expr');
            if (callback && context.initialized) walk(callback, { ...context, ready: true, guards: new Set(context.guards) });
          }
          return;
        }
        if (call.method === 'setRevenue' && context.events.has(call.owner)) return;
        const sameReceiver = call.owner === 'self' || !call.qualified;
        const possibleShadow = call.owner && call.owner !== 'self' && (fn.parameters.has(call.owner) ||
          [...nodes(fn.body)].some(child => child.kind === 'pattern_named' && child.text.includes("'" + call.owner + "'")));
        if (possibleShadow) { budget.incomplete = true; return; }
        const member = fn.members.get(call.owner);
        const owner = sameReceiver ? fn.owner : member || call.owner;
        if (!call.qualified || call.owner) {
          const candidates = functions.filter(next => next.name === call.method && next.owner === owner);
          if (candidates.length === 1 && !/labels=[^ ]+:/.test(node.children[1]?.text ?? '')) {
            if (link && observe({ symbol: symbol(candidates[0]), destination: candidates[0] }, node, context, trail)) return;
            visit(candidates[0], sameReceiver ? context : { ...context, guards: new Set(), ready: false, initialized: false }, trail);
          } else budget.incomplete = true;
        } else budget.incomplete = true;
        return;
      }
      const supported = ['closure_expr', 'return_stmt', 'try_expr', 'await_expr', 'optional_evaluation_expr'].includes(node.kind);
      if (supported) for (const child of node.children) walk(child, context);
      else if ([...nodes(node)].some(child => child.kind === 'call_expr')) budget.incomplete = true;
    }
  }

  const matching = functions.filter(fn => symbol(fn) === root ||
    (link && [fn.owner, fn.signature].filter(Boolean).join('.') === root));
  if (matching.length === 1) visit(matching[0], { guards: new Set(), ready: false, initialized: false, certain: true }, []);
  return matching.length === 1 && !budget.incomplete;
}

function adjustToken(node) {
  if (node?.kind !== 'call_expr' || decl(node.children[0]) !== 'ADJEvent') return;
  return literal(node.children[1]?.children[0]?.children[0]);
}

function purchaseEvent(call, node, state) {
  const { provider } = call;
  const argument = node.children.find(child => child.kind === 'argument_list')?.children[0]?.children[0];
  if (provider === 'branch') return call.event;
  if (provider === 'appsflyer' || provider === 'singular') return literal(argument);
  return adjustToken(argument) ?? state.events.get(decl(argument));
}

function valueType(value) {
  if (['integer_literal_expr', 'float_literal_expr'].includes(value?.kind)) return 'number';
  return { string_literal_expr: 'string', boolean_literal_expr: 'boolean' }[value?.kind];
}

function purchaseFields(provider, node) {
  if (provider === 'branch' || provider === 'adjust') return;
  if (provider === 'singular') {
    return new Map(node.children.find(child => child.kind === 'argument_list')?.children
      .flatMap(argument => {
        const label = / label=(\w+)/.exec(argument.text)?.[1];
        return label ? [[label, valueType(argument.children[0])]] : [];
      }) ?? []);
  }
  const payload = node.children.find(child => child.kind === 'argument_list')?.children
    .find(child => / label=withValues\b/.test(child.text))?.children[0];
  if (payload?.kind !== 'dictionary_expr') return;
  return new Map(payload.children.map(tuple => {
    const [key, value] = tuple.children;
    return [literal(key), valueType(value)];
  }));
}

export function scan(checkout, config) {
  validate(config);
  const root = realpathSync(checkout);
  const functions = [], inspected = [], gaps = [];
  const imports = new Set();
  if (config.bridgingHeader !== undefined) {
    if (typeof config.bridgingHeader !== 'string' || !config.bridgingHeader.endsWith('.h') || config.bridgingHeader.startsWith('/')) {
      throw Error('Specify a checkout-relative bridging header.');
    }
    const path = realpathSync(resolve(root, config.bridgingHeader));
    if (!path.startsWith(root + sep) || !statSync(path).isFile() || statSync(path).size > 1024 * 1024) {
      throw Error('The bridging header must be a regular file within the checkout, up to 1 MiB.');
    }
    const header = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    if (/^\s*#\s*(?:if|ifdef|ifndef|elif|else|endif)\b/m.test(header)) {
      gaps.push({ file: relative(root, path), reason: 'Conditional bridging header requires resolved target source' });
    } else {
      inspected.push(relative(root, path));
      if (/^\s*#\s*import\s*[<"]Singular\/Singular\.h[>"]/m.test(header)) imports.add('Singular');
    }
  }
  const initialEvidenceCount = inspected.length;
  for (const path of sources(root, config.sources)) {
    const file = relative(root, path);
    if (statSync(path).size > 1024 * 1024) { gaps.push({ file, reason: 'Swift file exceeds 1 MiB' }); continue; }
    const source = readFileSync(path, 'utf8');
    if (/^\s*#(?:if|elseif|else|endif)\b/m.test(source)) {
      gaps.push({ file, reason: 'Conditional compilation requires resolved target source' });
      continue;
    }
    try {
      const tree = parseTree(execFileSync('swiftc', ['-frontend', '-dump-parse', path], {
        encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      }));
      inspected.push(file);
      functions.push(...collectFunctions(tree, file));
      for (const node of nodes(tree)) {
        if (node.kind === 'import_decl') {
          imports.add(/ module="(\w+)"/.exec(node.text)?.[1] ?? / '(\w+)'/.exec(node.text)?.[1]);
        }
      }
    } catch (error) {
      if (error.code === 'ENOENT') throw Error('Install Swift command-line tools to scan Swift source.');
      gaps.push({ file, reason: 'Swift parser could not complete' });
    }
  }
  const coverage = { inspected, gaps, status: inspected.length > initialEvidenceCount && !gaps.length ? 'complete' : 'incomplete' };
  const findings = [];
  for (const [provider, policy] of Object.entries(config.providers)) {
    const profile = profiles[provider];
    const add = (rule, status, detail, path = []) => findings.push({ id: provider + '.' + rule, provider, status, detail, path });
    if (Number(policy.version.split('.')[0]) !== profile.major) {
      add('version', 'unresolved', 'No rules for this SDK major version');
      continue;
    }
    const observed = new Map();
    if (imports.has(profile.module)) {
      for (const fn of functions) for (const node of nodes(fn.body)) {
        if (node.kind !== 'call_expr') continue;
        const call = callee(node);
        if (call.provider === provider && !observed.has(call.method)) observed.set(call.method, [{ symbol: [fn.owner, fn.name].filter(Boolean).join('.'), file: fn.file, line: fn.line }]);
      }
    }
    if (provider === 'branch' && policy.purchase && imports.has(profile.module) && !observed.has(profile.event)) {
      for (const fn of functions) {
        if (![...nodes(fn.body)].some(branchEvent)) continue;
        analyze(functions, [fn.owner, fn.name].filter(Boolean).join('.'), (call, node, state, path) => {
          if (call.provider === 'branch' && call.method === profile.event && !observed.has(profile.event)) {
            observed.set(profile.event, path);
          }
        });
        if (observed.has(profile.event)) break;
      }
    }
    const absent = coverage.status === 'complete' ? 'missing' : 'unresolved';
    for (const method of [...profile.required, ...(policy.purchase ? [profile.event] : [])]) {
      add('presence.' + method, observed.has(method) ? 'verified' : provider === 'branch' && method === profile.event && imports.has(profile.module) ? 'unresolved' : absent, 'Required SDK method ' + method, observed.get(method));
    }
    if (policy.deepLink) {
      checkDeepLinks({ provider, policy: policy.deepLink, root, functions, add,
        analyze: (entry, observe) => analyze(functions, entry, observe, true),
        sourceComplete: coverage.status === 'complete', hasImport: imports.has(profile.module) });
    }
    if (!imports.has(profile.module)) continue;

    const inspect = (roots, onCall) => roots.map(entry => analyze(functions, entry, (call, node, state, path) => {
      if (call.provider === provider) onCall(call, node, state, path);
    }));

    const starts = [];
    const startupRoots = inspect(policy.startup, (call, node, state, path) => {
      if (call.method !== profile.startup) return;
      const guards = (policy.guards ?? []).filter(guard => !state.guards.has(guard));
      const readiness = provider !== 'appsflyer' || state.ready || (policy.readinessGuard && state.guards.has(policy.readinessGuard));
      const status = !state.certain || !readiness ? 'unresolved' : guards.length ? 'incorrect' : 'verified';
      starts.push({ status, detail: guards.length ? 'Required guard absent on traced startup path' : 'Trace to SDK startup', path });
    });
    if (!starts.length || startupRoots.includes(false)) starts.push({ status: 'unresolved', detail: 'Startup entry or call could not be resolved' });
    for (const result of starts) add('startup.trigger', result.status, result.detail, result.path);

    if (!policy.purchase) continue;
    const purchase = policy.purchase;
    for (const [rule, roots] of [['success', purchase.success], ['disallowed', purchase.disallowed ?? []]]) {
      const results = [];
      const traced = inspect(roots, (call, node, state, path) => {
        if (call.method !== profile.event) return;
        const event = purchaseEvent(call, node, state);
        if (event && event !== purchase.event) return;
        const status = !event || !state.certain ? 'unresolved' : rule === 'success' ? 'verified' : 'incorrect';
        results.push({ status, path });
        if (rule !== 'success' || status !== 'verified') return;
        const fields = purchaseFields(provider, node);
        for (const [key, type] of Object.entries(purchase.fields ?? {})) {
          const actual = fields?.get(key);
          const fieldStatus = !fields || fields.has(undefined) || (fields.has(key) && !actual) ? 'unresolved'
            : actual === type ? 'verified' : 'incorrect';
          add('purchase.field.' + key, fieldStatus, 'Expected ' + type + ' field ' + key, path);
        }
      });
      for (const result of results) add('purchase.' + rule, result.status, 'Trace to configured purchase event', result.path);
      if (rule === 'disallowed' && roots.length && !results.length && !traced.includes(false)) {
        add('purchase.disallowed', 'verified', 'Configured purchase event was absent from traced disallowed entries');
      }
      if (roots.length && (traced.includes(false) || (rule === 'success' && !results.length))) {
        add('purchase.' + rule, 'unresolved', 'Purchase entry or event could not be resolved');
      }
    }
  }
  return { schema: 1, scanner: version, target: config.target, policy: createHash('sha256').update(JSON.stringify(config)).digest('hex'), coverage, findings };
}
