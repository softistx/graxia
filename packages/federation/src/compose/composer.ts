import { GraxiaConfigError } from '@softistx/graxia';
import type { DocumentNode, GraphQLError } from 'graphql';

/** The optional peer that composes. */
export const COMPOSER_PACKAGE = '@theguild/federation-composition';

/** The module `@theguild/federation-composition`, as far as `composeSupergraph` reads it. */
export interface ComposerApi {
	composeServices(
		services: { name: string; url?: string; typeDefs: DocumentNode }[],
	): {
		supergraphSdl?: string | undefined;
		errors?: readonly GraphQLError[] | undefined;
	};
}

function isMissing(cause: unknown): boolean {
	const code = (cause as { code?: unknown } | null)?.code;
	// Bun throws a ResolveMessage, which is not an Error
	const message = String((cause as { message?: unknown } | null)?.message);
	return (
		(code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') &&
		message.includes(COMPOSER_PACKAGE)
	);
}

/** @internal The loader `composeSupergraph` uses. Specs replace `load` to simulate a missing peer. */
export const composerLoader: { load: () => Promise<ComposerApi> } = {
	load: () => import(COMPOSER_PACKAGE),
};

/**
 * Loads the composer.
 * @throws {GraxiaConfigError} naming the install command when the optional peer is not installed.
 */
export async function loadComposer(): Promise<ComposerApi> {
	try {
		return await composerLoader.load();
	} catch (cause) {
		if (!isMissing(cause)) throw cause;
		throw new GraxiaConfigError(
			`composeSupergraph needs the optional peer "${COMPOSER_PACKAGE}", which is not installed. Run: bun add ${COMPOSER_PACKAGE}`,
			{ cause },
		);
	}
}
