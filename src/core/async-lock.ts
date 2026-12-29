/**
 * Ref-counted per-key AsyncLock (zero unbounded Map growth).
 *
 * Serializes concurrent async work for the same key (per-chat compaction,
 * per-source ingestion/retry, per-entity embedding) while allowing unrelated
 * keys to proceed in parallel. Entries evict automatically when `holders === 0`.
 */

interface KeyQueue {
	tail: Promise<void>;
	holders: number;
}

export class KeyedAsyncLock {
	readonly #queues = new Map<string, KeyQueue>();

	/** Number of keys currently tracked (for leak-free verification in tests). */
	get activeKeyCount(): number {
		return this.#queues.size;
	}

	/** Acquire exclusive ownership of `key`; call the returned release function in `finally`. */
	async acquire(key: string): Promise<() => void> {
		const existing = this.#queues.get(key);
		const prevTail = existing?.tail ?? Promise.resolve();
		let releaseCurrent!: () => void;
		const nextTail = new Promise<void>((resolve) => {
			releaseCurrent = resolve;
		});
		const entry: KeyQueue = existing
			? { tail: nextTail, holders: existing.holders + 1 }
			: { tail: nextTail, holders: 1 };
		this.#queues.set(key, entry);

		await prevTail;

		let released = false;
		return () => {
			if (released) return;
			released = true;
			const current = this.#queues.get(key);
			if (current) {
				current.holders -= 1;
				if (current.holders <= 0) {
					this.#queues.delete(key);
				}
			}
			releaseCurrent();
		};
	}

	/** Run `fn` exclusively under `key`, always releasing on resolution or throw. */
	async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
		const release = await this.acquire(key);
		try {
			return await fn();
		} finally {
			release();
		}
	}
}
