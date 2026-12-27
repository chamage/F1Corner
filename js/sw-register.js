// Registers the service worker (offline support) and reloads once when a new version takes over
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => {
        console.log('[ServiceWorker] Registered!', reg.scope);
        
        // Check for service worker updates
        reg.addEventListener('updatefound', () => {
          const installingWorker = reg.installing;
          console.log('[ServiceWorker] New service worker installing...');
          
          installingWorker.addEventListener('statechange', () => {
            if (installingWorker.state === 'installed') {
              if (navigator.serviceWorker.controller) {
                console.log('[ServiceWorker] New version installed and ready.');
              } else {
                console.log('[ServiceWorker] Content cached for offline use.');
              }
            }
          });
        });
      })
      .catch(err => console.warn('[ServiceWorker] Registration failed:', err));
  });

  // Reload the page automatically when a new service worker takes control (claims client)
  // (not on the very first visit, when there was no older version to replace)
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing || !hadController) return;
    refreshing = true;
    console.log('[ServiceWorker] Controller changed. Reloading page for instant update...');
    window.location.reload();
  });
}
