export type AppRouteView = 'library' | 'reader' | 'settings';

export interface NavRoute {
  view: AppRouteView;
  bookId: string | null;
  shelfId: string | null;
  seriesId: string | null;
  settingsTab: string | null;
}

export function parseNavHash(rawHash: string): NavRoute {
  const clean = (rawHash || '').replace(/^#\/?/, '').trim();
  if (!clean || clean === 'library') {
    return { view: 'library', bookId: null, shelfId: null, seriesId: null, settingsTab: null };
  }

  const parts = clean.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });

  if (parts[0] === 'settings') {
    return {
      view: 'settings',
      bookId: null,
      shelfId: null,
      seriesId: null,
      settingsTab: parts[1] || null
    };
  }

  if (parts[0] === 'reader' && parts[1]) {
    return {
      view: 'reader',
      bookId: parts[1],
      shelfId: null,
      seriesId: null,
      settingsTab: null
    };
  }

  if (parts[0] === 'shelf' && parts[1]) {
    if (parts[2] === 'series' && parts[3]) {
      return {
        view: 'library',
        bookId: null,
        shelfId: parts[1],
        seriesId: parts[3],
        settingsTab: null
      };
    }
    return {
      view: 'library',
      bookId: null,
      shelfId: parts[1],
      seriesId: null,
      settingsTab: null
    };
  }

  if (parts[0] === 'series' && parts[1]) {
    return {
      view: 'library',
      bookId: null,
      shelfId: null,
      seriesId: parts[1],
      settingsTab: null
    };
  }

  return { view: 'library', bookId: null, shelfId: null, seriesId: null, settingsTab: null };
}

export function formatNavHash(route: Partial<NavRoute> & { view: AppRouteView }): string {
  const enc = (s: string) => encodeURIComponent(s);
  if (route.view === 'settings') {
    return route.settingsTab ? `#settings/${enc(route.settingsTab)}` : '#settings';
  }
  if (route.view === 'reader' && route.bookId) {
    return `#reader/${enc(route.bookId)}`;
  }
  if (route.shelfId && route.seriesId) {
    return `#shelf/${enc(route.shelfId)}/series/${enc(route.seriesId)}`;
  }
  if (route.shelfId) {
    return `#shelf/${enc(route.shelfId)}`;
  }
  if (route.seriesId) {
    return `#series/${enc(route.seriesId)}`;
  }
  return '#library';
}
