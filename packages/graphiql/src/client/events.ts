/** One reason a recomposition failed, as the dev event stream carries it. */
export interface DevErrorView {
	readonly code: string;
	readonly message: string;
	readonly fix: string;
	readonly subgraph?: string;
	readonly file?: string;
	readonly line?: number;
	readonly column?: number;
}

/** What the overlay shows. */
export interface OverlayState {
	readonly errors: readonly DevErrorView[];
	/** The owner closed the overlay for these errors; a new `error` event opens it again. */
	readonly dismissed: boolean;
}

export const OVERLAY_EVENTS = ['status', 'error', 'reloaded', 'recovered'];

export const CLEAR: OverlayState = { errors: [], dismissed: false };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

function errorOf(value: unknown): DevErrorView | undefined {
	if (!isRecord(value)) return undefined;
	const { code, message, fix, subgraph, file, line, column } = value;
	if (
		typeof code !== 'string' ||
		typeof message !== 'string' ||
		typeof fix !== 'string'
	)
		return undefined;
	return {
		code,
		message,
		fix,
		...(typeof subgraph === 'string' ? { subgraph } : {}),
		...(typeof file === 'string' ? { file } : {}),
		...(typeof line === 'number' ? { line } : {}),
		...(typeof column === 'number' ? { column } : {}),
	};
}

function errorsOf(value: unknown): DevErrorView[] | undefined {
	if (!isRecord(value) || !Array.isArray(value['errors'])) return undefined;
	const errors = value['errors'].map(errorOf);
	return errors.every((error) => error !== undefined)
		? (errors as DevErrorView[])
		: undefined;
}

/**
 * The overlay after one event of the stream: `error` (and a `status` that
 * reports errors) shows them, `reloaded`, `recovered` and a healthy `status`
 * clear them. A payload that cannot be read leaves the state as it is.
 */
export function reduceOverlay(
	state: OverlayState,
	name: string,
	data: string,
): OverlayState {
	let payload: unknown;
	try {
		payload = JSON.parse(data);
	} catch {
		return state;
	}
	if (name === 'reloaded' || name === 'recovered') return CLEAR;
	const failed =
		name === 'error' ||
		(name === 'status' && isRecord(payload) && payload['state'] === 'error');
	if (failed) {
		const errors = errorsOf(payload);
		return errors && errors.length > 0 ? { errors, dismissed: false } : state;
	}
	return name === 'status' ? CLEAR : state;
}

/** The overlay with its current errors closed. */
export const dismiss = (state: OverlayState): OverlayState => ({
	...state,
	dismissed: true,
});

/** Where an error points: `file:line:column`, or the subgraph's name, or nothing. */
export function locationOf(error: DevErrorView): string | undefined {
	if (error.file === undefined) return error.subgraph;
	const at =
		error.line === undefined
			? ''
			: `:${error.line}${error.column === undefined ? '' : `:${error.column}`}`;
	return `${error.file}${at}`;
}
