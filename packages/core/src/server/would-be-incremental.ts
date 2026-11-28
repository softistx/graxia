import {
	type DirectiveNode,
	type DocumentNode,
	type ExecutionArgs,
	getOperationAST,
	Kind,
	type OperationDefinitionNode,
	type SelectionSetNode,
	visit,
} from 'graphql';

/** Whether a document names `@defer` or `@stream` at all (the fast path), per parsed document. */
const mentions = new WeakMap<DocumentNode, boolean>();

function mentionsIncremental(document: DocumentNode): boolean {
	let known = mentions.get(document);
	if (known === undefined) {
		known = false;
		visit(document, {
			Directive(node) {
				if (node.name.value === 'defer' || node.name.value === 'stream')
					known = true;
			},
		});
		mentions.set(document, known);
	}
	return known;
}

/**
 * The boolean `if` argument of a directive: `undefined` when it cannot be
 * known from the document and the variables (the caller then lets the
 * executor decide).
 */
function ifOf(
	directive: DirectiveNode,
	operation: OperationDefinitionNode,
	variables: ExecutionArgs['variableValues'],
	whenAbsent: boolean,
): boolean | undefined {
	const arg = directive.arguments?.find((a) => a.name.value === 'if');
	if (!arg) return whenAbsent;
	const { value } = arg;
	if (value.kind === Kind.BOOLEAN) return value.value;
	if (value.kind !== Kind.VARIABLE) return undefined;
	const name = value.name.value;
	if (variables && Object.hasOwn(variables, name)) {
		const given = variables[name];
		return typeof given === 'boolean' ? given : undefined;
	}
	const fallback = operation.variableDefinitions?.find(
		(d) => d.variable.name.value === name,
	)?.defaultValue;
	if (!fallback) return whenAbsent;
	return fallback.kind === Kind.BOOLEAN ? fallback.value : undefined;
}

/**
 * Whether the selection is provably part of the answer: not skipped and
 * included. Anything uncertain is not walked, so it is never refused.
 */
function provablyIncluded(
	directives: readonly DirectiveNode[] | undefined,
	operation: OperationDefinitionNode,
	variables: ExecutionArgs['variableValues'],
): boolean {
	for (const d of directives ?? []) {
		if (
			d.name.value === 'skip' &&
			ifOf(d, operation, variables, true) !== false
		)
			return false;
		if (
			d.name.value === 'include' &&
			ifOf(d, operation, variables, false) !== true
		)
			return false;
	}
	return true;
}

/**
 * Whether the selected operation of `args` provably holds an active `@defer`
 * or `@stream` (its `if` true, its selection not skipped), judged on the
 * document and variables alone. Whatever is uncertain answers `false`: the
 * executor then decides, and the refusal after execution stays the net.
 */
export function wouldBeIncremental(args: ExecutionArgs): boolean {
	const { document, operationName, variableValues } = args;
	if (!mentionsIncremental(document)) return false;
	const operation = getOperationAST(document, operationName);
	if (!operation) return false;
	const fragments = new Map(
		document.definitions.flatMap((d) =>
			d.kind === Kind.FRAGMENT_DEFINITION ? [[d.name.value, d] as const] : [],
		),
	);
	const seen = new Set<string>();
	const active = (
		directives: readonly DirectiveNode[] | undefined,
		name: string,
	) => {
		const d = directives?.find((x) => x.name.value === name);
		return d !== undefined && ifOf(d, operation, variableValues, true) === true;
	};
	const walk = (set: SelectionSetNode): boolean => {
		for (const sel of set.selections) {
			if (!provablyIncluded(sel.directives, operation, variableValues))
				continue;
			if (sel.kind === Kind.FIELD) {
				if (active(sel.directives, 'stream')) return true;
				if (sel.selectionSet && walk(sel.selectionSet)) return true;
			} else if (sel.kind === Kind.INLINE_FRAGMENT) {
				if (active(sel.directives, 'defer')) return true;
				if (walk(sel.selectionSet)) return true;
			} else {
				if (active(sel.directives, 'defer')) return true;
				const name = sel.name.value;
				if (seen.has(name)) continue;
				seen.add(name);
				const fragment = fragments.get(name);
				if (fragment && walk(fragment.selectionSet)) return true;
			}
		}
		return false;
	};
	return walk(operation.selectionSet);
}
