import { DEFAULT_PLUGINS, GraphiQL } from 'graphiql';
import 'graphiql/style.css';
import { createRoot } from 'react-dom/client';
import type { Workers } from '../assets';
import { explainPlugin } from './explain';
import { explainTransport } from './explain-transport';
import { DevOverlay } from './overlay';
import { createPlanStore } from './plan';
import { buildTransport } from './transport';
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

const store = createPlanStore();
const base = buildTransport(config, url);
const transport = config.explain ? explainTransport(base, store) : base;

createRoot(root).render(
	<>
		<GraphiQL
			transport={transport}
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
