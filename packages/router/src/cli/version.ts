import pkg from '../../package.json' with { type: 'json' };

/** The version of this package, read from its package.json. */
export async function versionOf(): Promise<string> {
	return pkg.version;
}
