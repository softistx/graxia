import type { PlanCache } from './cache';
import { KEY_PREFIX } from './key';

/** A document the router has served, with how often. */
export interface HotEntry {
	/** The normalized document. */
	readonly text: string;
	readonly operationName: string | null;
	hits: number;
}

/** The most documents tracked; the least used goes when a new one arrives. */
const MAX_TRACKED = 500;
/** The most documents kept in the store's hot list. */
const MAX_STORED = 100;
/** The shortest time between two writes of the hot list. */
const FLUSH_EVERY_MS = 30_000;
const HOT_KEY = `${KEY_PREFIX}hot`;

/** The hottest documents of a router, by hit count: what the warm-up plans again. */
export interface HotTracker {
	/** Counts one use of a document. */
	touch(text: string, operationName: string | null): void;
	/** The `n` most used documents, hottest first. */
	top(n: number): HotEntry[];
	/** Writes the hot list to the store now; a swap does it, so that a router that starts later learns it. */
	flush(): Promise<void>;
	/** Merges the store's hot list into the counts: a cold start learns what the other routers served. */
	load(): Promise<void>;
}

const idOf = (text: string, operationName: string | null) =>
	`${operationName ?? ''}\n${text}`;

/** Creates the tracker; with a store, its hot list is written back at most every 30 seconds. */
export function createHotTracker(
	cache: PlanCache,
	now: () => number = Date.now,
): HotTracker {
	const entries = new Map<string, HotEntry>();
	let flushed = now();
	const top = (n: number) =>
		[...entries.values()].sort((a, b) => b.hits - a.hits).slice(0, n);
	const evict = () => {
		let coldest: [string, HotEntry] | undefined;
		for (const entry of entries)
			if (!coldest || entry[1].hits < coldest[1].hits) coldest = entry;
		if (coldest) entries.delete(coldest[0]);
	};
	const flush = async () => {
		flushed = now();
		if (entries.size === 0) return;
		const list = JSON.stringify(top(MAX_STORED));
		await cache.bounded((store) => store.set(HOT_KEY, list));
	};
	return {
		touch(text, operationName) {
			const id = idOf(text, operationName);
			const entry = entries.get(id);
			if (entry) entry.hits += 1;
			else {
				if (entries.size >= MAX_TRACKED) evict();
				entries.set(id, { text, operationName, hits: 1 });
			}
			if (cache.store && now() - flushed >= FLUSH_EVERY_MS) void flush();
		},
		top,
		flush,
		async load() {
			const raw = await cache.bounded((store) => store.get(HOT_KEY));
			if (!raw) return;
			let list: unknown;
			try {
				list = JSON.parse(raw);
			} catch {
				return;
			}
			if (!Array.isArray(list)) return;
			for (const item of list as Partial<HotEntry>[]) {
				if (typeof item?.text !== 'string' || typeof item.hits !== 'number')
					continue;
				const operationName =
					typeof item.operationName === 'string' ? item.operationName : null;
				const id = idOf(item.text, operationName);
				const known = entries.get(id);
				if (known) known.hits = Math.max(known.hits, item.hits);
				else if (entries.size < MAX_TRACKED)
					entries.set(id, { text: item.text, operationName, hits: item.hits });
			}
		},
	};
}
