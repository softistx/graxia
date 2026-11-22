import { type CSSProperties, useEffect, useState } from 'react';
import {
	CLEAR,
	dismiss,
	locationOf,
	OVERLAY_EVENTS,
	type OverlayState,
	reduceOverlay,
} from './events';

const FRAME: CSSProperties = {
	position: 'fixed',
	inset: 0,
	zIndex: 1000,
	display: 'flex',
	alignItems: 'flex-start',
	justifyContent: 'center',
	padding: 24,
	background: 'rgba(0, 0, 0, 0.6)',
	overflow: 'auto',
};
const CARD: CSSProperties = {
	maxWidth: 720,
	width: '100%',
	padding: 16,
	borderRadius: 6,
	background: '#1f1f1f',
	color: '#f5f5f5',
	fontSize: 13,
	borderTop: '4px solid #dc2626',
};
const MONO: CSSProperties = { fontFamily: 'monospace', color: '#fca5a5' };

/** Subscribes to the dev event stream at `path` (same origin) and keeps the overlay state. */
export function useOverlay(path: string): [OverlayState, () => void] {
	const [state, setState] = useState<OverlayState>(CLEAR);
	useEffect(() => {
		const source = new EventSource(path);
		const listeners = OVERLAY_EVENTS.map((name) => {
			const listener = (event: Event) =>
				setState((now) =>
					reduceOverlay(now, name, (event as MessageEvent<string>).data),
				);
			source.addEventListener(name, listener);
			return listener;
		});
		return () => {
			OVERLAY_EVENTS.forEach((name, index) => {
				const listener = listeners[index];
				if (listener) source.removeEventListener(name, listener);
			});
			source.close();
		};
	}, [path]);
	return [state, () => setState(dismiss)];
}

/** Composition errors of `graxia-router dev`, over the page; it clears on a successful recomposition. */
export function DevOverlay({ path }: { path: string }) {
	const [state, close] = useOverlay(path);
	useEffect(() => {
		if (state.errors.length === 0 || state.dismissed) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') close();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [state, close]);
	if (state.errors.length === 0 || state.dismissed) return null;
	return (
		<div style={FRAME} role="alertdialog" aria-label="Composition errors">
			<div style={CARD}>
				<h3 style={{ marginTop: 0 }}>
					{`Composition failed (${state.errors.length})`}
				</h3>
				<p>The last good supergraph keeps serving.</p>
				{state.errors.map((error) => (
					<div
						key={`${error.code}:${error.file ?? ''}:${error.line ?? ''}:${error.message}`}
						style={{ marginBottom: 12 }}
					>
						<div style={MONO}>
							{[error.code, locationOf(error)].filter(Boolean).join(' · ')}
						</div>
						<div>{error.message}</div>
						<div>{`Fix: ${error.fix}`}</div>
					</div>
				))}
				<button type="button" onClick={close}>
					Dismiss
				</button>
			</div>
		</div>
	);
}
