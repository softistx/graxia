import pkg from '../../package.json' with { type: 'json' };

/** The version of this package, read from its package.json. */
export function versionOf(): string {
	return pkg.version;
}
