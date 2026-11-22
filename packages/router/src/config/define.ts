import type { GraxiaOptions } from '@softistx/graxia';
import type { DevConfig } from '../dev/options';
import type { RouterOptions } from '../options';

type PluginList = NonNullable<GraxiaOptions['plugins']>;

/** Where the CLI listens. */
export interface ServerConfig {
	/** The port: `PORT` from the environment, then 4000, when it is not set. `0` picks a free one. */
	port?: number;
	/** The interface: Bun's default (all of them) when it is not set. */
	hostname?: string;
}

/**
 * The config file of `graxia-router`: every option of `createRouter` except
 * the ones the CLI cannot pass as data (`schema`, `internalPlugins`), plus
 * `server`, `dev` and `health`.
 */
export type RouterConfig = RouterOptions<Record<never, never>, PluginList> & {
	/** Where `graxia-router start` listens. */
	server?: ServerConfig;
	/** What `graxia-router dev` starts and watches; `start` ignores it. */
	dev?: DevConfig;
};

/**
 * Types the default export of `graxia-router.config.ts`: a wrong key or a
 * wrong type fails in the editor, and `graxia-router` checks the same shape
 * when it loads the file. Returns its argument.
 *
 * @example
 * export default defineRouterConfig({
 *   subgraphs: { products: { url: 'https://products.internal/graphql' } },
 *   server: { port: 4000 },
 * });
 */
export function defineRouterConfig(config: RouterConfig): RouterConfig {
	return config;
}
