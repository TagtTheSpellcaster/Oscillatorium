/*
 * Oscillatorium - service worker
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * Makes the app installable and usable offline. Strategy: network first, falling back to the
 * cache. Online, the page always comes from the server (so a new version is picked up at once);
 * offline, the last copy that was fetched is used.
 * Bump CACHE_NAME on every release so that old caches are removed.
 */
const CACHE_NAME = 'oscillatorium-1.10';

// Paths are relative to this file, so the app also works from a sub-folder (e.g. GitHub Pages)
const APP_SHELL = [
    './',
    'index.html',
    'style.css',
    'app.js',
    'manifest.json',
    'icon-192.png',
    'icon-512.png',
    'favicon.ico'
];

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        // One file at a time: a missing file must not make the whole installation fail
        await Promise.all(APP_SHELL.map(async (url) => {
            try {
                const res = await fetch(url, { cache: 'reload' });
                if (res.ok) await cache.put(url, res);
            } catch (e) { /* ignored: the file is cached later, when it is first requested */ }
        }));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(n => n.startsWith('oscillatorium-') && n !== CACHE_NAME).map(n => caches.delete(n)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return; // only the app's own files

    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
            const res = await fetch(req);
            if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
            return res;
        } catch (e) {
            const cached = await cache.match(req, { ignoreSearch: true });
            if (cached) return cached;
            if (req.mode === 'navigate') {
                const shell = await cache.match('index.html') || await cache.match('./');
                if (shell) return shell;
            }
            throw e;
        }
    })());
});
