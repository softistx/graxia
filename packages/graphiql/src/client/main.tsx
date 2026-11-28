import { createGraphiQLFetcher, type Fetcher } from '@graphiql/toolkit';
import { DEFAULT_PLUGINS, GraphiQL } from 'graphiql';
import { getOperationAST, parse } from 'graphql';
import { createClient } from 'graphql-ws';
import 'graphiql/style.css';
import { createRoot } from 'react-dom/client';
import type { Workers } from '../assets';
import { explainPlugin } from './explain';
import { DevOverlay } from './overlay';
import { createPlanStore, explainFetcher } from './plan';
import { sseOperation } from './sse';
import { installWorkers } from './workers';

interface Config {
	title: string;
	defaultQuery?: string;
	headers?: Record<string, string>;
	shouldPersistHeaders: boolean;
	subscriptions: 'ws' | 'sse' | false;
	explain?: true;
	devEvents?: string;
	workers: Workers;
}

const root = document.getElementById('graphiql');
if (!root) throw new Error('graphiql: #graphiql is missing');
const config = JSON.parse(root.dataset['config'] ?? '{}') as Config;
document.title = config.title;

installWorkers(config.workers);

const url = location.origin + location.pathname;

function isSubscription(query: string, operationName?: string | null): boolean {
	try {
		const ast = getOperationAST(parse(query), operationName);
		return ast?.operation === 'subscription';
	} catch {
		return false;
	}
}

function buildFetcher(): Fetcher {
	if (config.subscriptions === 'ws') {
		const wsUrl = url.replace(/^http/, 'ws');
		return createGraphiQLFetcher({
			url,
			wsClient: createClient({ url: wsUrl }),
		});
	}
	const plain = createGraphiQLFetcher({ url });
	if (config.subscriptions !== 'sse') return plain;
	return (params, options) =>
		isSubscription(params.query, params.operationName)
			? sseOperation(url, params, options?.headers ?? {})
			: plain(params, options);
}

const store = createPlanStore();
const fetcher = config.explain
	? explainFetcher(buildFetcher(), store)
	: buildFetcher();

createRoot(root).render(
	<>
		<GraphiQL
			fetcher={fetcher}
			{...(config.defaultQuery !== undefined
				? { defaultQuery: config.defaultQuery }
				: {})}
			{...(config.headers
				? { defaultHeaders: JSON.stringify(config.headers, null, 2) }
				: {})}
			{...(config.explain
				? { plugins: [...DEFAULT_PLUGINS, ...explainPlugin(store)] }
				: {})}
			shouldPersistHeaders={config.shouldPersistHeaders}
			isHeadersEditorEnabled
		/>
		{config.devEvents ? <DevOverlay path={config.devEvents} /> : null}
	</>,
);
