import { type FSWatcher, watch } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

/**
 * Calls `onChange` once the file at `path` has been quiet for `debounceMs`
 * after a change. The directory is watched, not the file: an editor or a
 * deploy that saves by writing a new file and renaming it over the old one
 * leaves a watcher on the file itself looking at a file that is gone.
 * Returns a function that stops the watcher. `onError` hears a watcher that
 * failed (the directory is gone); nothing is called after the stop.
 */
export function watchFile(
	path: string,
	debounceMs: number,
	onChange: () => void,
	onError: (error: unknown) => void,
): () => void {
	const absolute = resolve(path);
	const name = basename(absolute);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const watcher: FSWatcher = watch(
		dirname(absolute),
		{ persistent: false },
		(_event, changed) => {
			// `changed` is not given on every platform: then any change counts.
			if (stopped || (changed != null && changed.toString() !== name)) return;
			clearTimeout(timer);
			timer = setTimeout(() => {
				if (!stopped) onChange();
			}, debounceMs);
		},
	);
	watcher.on('error', (error) => {
		if (!stopped) onError(error);
	});
	return () => {
		stopped = true;
		clearTimeout(timer);
		watcher.close();
	};
}
