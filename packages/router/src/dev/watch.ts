import { type FSWatcher, statSync, watch } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { GraxiaConfigError } from '@softistx/graxia';

const isDirectory = (path: string): boolean => {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
};

/**
 * Calls `onChange` once the files and directories at `paths` have been quiet
 * for `debounceMs` after a change, whichever of them changed. A directory is
 * watched with everything under it; a file through its directory, as
 * `watchFile` does, so an editor that saves by renaming a new file over the
 * old one is still seen. Returns a function that stops every watcher and the
 * pending call; nothing is called after it. Throws a `GraxiaConfigError`
 * for a path whose directory does not exist. `onError` hears a watcher that
 * failed later.
 */
export function watchPaths(
	paths: readonly string[],
	debounceMs: number,
	onChange: () => void,
	onError: (error: unknown) => void,
): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const touched = () => {
		if (stopped) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (!stopped) onChange();
		}, debounceMs);
	};
	const watchers: FSWatcher[] = [];
	const stop = () => {
		stopped = true;
		clearTimeout(timer);
		for (const watcher of watchers) watcher.close();
	};
	try {
		for (const path of paths) {
			const absolute = resolve(path);
			const directory = isDirectory(absolute);
			const name = basename(absolute);
			const watcher = watch(
				directory ? absolute : dirname(absolute),
				{ persistent: false, recursive: directory },
				(_event, changed) => {
					// `changed` is not given on every platform: then any change counts.
					if (directory || changed == null || changed.toString() === name)
						touched();
				},
			);
			watcher.on('error', (error) => {
				if (!stopped) onError(error);
			});
			watchers.push(watcher);
		}
	} catch (cause) {
		stop();
		const reason = cause instanceof Error ? cause.message : String(cause);
		throw new GraxiaConfigError(
			`dev: cannot watch the files of dev.sdl and dev.watch: ${reason} Fix: create the directory of each path, or remove the path from the config.`,
			{ cause },
		);
	}
	return stop;
}
