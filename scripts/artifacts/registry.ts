import { npmHeaders } from '../npm-auth';

/** Whether npm's registry knows the package (never true for an @softistx/graxia* one: those come from sibling tarballs). A network failure answers no. */
export async function onRegistry(name: string): Promise<boolean> {
	const res = await fetch(
		`https://registry.npmjs.org/${name.replace('/', '%2F')}`,
		{ method: 'HEAD', headers: npmHeaders() },
	).catch(() => null);
	return res?.ok ?? false;
}
