import { version } from '../../package.json' with { type: 'json' };

/**
 * The version of this package, read from its package.json. The named import
 * keeps the bundler from inlining the whole manifest (its sibling ranges and
 * the repository URL) into `dist/cli/bin.js`; `verify:artifacts` checks it.
 */
export function versionOf(): string {
	return version;
}
