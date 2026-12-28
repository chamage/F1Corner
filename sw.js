const CACHE_NAME = 'pitcorner-shell-v181'; // v181: new lists and pages under History
const STATIC_ASSETS = [
  './',
  './index.html',
  './index.css',
  './theme.css',
  './whatif.css',
  './profile.css',
  './manifest.json',
  './js/app.js',
  './js/sw-register.js',
  './js/api.js',
  './js/utils.js',
  './js/pages.js',
  './js/router.js',
  './js/links.js',
  './js/page.js',
  './js/history.js',
  './js/countries.js',
  './js/page-hold.js',
  './js/ask.js',
  './js/season-data.js',
  './js/db.js',
  './js/favorites.js',
  './js/dashboard.js',
  './js/standings.js',
  './js/calendar.js',
  './js/race-detail.js',
  './js/race-parts.js',
  './js/race-results.js',
  './js/race-grid.js',
  './js/race-charts.js',
  './js/race-lines.js',
  './js/track-outline.js',
  './js/points-race.js',
  './js/race-strategy.js',
  './js/race-overtakes.js',
  './js/race-incidents.js',
  './js/changelog.js',
  './js/telemetry.js',
  './js/track-view.js',
  './js/title-odds.js',
  './js/h2h.js',
  './js/alltime.js',
  './js/career-stats.js',
  './js/career.js',
  './js/team-stats.js',
  './js/team-career.js',
  './js/daily.js',
  './js/daily-engine.js',
  './js/games.js',
  './js/game-parts.js',
  './js/grid.js',
  './js/grid-engine.js',
  './js/track-game.js',
  './js/track-engine.js',
  './js/podium.js',
  './js/link.js',
  './js/link-engine.js',
  './js/spoilers.js',
  './js/spoiler-switch.js',
  './js/on-this-day.js',
  './js/share-card.js',
  './js/driver-finder.js',
  './js/driver-profile.js',
  './js/highlights.js',
  './js/profile-modal.js',
  './js/race-driver.js',
  './js/driver-photos.js',
  './js/old-seasons.js',
  './js/session-details.js',
  './js/weekend-times.js',
  './js/team-profile.js',
  './js/feedback-support.js',
  './js/charts.js',
  './js/season-picker.js',
  './js/alt-history.js',
  './js/whatif-engine.js',
  './logo.svg',
  './icon-192.png',
  './icon-512.png',
  './favicon.ico'
];

// Install: Cache all static shell files
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      const requests = STATIC_ASSETS.map(url => new Request(url, { cache: 'reload' }));
      return cache.addAll(requests);
    }).then(() => self.skipWaiting())
  );
});

// Activate: Clean up old static caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch: Advanced caching strategies based on request type
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Only handle GET requests and local assets (avoid caching external API telemetry)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // 1. If user triggered a manual reload (F5 / Ctrl+F5), bypass cache and fetch fresh from network
  const isReload = event.request.cache === 'reload' || event.request.cache === 'no-cache';
  if (isReload) {
    event.respondWith(
      fetch(event.request).then(networkResponse => {
        return caches.open(CACHE_NAME).then(cache => {
          if (networkResponse.status === 200) {
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        });
      }).catch(() => {
        // Fallback to cache if network is offline
        return caches.match(event.request);
      })
    );
    return;
  }

  // Prepared season data: always try the network first so new results show up, cache for offline
  if (url.pathname.includes('/data/')) {
    event.respondWith(
      fetch(event.request).then(networkResponse => {
        if (networkResponse.status === 200) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return networkResponse;
      }).catch(() => caches.match(event.request).then(hit => hit || Response.error()))
    );
    return;
  }

  // 2. For navigation requests (like index.html), use Network-First strategy to guarantee instant updates
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then(networkResponse => {
        return caches.open(CACHE_NAME).then(cache => {
          if (networkResponse.status === 200) {
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        });
      }).catch(() => {
        // caches.match() returns a promise, so `a || b` would never reach the fallback
        return caches.match(event.request).then(hit => hit || caches.match('./index.html'));
      })
    );
    return;
  }

  // 3. For sub-resources, use Stale-While-Revalidate Strategy (serve from cache, update in background)
  event.respondWith(
    caches.open(CACHE_NAME).then(cache => {
      return cache.match(event.request).then(cachedResponse => {
        const fetchPromise = fetch(event.request)
          .then(networkResponse => {
            if (networkResponse.status === 200) {
              cache.put(event.request, networkResponse.clone());
            }
            return networkResponse;
          })
          // Offline: fall back to the cached copy, or a proper network error (never undefined)
          .catch(() => cachedResponse || Response.error());

        return cachedResponse || fetchPromise;
      });
    })
  );
});
