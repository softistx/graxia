import { type DocumentNode, Kind, visit } from 'graphql';
import { CORE_OWNED, elementNames, elementSince } from './directives';
import { argument, type FederationLink } from './link';
import { errorAt } from './source';

/** The names of the directives the document declares itself. */
function declaredDirectives(document: DocumentNode): ReadonlySet<string> {
	return new Set(
		document.definitions.flatMap((definition) =>
			definition.kind === Kind.DIRECTIVE_DEFINITION
				? [definition.name.value]
				: [],
		),
	);
}

/**
 * Refuses a federation directive the document applies under a name the
 * `@link` does not give it: not imported, or from a later version. graphql
 * would only say `Unknown directive`, without a position.
 * @throws {GraxiaConfigError} with the file, line and column of the application.
 */
export function assertDirectivesAvailable(
	document: DocumentNode,
	link: FederationLink,
): void {
	const declared = declaredDirectives(document);
	const available = new Set(
		elementNames(link.version)
			.filter((element) => element.startsWith('@'))
			.map(link.nameOf),
	);
	const prefix = `${link.namespace}__`;
	visit(document, {
		[Kind.DIRECTIVE]: (node) => {
			const used = node.name.value;
			if (declared.has(used) || available.has(used)) return;
			if (CORE_OWNED.has(used)) return;
			const bare = used.startsWith(prefix) ? used.slice(prefix.length) : used;
			const since = elementSince(`@${bare}`);
			if (!since) return;
			if (!elementNames(link.version).includes(`@${bare}`)) {
				throw errorAt(
					node,
					`@${used} needs federation ${since} or later, and the @link asks for ${link.version}. Raise the version in the url.`,
				);
			}
			if (bare === used) {
				throw errorAt(
					node,
					`@${used} is not imported by the federation @link. Add "@${used}" to its import list, or write @${link.nameOf(`@${used}`)}.`,
				);
			}
		},
	});
}

/**
 * Checks each `@composeDirective(name:)`: the name starts with `@` and the
 * document declares that directive. The application itself is passed through
 * to `_service.sdl` for the composer.
 * @throws {GraxiaConfigError} with the file, line and column of the application.
 */
export function assertComposeDirectives(
	document: DocumentNode,
	link: FederationLink,
): void {
	const compose = link.nameOf('@composeDirective');
	const declared = declaredDirectives(document);
	for (const definition of document.definitions) {
		if (
			definition.kind !== Kind.SCHEMA_DEFINITION &&
			definition.kind !== Kind.SCHEMA_EXTENSION
		) {
			continue;
		}
		for (const directive of definition.directives ?? []) {
			if (directive.name.value !== compose) continue;
			const name = argument(directive, 'name');
			if (name?.kind !== Kind.STRING || !name.value.startsWith('@')) {
				throw errorAt(
					name ?? directive,
					`@${compose} takes the name of a directive with its "@", such as @${compose}(name: "@myDirective").`,
				);
			}
			if (!declared.has(name.value.slice(1))) {
				throw errorAt(
					name,
					`@${compose}(name: "${name.value}") names a directive the type definitions do not declare. Declare "directive ${name.value} on ..." and @link its specification with import: ["${name.value}"].`,
				);
			}
		}
	}
}
