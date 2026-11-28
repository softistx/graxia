import type { Workers } from '../assets';
import { assetHref } from '../page';

/** What Monaco asks `MonacoEnvironment.getWorker` for. */
interface MonacoEnvironment {
	getWorker(workerId: string, label: string): Worker;
}

/**
 * Tells Monaco where its workers are. GraphiQL 6 needs the host to answer
 * `getWorker` (editor, `json`, `graphql`); the bundler-specific helpers of
 * `@graphiql/react` do not fit Bun's bundler, so the three workers are built as
 * separate assets and started here from the page's own origin, as module
 * workers (`worker-src 'self'`, never `blob:`).
 */
export function installWorkers(workers: Workers): void {
	const environment: MonacoEnvironment = {
		getWorker(_workerId, label) {
			const name =
				label === 'json'
					? workers.json
					: label === 'graphql'
						? workers.graphql
						: workers.editor;
			return new Worker(assetHref(name), { type: 'module' });
		},
	};
	(globalThis as { MonacoEnvironment?: MonacoEnvironment }).MonacoEnvironment =
		environment;
}
