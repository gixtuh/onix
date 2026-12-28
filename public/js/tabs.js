// ./public/js/tabs.js

import { engine } from "./engine.js";
import { observeDocumentMetadata } from "./tab-metadata.js";

let sequence = 0;
export class Tab {
	id;
	url;
	title = "new tab";
	favicon = null;
	loading = false;
	error = null;
	session = null;
	element;
	history = [];
	historyIndex = -1;
	#manager;
	#sessionPending = null;
	#sessionGeneration = 0;
	#retiringSessions = new Set();
	#destroyed = false;
	#metadataStop = null;
	#metadataDocument = null;
	#metadataPoll = null;
	#metadataPreviousDocument = null;
	#metadataAwaitingDocument = false;

	constructor(manager, options = {}) {
		this.id = `tab-${++sequence}`;
		this.url = options.url ?? "";
		this.#manager = manager;

		this.element = document.createElement("iframe");
		this.element.className = "frame";
		this.element.dataset.tabId = this.id;
		this.element.addEventListener("load", () => {
			const document = this.#getFrameDocument();
			this.#watchDocumentMetadata();
			if (!this.#metadataAwaitingDocument && document?.readyState === "complete") {
				this.#stopMetadataPolling();
			}
		});
		this.element.setAttribute(
			"sandbox",
			"allow-forms allow-modals allow-popups allow-presentation allow-same-origin allow-scripts allow-downloads",
		);
		this.element.setAttribute(
			"allow",
			"autoplay; fullscreen; clipboard-read; clipboard-write",
		);
	}

	get closed() {
		return this.#destroyed;
	}

	attachTo(manager, container) {
		if (this.#destroyed) return;
		const currentUrl = this.url;
		this.#sessionGeneration++;
		this.#stopMetadataPolling();
		this.#metadataStop?.();
		this.#metadataStop = null;
		this.#metadataDocument = null;
		this.#metadataPreviousDocument = null;
		this.#metadataAwaitingDocument = false;
		const oldSession = this.session;
		this.session = null;
		this.#sessionPending = null;
		this.#manager = manager;

		if (oldSession) {
			// Keep the old Scramjet route alive while the destination's isolated
			// website data is copied. The iframe itself is removed immediately;
			// only its service-worker request route is retained briefly.
			oldSession.retire();
			this.#retiringSessions.add(oldSession);
			const releaseAfterFork = () => {
				const timer = setTimeout(() => {
					oldSession.releaseRetiredFrame();
					this.#retiringSessions.delete(oldSession);
				}, 5000);
				if (typeof timer?.unref === "function") timer.unref();
			};
			Promise.resolve(manager.storageReady).then(releaseAfterFork, releaseAfterFork);
		}

		container.append(this.element);
		if (currentUrl) void this.go(currentUrl);
	}

	#getFrameDocument() {
		try {
			return this.element.contentDocument ?? null;
		} catch {
			return null;
		}
	}

	#rewriteFaviconUrl(url) {
		if (!url) return null;

		try {
			// Scramjet registers its Controller Frame on the iframe using this
			// shared symbol. Reuse that frame's context so the favicon is routed
			// through the same /~/sj/<frame>/... prefix as the proxied page.
			const frame = this.element[Symbol.for("controller frame handle")];
			const scramjet = globalThis.$scramjet;
			if (!frame?.context || typeof scramjet?.rewriteUrl !== "function") {
				console.warn("[Onix] Scramjet context is unavailable; cannot rewrite favicon:", url);
				return null;
			}

			const target = new URL(url, this.url || location.href);
			if (target.protocol !== "http:" && target.protocol !== "https:") {
				return target.href;
			}

			// Avoid rewriting a URL a second time if the metadata helper already
			// returned this frame's proxied URL.
			const prefix = frame.context.prefix;
			if (prefix && target.origin === prefix.origin && target.pathname.startsWith(prefix.pathname)) {
				return target.href;
			}

			// This matches Controller Frame.go(): Scramjet expects a URLMeta
			// object with the Onix origin and base URL. Scramjet handles the
			// destination URL using its standard proxy URL format.
			const base = new URL(location.href);
			return scramjet.rewriteUrl(target.href, frame.context, { origin: base, base });
		} catch (error) {
			console.warn("[Onix] Failed to rewrite favicon URL:", url, error);
			return null;
		}
	}

	#resetMetadata(url = this.url) {
		this.title = url || "new tab";
		this.favicon = null;
		this.#beginMetadataNavigation();
	}

	#beginMetadataNavigation() {
		if (this.#destroyed || this.element.srcdoc) return;

		if (!this.#metadataAwaitingDocument) {
			const currentDocument = this.#getFrameDocument();
			if (this.#metadataDocument && currentDocument && currentDocument !== this.#metadataDocument) {
				// The new Document committed before Scramjet's loading callback.
				this.#watchDocumentMetadata();
			} else {
				this.#metadataPreviousDocument = currentDocument ?? this.#metadataDocument;
				this.#metadataAwaitingDocument = Boolean(this.#metadataPreviousDocument);
			}
		}

		this.#startMetadataPolling();
	}

	#startMetadataPolling() {
		if (this.#destroyed || this.element.srcdoc || this.#metadataPoll !== null) return;

		// The iframe's load event is too late for parser-time metadata. Poll only
		// during navigation so we can attach as soon as contentDocument changes.
		this.#watchDocumentMetadata();
		this.#metadataPoll = setInterval(() => {
			this.#watchDocumentMetadata();
		}, 50);
	}

	#stopMetadataPolling() {
		if (this.#metadataPoll === null) return;
		clearInterval(this.#metadataPoll);
		this.#metadataPoll = null;
	}

	#finishMetadataNavigation() {
		const currentDocument = this.#getFrameDocument();
		if (this.#metadataAwaitingDocument && currentDocument === this.#metadataPreviousDocument) {
			// A same-document navigation keeps the existing Document and observer.
			this.#metadataAwaitingDocument = false;
			this.#metadataPreviousDocument = null;
		}
		this.#watchDocumentMetadata();
		// UrlWatcherPlugin can also report ready when it first sees a URL, before
		// the iframe's native load event. Keep polling an early/new Document until
		// it reaches complete; the iframe load listener is the final backstop.
		if (!this.#metadataAwaitingDocument && currentDocument?.readyState === "complete") {
			this.#stopMetadataPolling();
		}
	}

	#watchDocumentMetadata() {
		if (this.#destroyed || this.element.srcdoc) return false;
		const document = this.#getFrameDocument();
		if (!document) return false;

		// Do not let the previous page overwrite the provisional URL metadata
		// while the next navigation is still waiting for its new Document.
		if (this.#metadataAwaitingDocument && document === this.#metadataPreviousDocument) return false;
		if (this.#metadataAwaitingDocument) {
			this.#metadataAwaitingDocument = false;
			this.#metadataPreviousDocument = null;
		}
		if (document === this.#metadataDocument) return true;

		this.#metadataStop?.();
		this.#metadataDocument = document;
		this.#metadataStop = observeDocumentMetadata(document, this.url, metadata => {
			if (this.#destroyed || this.#metadataDocument !== document) return;
			this.title = metadata.title;
			this.favicon = this.#rewriteFaviconUrl(metadata.favicon);
			this.#manager.emit();
		});
		return true;
	}
	#handlers() {
		return {
			url: url => {
				if (this.element.srcdoc) return;
				this.record(url);
				this.error = null;
				// URL changes can be SPA pushState/replaceState events. Keep the
				// current observer alive instead of resetting metadata here.
				this.#manager.emit();
			},
			loading: () => {
				this.loading = true;
				this.#beginMetadataNavigation();
				this.#manager.emit();
			},
			ready: () => {
				this.loading = false;
				this.#finishMetadataNavigation();
				this.#manager.emit();
			},
			error: error => {
				this.loading = false;
				this.error = error?.message ?? String(error);
				this.#finishMetadataNavigation();
				this.#manager.emit();
			},
			escape: url => this.#manager.open(url),
			// Scramjet popup requests are routed into the existing in-app tab
			// manager. These callbacks never call the parent browser's window.open().
			openTab: url => this.#manager.open(url ?? ""),
			closeTab: tab => tab?.close?.(),
			focusTab: tab => tab?.focus?.(),
			tabId: this.id,
		};
	}

	async ensureSession() {
		if (this.session) return this.session;
		if (this.#sessionPending) return this.#sessionPending;
		if (this.#destroyed) throw new Error("This tab has been closed.");

		const generation = this.#sessionGeneration;
		const manager = this.#manager;
		const pending = (async () => {
			await manager.storageReady;
			if (this.#destroyed || generation !== this.#sessionGeneration || manager !== this.#manager) return null;

			const session = await engine.createSession(this.element, manager.windowId, this.#handlers());
			if (this.#destroyed || generation !== this.#sessionGeneration || manager !== this.#manager) {
				session.destroy();
				return null;
			}
			this.session = session;
			return session;
		})();
		this.#sessionPending = pending;

		try {
			const session = await pending;
			if (!session && !this.#destroyed && generation !== this.#sessionGeneration) {
				return this.ensureSession();
			}
			return session;
		} finally {
			if (this.#sessionPending === pending) this.#sessionPending = null;
		}
	}

	async go(url) {
		this.#resetMetadata(url);
		if (this.#destroyed) return;
		this.element.removeAttribute("srcdoc");

		try {
			let session;
			while (!session && !this.#destroyed) session = await this.ensureSession();
			if (this.#destroyed || !session) return;

			this.record(url);
			session.go(url);
			this.#manager.emit();
		} catch (error) {
			if (this.#destroyed) return;
			this.loading = false;
			this.error = error?.message ?? String(error);
			this.#finishMetadataNavigation();
			console.error("[Onix] Could not initialize the tab's Scramjet session:", error);
			this.#manager.emit();
		}
	}

	record(url) {
		if (this.history[this.historyIndex] === url) {
			this.url = url;
			return;
		}

		const existing = this.history.lastIndexOf(url, this.historyIndex - 1);
		if (existing >= 0) {
			this.historyIndex = existing;
			this.url = url;
			return;
		}

		this.history.splice(this.historyIndex + 1);
		this.history.push(url);
		this.historyIndex = this.history.length - 1;
		this.url = url;
	}

	get canGoBack() {
		return this.historyIndex > 0;
	}

	get canGoForward() {
		return this.historyIndex >= 0 && this.historyIndex < this.history.length - 1;
	}

	back() {
		if (!this.canGoBack) return null;
		this.historyIndex--;
		return this.history[this.historyIndex] ?? null;
	}

	forward() {
		if (!this.canGoForward) return null;
		this.historyIndex++;
		return this.history[this.historyIndex] ?? null;
	}

	reload() {
		if (!this.session || this.#destroyed) return;
		this.loading = true;
		this.#beginMetadataNavigation();
		this.#manager.emit();
		this.session.reload();
	}

	focus() {
		if (!this.#destroyed) this.#manager.select(this.id);
	}

	close() {
		if (!this.#destroyed) this.#manager.close(this.id);
	}

	destroy() {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#sessionGeneration++;
		this.#stopMetadataPolling();
		this.#metadataStop?.();
		this.#metadataStop = null;
		this.#metadataDocument = null;
		this.#metadataPreviousDocument = null;
		this.#metadataAwaitingDocument = false;
		this.session?.destroy();
		this.session = null;
		for (const session of this.#retiringSessions) session.releaseRetiredFrame();
		this.#retiringSessions.clear();
		void this.#sessionPending?.then(session => session?.destroy(), () => {});
		this.#sessionPending = null;
		this.element.remove();
	}
}

export class TabManager {
	tabs = [];
	activeId = null;
	#container;
	#listeners = new Set();
	#pendingForks = new Set();
	#destroyed = false;
	windowId;
	storageReady;

	constructor(container, windowId, { forkFrom = null } = {}) {
		this.#container = container;
		this.windowId = String(windowId ?? `window-unassigned-${++sequence}`);
		this.storageReady = engine.registerWindow(this.windowId).then(async () => {
			if (forkFrom != null) await engine.forkWindowData(forkFrom, this.windowId);
		});
	}

	onChange(fn) {
		this.#listeners.add(fn);
		return () => this.#listeners.delete(fn);
	}

	emit() {
		for (const fn of this.#listeners) fn(this);
	}

	get active() {
		return this.tabs.find(tab => tab.id === this.activeId) ?? null;
	}

	open(url = "", options = {}) {
		if (this.#destroyed) throw new Error("This window has been closed.");
		const tab = new Tab(this, { url });
		this.tabs.push(tab);
		this.#container.append(tab.element);

		if (!options.background || !this.activeId) this.select(tab.id);
		else this.emit();

		if (url) void tab.go(url);
		return tab;
	}

	select(id) {
		if (!this.tabs.some(tab => tab.id === id)) return;
		this.activeId = id;
		this.#syncFrames();
		this.emit();
	}

	close(id) {
		const index = this.tabs.findIndex(tab => tab.id === id);
		if (index === -1) return;

		const [tab] = this.tabs.splice(index, 1);
		tab.destroy();

		if (this.activeId === id) {
			const next = this.tabs[index] ?? this.tabs[index - 1] ?? null;
			this.activeId = next?.id ?? null;
		}

		this.#syncFrames();
		this.emit();
	}

	closeOthers(id) {
		for (const tab of [...this.tabs]) {
			if (tab.id !== id) tab.destroy();
		}
		this.tabs = this.tabs.filter(tab => tab.id === id);
		this.activeId = id;
		this.#syncFrames();
		this.emit();
	}

	move(id, toIndex) {
		const fromIndex = this.tabs.findIndex(tab => tab.id === id);
		if (fromIndex === -1) return;

		const [tab] = this.tabs.splice(fromIndex, 1);
		const index = Math.max(0, Math.min(toIndex, this.tabs.length));
		this.tabs.splice(index, 0, tab);
		this.emit();
	}

	transferTo(id, targetManager, toIndex = targetManager.tabs.length, { forkData = false } = {}) {
		if (!(targetManager instanceof TabManager) || targetManager === this || targetManager.#destroyed) return false;
		const fromIndex = this.tabs.findIndex(tab => tab.id === id);
		if (fromIndex === -1) return false;

		if (forkData) {
			const forkPromise = targetManager.storageReady.then(() =>
				engine.forkWindowData(this.windowId, targetManager.windowId)
			);
			targetManager.storageReady = forkPromise.then(() => undefined);
			this.#pendingForks.add(forkPromise);
			forkPromise.finally(() => this.#pendingForks.delete(forkPromise)).catch(error => {
				console.error("[Onix] Failed to fork website info while detaching a tab:", error);
			});
		}

		const [tab] = this.tabs.splice(fromIndex, 1);
		if (this.activeId === id) {
			const next = this.tabs[fromIndex] ?? this.tabs[fromIndex - 1] ?? null;
			this.activeId = next?.id ?? null;
		}

		const targetIndex = Math.max(0, Math.min(toIndex, targetManager.tabs.length));
		targetManager.tabs.splice(targetIndex, 0, tab);
		tab.attachTo(targetManager, targetManager.#container);
		targetManager.activeId = tab.id;

		this.#syncFrames();
		targetManager.#syncFrames();
		this.emit();
		targetManager.emit();
		return true;
	}

	destroy() {
		if (this.#destroyed) return;
		this.#destroyed = true;
		for (const tab of this.tabs) tab.destroy();
		this.tabs = [];
		this.activeId = null;
		this.#syncFrames();
		this.emit();
		const pending = [this.storageReady, ...this.#pendingForks];
		void Promise.allSettled(pending).then(() => engine.clearWindowData(this.windowId));
	}

	#syncFrames() {
		for (const tab of this.tabs) {
			tab.element.classList.toggle("frame--active", tab.id === this.activeId);
		}
	}
}
