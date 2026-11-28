import type { GraphiQLProps } from 'graphiql';
import type { CSSProperties } from 'react';
import { useSyncExternalStore } from 'react';
import type { PlanCall, PlanStore, QueryPlan } from './plan';

/** One plugin of GraphiQL's `plugins` (`@graphiql/react` is not a direct dependency). */
type GraphiQLPlugin = NonNullable<GraphiQLProps['plugins']>[number];

const PANEL: CSSProperties = { padding: 12, fontSize: 13, overflow: 'auto' };
const TABLE: CSSProperties = { borderCollapse: 'collapse', width: '100%' };
const CELL: CSSProperties = { textAlign: 'left', padding: '2px 8px 2px 0' };

/** The calls as a waterfall: each bar starts at its call's start and is as long as its duration. */
function Bar({ call, totalMs }: { call: PlanCall; totalMs: number }) {
	const scale = totalMs > 0 ? 100 / totalMs : 0;
	const style: CSSProperties = {
		marginLeft: `${call.startMs * scale}%`,
		width: `${Math.max(call.durationMs * scale, 1)}%`,
		height: 8,
		borderRadius: 2,
		background: call.status === 'ok' ? '#3b82f6' : '#dc2626',
	};
	return <div style={style} />;
}

function Plan({ plan }: { plan: QueryPlan }) {
	return (
		<>
			<p>
				<strong>{plan.operationName ?? 'anonymous operation'}</strong>
				{` · ${plan.totalMs} ms · plan cache ${plan.cache}`}
			</p>
			<h4>Fields</h4>
			<table style={TABLE}>
				<tbody>
					{plan.fields.map((entry) => (
						<tr key={`${entry.step}:${entry.type}.${entry.field}`}>
							<td style={CELL}>{`${entry.type}.${entry.field}`}</td>
							<td style={CELL}>{entry.subgraphs.join(', ')}</td>
						</tr>
					))}
				</tbody>
			</table>
			<h4>Fetches</h4>
			{plan.fetches.length === 0 ? (
				<p>No subgraph was called.</p>
			) : (
				<table style={TABLE}>
					<tbody>
						{plan.fetches.map((call) => (
							<tr key={call.order} title={call.error}>
								<td style={CELL}>{call.order}</td>
								<td style={CELL}>{call.subgraph}</td>
								<td style={CELL}>{`${call.durationMs} ms`}</td>
								<td style={{ ...CELL, width: '50%' }}>
									<Bar call={call} totalMs={plan.totalMs} />
								</td>
								<td style={CELL}>{call.status === 'error' ? 'error' : ''}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</>
	);
}

const NO_PLAN =
	'The last response has no query plan. The router adds it only with its explain option on and outside production (graxia-router dev turns it on).';

/** The content of the Explain tab: the plan of the last response. */
export function ExplainPanel({ store }: { store: PlanStore }) {
	const state = useSyncExternalStore(store.subscribe, store.get);
	return (
		<div style={PANEL} data-testid="explain-panel">
			<h3 style={{ marginTop: 0 }}>Explain</h3>
			{state.kind === 'idle' ? (
				<p>Run a query to see which subgraph answers each field.</p>
			) : state.kind === 'none' ? (
				<p>{NO_PLAN}</p>
			) : (
				<Plan plan={state.plan} />
			)}
		</div>
	);
}

function Icon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			aria-hidden="true"
		>
			<path d="M3 5h8M3 10h12M3 15h6" />
		</svg>
	);
}

/** The GraphiQL plugin of the Explain tab. */
export function explainPlugin(store: PlanStore): GraphiQLPlugin[] {
	return [
		{
			title: 'Explain',
			icon: Icon,
			content: () => <ExplainPanel store={store} />,
		},
	];
}
