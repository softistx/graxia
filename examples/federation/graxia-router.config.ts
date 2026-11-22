// The config of `bun run dev` (`graxia-router dev`): the three subgraphs run as
// processes, composed from their SDL files, and the router follows each change.
import { defineRouterConfig } from '@softistx/graxia-router';
import { keyFromEnv } from './src/subgraphs/keys';

export default defineRouterConfig({
	subgraphs: {
		users: { url: 'http://127.0.0.1:4001/graphql' },
		products: { url: 'http://127.0.0.1:4002/graphql' },
		reviews: { url: 'http://127.0.0.1:4003/graphql' },
	},
	// Every call to a subgraph is signed; the processes read the same key.
	keys: keyFromEnv(),
	planCache: { max: 500 },
	server: { port: 4000 },
	dev: {
		sdl: {
			users: 'src/subgraphs/users.graphql',
			products: 'src/subgraphs/products.graphql',
			reviews: 'src/subgraphs/reviews.graphql',
		},
		commands: {
			users: {
				cmd: ['bun', 'run', '--watch', 'src/serve-subgraph.ts', 'users'],
			},
			products: {
				cmd: ['bun', 'run', '--watch', 'src/serve-subgraph.ts', 'products'],
			},
			reviews: {
				cmd: ['bun', 'run', '--watch', 'src/serve-subgraph.ts', 'reviews'],
			},
		},
	},
});
