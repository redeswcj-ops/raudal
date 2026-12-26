export class ProviderError extends Error { expected = true; }
export const call = (url, opts = {}) => fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error', ...opts });
