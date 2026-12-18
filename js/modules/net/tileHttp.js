// ====================================
// TILE HTTP — shared fetch helpers for offline map tile providers
// ====================================
// Typed errors, Retry-After parsing, bounded body reads and timeouts. Error messages never
// include request URLs, so custom source URLs (and any query secrets) are not logged.

export class TileFetchError extends Error {
	constructor(kind, message, { status = null, retryAfterMs = null } = {}) {
		super(message);
		this.name = 'TileFetchError';
		this.kind = kind;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}

	/** Errors that describe the provider (outage, throttling) rather than a single tile. */
	get providerWide() {
		return ['rate-limited', 'server', 'network', 'timeout'].includes(this.kind);
	}
}

/** Retry-After as milliseconds from `nowMs`; accepts delta-seconds or an HTTP date. */
export function parseRetryAfter(value, nowMs = Date.now()) {
	if (value === null || value === undefined) return null;
	const text = String(value).trim();
	if (!text) return null;
	if (/^\d+$/.test(text)) return Number(text) * 1000;
	const date = Date.parse(text);
	return Number.isFinite(date) ? Math.max(0, date - nowMs) : null;
}

export function responseError(response, label, nowMs = Date.now()) {
	const status = response.status;
	if (status === 429 || status === 503) {
		return new TileFetchError('rate-limited', `${label} is throttling requests (HTTP ${status})`, {
			status, retryAfterMs: parseRetryAfter(response.headers?.get?.('retry-after'), nowMs)
		});
	}
	if (status === 404 || status === 204) return new TileFetchError('no-data', `${label} has no tile here (HTTP ${status})`, { status });
	if (status >= 500) return new TileFetchError('server', `${label} is unavailable (HTTP ${status})`, { status });
	return new TileFetchError('http', `${label} rejected the tile request (HTTP ${status})`, { status });
}

/** Combines a caller signal with a timeout; `dispose` clears the timer. */
export function timeoutSignal(signal, ms) {
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => { timedOut = true; controller.abort(); }, ms);
	const onAbort = () => controller.abort();
	if (signal?.aborted) controller.abort();
	else signal?.addEventListener?.('abort', onAbort, { once: true });
	return {
		signal: controller.signal,
		timedOut: () => timedOut,
		dispose() {
			clearTimeout(timer);
			signal?.removeEventListener?.('abort', onAbort);
		}
	};
}

/** Reads at most `maxBytes`; larger payloads are cancelled and rejected instead of truncated. */
export async function readBoundedBytes(response, maxBytes, label) {
	const declared = Number(response.headers?.get?.('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) {
		throw new TileFetchError('oversize', `${label} tile exceeds ${Math.round(maxBytes / 1024)} KB`);
	}
	const reader = response.body?.getReader?.();
	if (!reader) {
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength > maxBytes) throw new TileFetchError('oversize', `${label} tile exceeds ${Math.round(maxBytes / 1024)} KB`);
		return bytes;
	}
	const chunks = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			try { await reader.cancel(); } catch { /* already closed */ }
			throw new TileFetchError('oversize', `${label} tile exceeds ${Math.round(maxBytes / 1024)} KB`);
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** Normalises thrown fetch/abort failures into TileFetchError without exposing URLs. */
export function networkError(error, label, timedOut = false) {
	if (error instanceof TileFetchError) return error;
	if (timedOut) return new TileFetchError('timeout', `${label} request timed out`);
	if (error?.name === 'AbortError') return new TileFetchError('aborted', `${label} request was cancelled`);
	return new TileFetchError('network', `${label} could not be reached`);
}
