import type { PlanCache } from './cache';

/** A document the router has served, with how often. */
export interface HotEntry {
	/** The normalized document. */
	readonly text: string;
	readonly operationName: string | null;
	hits: number;
	/** Whether the text may go to the shared store: it holds no value of its own. */
	readonly shareable: boolean;
}

/** The most documents tracked; the least used goes when a new one arrives. */
const MAX_TRACKED = 500;
/** The most documents kept in the store's hot list. */
const MAX_STORED = 100;
/** The longest document text read from or written to the store. */
export const MAX_TEXT_LENGTH = 10_000;
/** The shortest time between two writes of the hot list. */
const FLUSH_EVERY_MS = 30_000;
/** A document is planned in the background, and shared, once it has been seen this many times. */
export const MIN_SEEN = 2;

/** The hottest documents of a router, by hit count: what the warm-up plans again. */
export interface HotTracker {
	/** Counts one use of a document and returns how many times it has been seen. */
	touch(text: string, operationName: string | null, shareable: boolean): number;
	/** How many times a document has been seen, without counting it. */
	seen(text: string, operationName: string | null): number;
	/** The `n` most used documents seen at least `MIN_SEEN` times, hottest first. */
	top(n: number): HotEntry[];
	/** Writes the shareable hot list to the store now; a swap does it, so that a router that starts later learns it. */
	flush(): Promise<void>;
	/** Merges the store's hot list into the counts: a cold start learns what the other routers served. */
	load(): Promise<void>;
}

const idOf = (text: string, operationName: string | null) =>
	`${operationName ?? ''}\n${text}`;

/** Whether a document may go to the store: shareable, and not over the length cap. */
const storable = (entry: HotEntry) =>
	entry.shareable && entry.text.length <= MAX_TEXT_LENGTH;

/** Drops the least used document. */
function evictColdest(entries: Map<string, HotEntry>): void {
	let coldest: [string, HotEntry] | undefined;
	for (const entry of entries)
		if (!coldest || entry[1].hits < coldest[1].hits) coldest = entry;
	if (coldest) entries.delete(coldest[0]);
}

/** Creates the tracker; with a store, its hot list is written back at most every 30 seconds. */
export function createHotTracker(
	cache: PlanCache,
	now: () => number = Date.now,
): HotTracker {
	const hotKey = `${cache.keyPrefix}hot`;
	const entries = new Map<string, HotEntry>();
	let flushed = now();
	const top = (n: number) =>
		[...entries.values()]
			.filter((entry) => entry.hits >= MIN_SEEN)
			.sort((a, b) => b.hits - a.hits)
			.slice(0, n);
	const flush = async () => {
		flushed = now();
		const list = top(entries.size).filter(storable).slice(0, MAX_STORED);
		if (list.length === 0) return;
		const body = JSON.stringify(list);
		await cache.bounded((store) =>
			store.set(hotKey, body, { ttlMs: cache.ttlMs }),
		);
	};
	return {
		touch(text, operationName, shareable) {
			const id = idOf(text, operationName);
			const entry = entries.get(id);
			let hits = 1;
			if (entry) hits = entry.hits += 1;
			else {
				if (entries.size >= MAX_TRACKED) evictColdest(entries);
				entries.set(id, { text, operationName, hits, shareable });
			}
			if (cache.store && now() - flushed >= FLUSH_EVERY_MS) void flush();
			return hits;
		},
		seen: (text, operationName) =>
			entries.get(idOf(text, operationName))?.hits ?? 0,
		top,
		flush,
		async load() {
			const raw = await cache.bounded((store) => store.get(hotKey));
			if (!raw) return;
			let list: unknown;
			try {
				list = JSON.parse(raw);
			} catch {
				return;
			}
			if (!Array.isArray(list)) return;
			for (const item of list as Partial<HotEntry>[]) {
				if (
					typeof item?.text !== 'string' ||
					item.text.length > MAX_TEXT_LENGTH ||
					typeof item.hits !== 'number' ||
					!Number.isFinite(item.hits)
				)
					continue;
				const operationName =
					typeof item.operationName === 'string' ? item.operationName : null;
				const id = idOf(item.text, operationName);
				const known = entries.get(id);
				if (known) known.hits = Math.max(known.hits, item.hits);
				else if (entries.size < MAX_TRACKED)
					entries.set(id, {
						text: item.text,
						operationName,
						hits: item.hits,
						shareable: true,
					});
			}
		},
	};
}
