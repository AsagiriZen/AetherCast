import { lazy, type ComponentType } from 'react';

const RELOAD_FLAG = 'aether_chunk_reload_v1';

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|dynamically imported module/i.test(msg);
}

export function triggerOneShotReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0);
    // Avoid infinite reload loops if offline or genuinely missing
    if (Date.now() - last < 15000) return false;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      if (isChunkLoadError(err) && triggerOneShotReload()) {
        // Wait forever while browser reloads to the fresh deployment
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
