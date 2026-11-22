import { EXIT, type Io } from './io';

/** Resolves with the name of the first SIGINT or SIGTERM; a second signal calls `onForce` (to kill what the orderly stop would have), then exits at once. The handlers go with `off`. */
export function signals(
	io: Io,
	onForce: () => void = () => {},
): { stopped: Promise<string>; off(): void } {
	let first = true;
	let onSignal: (signal: string) => void = () => {};
	const stopped = new Promise<string>((resolve) => {
		onSignal = (signal) => {
			if (!first) {
				io.err('second signal: exiting without draining');
				onForce();
				process.exit(EXIT.failed);
			}
			first = false;
			resolve(signal);
		};
	});
	const onInt = () => onSignal('SIGINT');
	const onTerm = () => onSignal('SIGTERM');
	process.on('SIGINT', onInt);
	process.on('SIGTERM', onTerm);
	return {
		stopped,
		off() {
			process.off('SIGINT', onInt);
			process.off('SIGTERM', onTerm);
		},
	};
}
