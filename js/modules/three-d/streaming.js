// Cooperative jobs yield between bounded batches; the visible scene is never cleared while building.
export function createStreamingQueue(clock = () => performance.now()) {
	const jobs = new Map();
	let maxSliceMs = 0;
	let maxStepMs = 0;
	let slowestStep = '';
	let completed = 0;
	return {
		set(key, iterator, cancel = () => iterator.return?.()) {
			const previous = jobs.get(key);
			if (previous) previous.cancel();
			jobs.set(key, { iterator, cancel });
		},
		has: key => jobs.has(key),
		step(budgetMs = 3) {
			const start = clock();
			for (const [key, job] of jobs) {
				do {
					const stepStart = clock();
					const result = job.iterator.next();
					const stepMs = clock() - stepStart;
					if (stepMs > maxStepMs) { maxStepMs = stepMs; slowestStep = job.iterator.phase || key; }
					if (result.done) {
						jobs.delete(key);
						completed++;
						break;
					}
				} while (clock() - start < budgetMs);
				if (clock() - start >= budgetMs) break;
			}
			maxSliceMs = Math.max(maxSliceMs, clock() - start);
		},
		clear() {
			for (const job of jobs.values()) job.cancel();
			jobs.clear();
		},
		resetStats() { maxSliceMs = 0; maxStepMs = 0; slowestStep = ''; },
		stats: () => ({ pending: jobs.size, completed, maxSliceMs, maxStepMs, slowestStep })
	};
}
