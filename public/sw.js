// ./public/sw.js
importScripts("/controller/controller.sw.js");

(() => {
	const warn = console.warn.bind(console);
	const error = console.error.bind(console);
	const noop = () => {};

	self.console = {
		...console,
		log: noop,
		info: noop,
		debug: noop,
		trace: noop,
		dir: noop,
		table: noop,
		group: noop,
		groupEnd: noop,
		groupCollapsed: noop,
		time: noop,
		timeEnd: noop,
		warn,
		error
	};
})();

// Keep the service worker only for Scramjet routing. App requests fall through
// to the network and are never stored in Cache Storage for offline use.
self.addEventListener("fetch", event => {
	if ($scramjetController.shouldRoute(event)) {
		event.respondWith($scramjetController.route(event));
	}
});

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", event =>
	event.waitUntil(self.clients.claim())
);
