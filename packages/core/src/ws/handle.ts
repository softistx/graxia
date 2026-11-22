import { createStateKey } from '../plugins/state';

/**
 * What a plugin can do to the socket its operation runs on: close it, and
 * learn when it has closed. Read it from `state` in a hook that runs for a
 * socket's operation (`onParams`, `onExecute`, ...); absent over HTTP and SSE.
 */
export interface WebSocketHandle {
	/** Closes the socket with a code and a reason (at most 123 bytes); idempotent. */
	close(code: number, reason: string): void;
	/** Aborts when the socket closes, whoever closed it: clear what you scheduled for it. */
	readonly signal: AbortSignal;
}

/** The {@link WebSocketHandle} of the socket an operation arrived on, set on the socket's state. */
export const webSocketKey = createStateKey<WebSocketHandle>('webSocket');
