const ref = node => node?.kind === 'unresolved_decl_ref_expr'
  ? /\bname=(\w+) function_ref=/.exec(node.text)?.[1] : undefined;
const field = node => / field '(\w+)'/.exec(node?.text ?? '')?.[1];
const unwrap = node => ['optional_evaluation_expr', 'bind_optional_expr'].includes(node?.kind) ? node.children[0] : node;
const argument = (node, index) => node.children.find(child => child.kind === 'argument_list')?.children[index];

export function argumentName(node, index) {
  return ref(argument(node, index)?.children[0]);
}

export function argumentEvidence(node, index, state) {
  const expression = argument(node, index)?.children[0];
  const name = ref(expression);
  return { name, value: linkValue(expression, state) };
}

export function linkValue(expression, state) {
  const node = unwrap(expression);
  const name = ref(node);
  if (name) return state.linkValues.get(name) ?? { kind: 'input', source: name };
  const member = field(node);
  if (member === 'webpageURL') {
    const source = ref(unwrap(node.children[0]));
    if (source) return { kind: 'webpageURL', source };
  }
  if (node?.kind !== 'call_expr') return;
  const [receiver] = node.children;
  if (ref(receiver) === 'ADJConfig') return { kind: 'adjustConfig' };
  if (ref(receiver) === 'SingularConfig') return { kind: 'singularConfig' };
  if (ref(receiver) === 'ADJDeeplink' && / label=deeplink\b/.test(argument(node, 0)?.text ?? '')) {
    const input = linkValue(argument(node, 0)?.children[0], state);
    if (input && ['input', 'webpageURL'].includes(input.kind)) {
      return { kind: 'adjustLink', source: input.source, via: input.kind };
    }
  }
  if (field(receiver) === 'getDeepLink' && !argument(node, 0)) {
    const source = ref(unwrap(receiver.children[0]));
    if (source) return { kind: 'singularLink', source };
  }
}

export function applyLinkAssignment(target, value, state, owner) {
  const member = unwrap(target);
  const key = field(member);
  const receiver = ref(unwrap(member?.children[0]));
  const config = state.linkValues.get(receiver);
  if (config?.kind === 'adjustConfig' && key === 'delegate') {
    state.linkValues.set(receiver, { ...config, owner: ref(value) === 'self' ? owner : null });
    return true;
  }
  if (config?.kind !== 'singularConfig') return false;
  if (key === 'singularLinksHandler') {
    const closure = value?.kind === 'capture_list'
      ? value.children.find(child => child.kind === 'closure_expr') : value;
    const handlerName = ref(value);
    state.linkValues.set(receiver, { ...config, handler: closure?.kind === 'closure_expr' ? closure : null,
      handlerSymbol: handlerName ? [owner, handlerName].filter(Boolean).join('.') : null });
    return true;
  }
  if (key === 'openUrl' || key === 'userActivity') {
    state.linkValues.set(receiver, { ...config, [key]: linkValue(value, state) ?? null });
    return true;
  }
  return false;
}
