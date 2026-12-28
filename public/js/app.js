// ./public/js/app.js

import { resolveInput, formatForDisplay } from "./url.js";
import { TabManager } from "./tabs.js";
import { getSearchEngine, getSettings } from "./settings.js";

const $ = (selector, root = document) => root.querySelector(selector);
const desktop = $("#desktop");

// Diagnostics are opt-in from the outer Onix page URL only. URLSearchParams.has()
// intentionally accepts both ?diagnostics and ?diagnostics=<any value>.
const diagnosticsEnabled = new URLSearchParams(window.location.search).has("diagnostics");

const windows = new Map();
let windowSequence = 0;
let activeWindowId = null;
let layoutRoot = null;
let lastPointerPosition = null;
let layoutFrame = 0;

const OUTER_GAP = 10;
const TILE_GAP = 8;
const searchTemplate = () => getSearchEngine().template;
const defaultNewTabUrl = () => getSearchEngine().homepage;

function createElement(tag, className, text) {
	const element = document.createElement(tag);
	if (className) element.className = className;
	if (text !== undefined) element.textContent = text;
	return element;
}

function focusWindow(state) {
	if (!state || state.closing) return;
	activeWindowId = state.id;
	for (const item of windows.values()) {
		item.element.classList.toggle("browser-window--focused", item.id === state.id);
	}
}

function getActiveWindow() {
	return windows.get(activeWindowId)
		?? [...windows.values()].filter(item => !item.closing).at(-1)
		?? null;
}

function getActiveBrowserWindow() {
	const active = getActiveWindow();
	if (active?.tabs && !active.closing) return active;
	return [...windows.values()].reverse().find(item => !item.closing && item.tabs) ?? null;
}

function setStatus(state, message) {
	state.status.textContent = message ?? "";
	state.status.hidden = !message;
}

/* ========================================
   DWINDLE TILE TREE
======================================== */

function makeLeaf(state) {
	return { type: "leaf", state };
}

function replaceLeaf(node, target, replacement) {
	if (!node) return null;
	if (node === target) return replacement;
	if (node.type === "leaf") return node;

	return {
		...node,
		first: replaceLeaf(node.first, target, replacement),
		second: replaceLeaf(node.second, target, replacement),
	};
}

function findLeafEntry(node, state, depth = 0) {
	if (!node) return null;
	if (node.type === "leaf") {
		return node.state === state ? { leaf: node, depth } : null;
	}
	return findLeafEntry(node.first, state, depth + 1)
		?? findLeafEntry(node.second, state, depth + 1);
}

function windowAtPoint(point) {
	if (!point) return null;

	// Use window rectangles rather than elementFromPoint(): the pointer can
	// be over an iframe, whose inner document is not part of this DOM tree.
	for (const state of [...windows.values()].reverse()) {
		if (state.closing) continue;
		const rect = state.element.getBoundingClientRect();
		if (
			point.x >= rect.left && point.x <= rect.right &&
			point.y >= rect.top && point.y <= rect.bottom
		) return state;
	}
	return null;
}

function insertWindowIntoLayout(state, anchorState = getActiveWindow(), dropPoint = null) {
	const newLeaf = makeLeaf(state);

	if (!layoutRoot) {
		layoutRoot = newLeaf;
		renderLayout();
		return;
	}

	const anchorEntry = findLeafEntry(layoutRoot, anchorState)
		?? findLeafEntry(layoutRoot, getActiveWindow());
	if (!anchorEntry) {
		layoutRoot = {
			type: "split",
			direction: "horizontal",
			ratio: 0.5,
			first: layoutRoot,
			second: newLeaf,
		};
		renderLayout();
		return;
	}

	const anchorLeaf = anchorEntry.leaf;
	const anchor = anchorLeaf.state;

	// Dwindle / Fibonacci-spiral behavior:
	// depth 0 splits left/right, depth 1 splits top/bottom,
	// depth 2 splits left/right again, and so on. Each split is
	// exactly half of the selected tile, not half of the whole desktop.
	const direction = anchorEntry.depth % 2 === 0 ? "horizontal" : "vertical";
	const rect = anchor.element.getBoundingClientRect();
	let newFirst = false;

	// The pointer chooses which side of the selected tile receives the
	// new leaf. If there is no pointer over this tile, continue the spiral
	// by placing the new leaf on its right/bottom edge.
	if (dropPoint &&
		dropPoint.x >= rect.left && dropPoint.x <= rect.right &&
		dropPoint.y >= rect.top && dropPoint.y <= rect.bottom) {
		const position = direction === "horizontal"
			? (dropPoint.x - rect.left) / Math.max(1, rect.width)
			: (dropPoint.y - rect.top) / Math.max(1, rect.height);
		newFirst = position < 0.5;
	}

	const split = {
		type: "split",
		direction,
		ratio: 0.5,
		first: newFirst ? newLeaf : anchorLeaf,
		second: newFirst ? anchorLeaf : newLeaf,
	};

	layoutRoot = replaceLeaf(layoutRoot, anchorLeaf, split);
	renderLayout();
}

function removeWindowFromLayout(state) {
	function remove(node) {
		if (!node) return null;
		if (node.type === "leaf") return node.state === state ? null : node;

		const first = remove(node.first);
		const second = remove(node.second);
		if (!first) return second;
		if (!second) return first;
		return { ...node, first, second };
	}

	layoutRoot = remove(layoutRoot);
	renderLayout();
}

function layoutNode(node, x, y, width, height) {
	if (!node) return;

	if (node.type === "leaf") {
		const element = node.state.element;
		element.style.left = `${x}px`;
		element.style.top = `${y}px`;
		element.style.width = `${Math.max(0, width)}px`;
		element.style.height = `${Math.max(0, height)}px`;
		return;
	}

	const usableWidth = Math.max(0, width - TILE_GAP);
	const usableHeight = Math.max(0, height - TILE_GAP);

	if (node.direction === "horizontal") {
		const firstWidth = usableWidth * node.ratio;
		const secondWidth = usableWidth - firstWidth;
		layoutNode(node.first, x, y, firstWidth, height);
		layoutNode(node.second, x + firstWidth + TILE_GAP, y, secondWidth, height);
	} else {
		const firstHeight = usableHeight * node.ratio;
		const secondHeight = usableHeight - firstHeight;
		layoutNode(node.first, x, y, width, firstHeight);
		layoutNode(node.second, x, y + firstHeight + TILE_GAP, width, secondHeight);
	}
}

function renderLayout() {
	if (!layoutRoot || desktop.hidden) return;
	const width = desktop.clientWidth;
	const height = desktop.clientHeight;
	layoutNode(
		layoutRoot,
		OUTER_GAP,
		OUTER_GAP,
		Math.max(0, width - OUTER_GAP * 2),
		Math.max(0, height - OUTER_GAP * 2),
	);
}

function scheduleLayout() {
	if (layoutFrame) cancelAnimationFrame(layoutFrame);
	layoutFrame = requestAnimationFrame(() => {
		layoutFrame = 0;
		renderLayout();
	});
}

/* ========================================
   TABS
======================================== */

function renderTabs(state) {
	const nodes = state.tabs.tabs.map(tab => {
		const element = createElement(
			"div",
			tab.id === state.tabs.activeId ? "tab tab--active" : "tab",
		);
		element.dataset.tabId = tab.id;
		element.draggable = false;
		element.setAttribute("role", "tab");
		element.setAttribute("aria-selected", String(tab.id === state.tabs.activeId));
		element.tabIndex = 0;

		const favicon = tab.favicon ? createElement("img", "tab__favicon") : null;
		if (favicon) {
			favicon.src = tab.favicon;
			favicon.alt = "";
			favicon.setAttribute("aria-hidden", "true");
			favicon.addEventListener("error", () => {
					if (tab.favicon === favicon.src) {
						tab.favicon = null;
						state.tabs.emit();
					}
			});
		}
		const label = createElement("span", "tab__label", tab.title || tab.url || "new tab");
		label.title = tab.url || tab.title;

		const close = createElement("button", "tab__close", "×");
		close.type = "button";
		close.setAttribute("aria-label", `Close ${tab.title}`);
		close.title = "Close tab";
		close.addEventListener("click", event => {
			event.stopPropagation();
			state.tabs.close(tab.id);
		});

		if (favicon) element.append(favicon);
		element.append(label, close);
		element.addEventListener("click", event => {
			if (performance.now() < suppressTabClickUntil) {
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			focusWindow(state);
			state.tabs.select(tab.id);
		});
		element.addEventListener("keydown", event => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				focusWindow(state);
				state.tabs.select(tab.id);
			}
		});
		element.addEventListener("auxclick", event => {
			if (event.button === 1) {
				event.preventDefault();
				state.tabs.close(tab.id);
			}
		});
		element.addEventListener("pointerdown", event => beginTabPointerDrag(event, state, tab, element));
		return element;
	});

	// The + at the end of the tab strip creates a tab, not a window.
	const newTabButton = createElement("button", "window__new-tab", "+");
	newTabButton.type = "button";
	newTabButton.title = "New tab";
	newTabButton.setAttribute("aria-label", "New tab");
	newTabButton.addEventListener("click", event => {
		event.stopPropagation();
		openTab(state);
	});

	state.tabStrip.replaceChildren(...nodes, newTabButton);
}

function renderWindow(state) {
	if (!state || state.closing) return;

	renderTabs(state);
	const tab = state.tabs.active;

	if (document.activeElement !== state.address) {
		state.address.value = tab?.url ? formatForDisplay(tab.url) : "";
	}

	state.back.disabled = !tab?.canGoBack;
	state.forward.disabled = !tab?.canGoForward;
	state.reload.disabled = !tab?.session;

	if (tab?.loading) setStatus(state, "Loading");
	else if (state.status.textContent === "Loading") setStatus(state, "");

	state.windowLabel.textContent = tab?.title || "New window";
}

/* ========================================
   WINDOW CREATION
======================================== */

function createWindow({
	empty = false,
	anchorState = null,
	initialUrl = defaultNewTabUrl(),
	dropPoint = null,
	initialOpening = false,
	forkFrom = undefined,
} = {}) {
	const pointer = dropPoint ?? lastPointerPosition;
	const pointerWindow = windowAtPoint(pointer);
	const layoutAnchor = anchorState ?? pointerWindow ?? getActiveWindow();
	const layoutDropPoint = dropPoint ?? (pointerWindow === layoutAnchor ? pointer : null);
	const id = `window-${++windowSequence}`;
	const openingClass = initialOpening
		? "browser-window browser-window--initial-opening"
		: "browser-window browser-window--opening";
	const element = createElement("section", openingClass);
	element.dataset.windowId = id;
	element.setAttribute("aria-label", `Onix browser tile ${windowSequence}`);

	const titlebar = createElement("header", "window__titlebar");
	const identity = createElement("div", "window__identity");
	/*identity.append(
		createElement("span", "window__indicator"),
		createElement("span", "window__brand", "onix"),
		createElement("span", "window__separator", "—"),
	);*/
	const windowLabel = createElement("span", "window__label", "New window");
	identity.append(windowLabel);

	const actions = createElement("div", "window__actions");
	const diagnosticsButton = diagnosticsEnabled && getSettings().stealthMode
		? createElement("button", "window__stealth-diagnostics", "◈")
		: null;
	if (diagnosticsButton) {
		diagnosticsButton.type = "button";
		diagnosticsButton.title = "Run Stealth diagnostics";
		diagnosticsButton.setAttribute("aria-label", "Run Stealth diagnostics");
		diagnosticsButton.style.cssText = "width:30px;height:30px;display:grid;place-items:center;padding:0;border:0;border-radius:9px;background:rgba(255,255,255,.08);color:inherit;font:16px/1 system-ui,sans-serif;cursor:pointer;";
		actions.append(diagnosticsButton);
	}
	const closeButton = createElement("button", "window__close", "×");
	closeButton.type = "button";
	closeButton.title = "Close window";
	closeButton.setAttribute("aria-label", "Close window");
	actions.append(closeButton);
	titlebar.append(identity, actions);

	const tabStrip = createElement("div", "window__tabs");
	tabStrip.setAttribute("role", "tablist");

	const toolbar = createElement("div", "window__toolbar");
	const nav = createElement("div", "window__nav");
	const back = createElement("button", "", "‹");
	back.type = "button";
	back.title = "Back";
	back.setAttribute("aria-label", "Back");
	const forward = createElement("button", "", "›");
	forward.type = "button";
	forward.title = "Forward";
	forward.setAttribute("aria-label", "Forward");
	const reload = createElement("button", "window__reload", "↻");
	reload.type = "button";
	reload.title = "Reload";
	reload.setAttribute("aria-label", "Reload");
	nav.append(back, forward, reload);

	const form = createElement("form", "window__omnibox");
	form.setAttribute("role", "search");
	const address = createElement("input", "window__address");
	address.type = "text";
	address.name = "address";
	address.placeholder = "enter a url or search something...";
	address.autocomplete = "off";
	address.autocapitalize = "off";
	address.spellcheck = false;
	address.setAttribute("enterkeyhint", "go");
	address.setAttribute("aria-label", "Address");
	form.append(address);
	toolbar.append(nav, form);

	const status = createElement("p", "window__status");
	status.setAttribute("role", "status");
	status.hidden = true;

	const frames = createElement("main", "window__frames");
	frames.setAttribute("aria-label", "Web page");
	element.append(titlebar, tabStrip, toolbar, status, frames);

	const storageSourceWindow = layoutAnchor?.tabs ? layoutAnchor : getActiveBrowserWindow();
	const inheritedWindowId = forkFrom === undefined ? (storageSourceWindow?.id ?? null) : forkFrom;
	const tabs = new TabManager(frames, id, { forkFrom: inheritedWindowId });
	const state = {
		id,
		element,
		titlebar,
		windowLabel,
		tabStrip,
		toolbar,
		address,
		status,
		frames,
		tabs,
		back,
		forward,
		reload,
		closing: false,
	};

	windows.set(id, state);
	desktop.append(element);
	insertWindowIntoLayout(state, layoutAnchor, layoutDropPoint);
	focusWindow(state);

	tabs.onChange(() => {
		if (state.closing) return;
		if (!tabs.tabs.length) {
			closeWindow(state.id);
			return;
		}
		renderWindow(state);
	});

	closeButton.addEventListener("click", () => closeWindow(state.id));
	diagnosticsButton?.addEventListener("click", async event => {
		event.stopPropagation();
		focusWindow(state);
		try {
			// Load the diagnostic module only after an explicit URL opt-in and click.
			const { openStealthDiagnostics } = await import("./stealth-diagnostics.js");
			openStealthDiagnostics(state.tabs.active);
		} catch (error) {
			console.error("[Onix] Failed to load Stealth diagnostics:", error);
		}
	});
	back.addEventListener("click", () => {
		const url = tabs.active?.back();
		if (url) void navigate(state, url, { record: false });
	});
	forward.addEventListener("click", () => {
		const url = tabs.active?.forward();
		if (url) void navigate(state, url, { record: false });
	});
	reload.addEventListener("click", () => tabs.active?.reload());
	form.addEventListener("submit", event => {
		event.preventDefault();
		address.blur();
		void navigate(state, address.value);
	});
	address.addEventListener("focus", () => focusWindow(state));
	element.addEventListener("pointerdown", () => focusWindow(state));

	element.addEventListener("animationend", event => {
		if (event.target !== element) return;
		if (event.animationName === "window-spawn" || event.animationName === "reduce-window-spawn") {
			element.classList.remove("browser-window--opening");
		} else if (event.animationName === "window-spawn-initial" || event.animationName === "reduce-window-spawn-initial") {
			element.classList.remove("browser-window--initial-opening");
		}
	});

	if (!empty) tabs.open(initialUrl);
	renderWindow(state);
	return state;
}

function createSettingsWindow({ initialOpening = false } = {}) {
	const id = `window-${++windowSequence}`;
	const openingClass = initialOpening
		? "browser-window browser-window--initial-opening"
		: "browser-window browser-window--opening";
	const element = createElement("section", openingClass);
	element.dataset.windowId = id;
	element.setAttribute("aria-label", "Onix settings tile");

	const titlebar = createElement("header", "window__titlebar");
	const identity = createElement("div", "window__identity");
	const windowLabel = createElement("span", "window__label", "Settings");
	identity.append(windowLabel);

	const actions = createElement("div", "window__actions");
	const closeButton = createElement("button", "window__close", "×");
	closeButton.type = "button";
	closeButton.title = "Close settings";
	closeButton.setAttribute("aria-label", "Close settings");
	actions.append(closeButton);
	titlebar.append(identity, actions);

	const content = document.importNode($("#settings-template").content, true).firstElementChild;
	element.append(titlebar, content);
	const state = { id, element, titlebar, windowLabel, content, closing: false, kind: "settings" };

	windows.set(id, state);
	desktop.append(element);
	insertWindowIntoLayout(state);
	focusWindow(state);
	closeButton.addEventListener("click", () => closeWindow(state.id));
	element.addEventListener("pointerdown", () => focusWindow(state));
	element.addEventListener("animationend", event => {
		if (event.target !== element) return;
		if (event.animationName === "window-spawn" || event.animationName === "reduce-window-spawn") {
			element.classList.remove("browser-window--opening");
		} else if (event.animationName === "window-spawn-initial" || event.animationName === "reduce-window-spawn-initial") {
			element.classList.remove("browser-window--initial-opening");
		}
	});
	window.dispatchEvent(new CustomEvent("onix:settings-window", { detail: { root: content } }));
	return state;
}

function createPrivacyWindow({ initialOpening = false } = {}) {
	const id = `window-${++windowSequence}`;
	const openingClass = initialOpening
		? "browser-window browser-window--initial-opening"
		: "browser-window browser-window--opening";
	const element = createElement("section", openingClass);
	element.dataset.windowId = id;
	element.setAttribute("aria-label", "Onix privacy policy tile");

	const titlebar = createElement("header", "window__titlebar");
	const identity = createElement("div", "window__identity");
	const windowLabel = createElement("span", "window__label", "Privacy Policy");
	identity.append(windowLabel);

	const actions = createElement("div", "window__actions");
	const closeButton = createElement("button", "window__close", "×");
	closeButton.type = "button";
	closeButton.title = "Close privacy policy";
	closeButton.setAttribute("aria-label", "Close privacy policy");
	actions.append(closeButton);
	titlebar.append(identity, actions);

	const content = document.importNode($("#privacy-policy-template").content, true).firstElementChild;
	element.append(titlebar, content);
	const state = { id, element, titlebar, windowLabel, content, closing: false, kind: "privacy" };

	windows.set(id, state);
	desktop.append(element);
	insertWindowIntoLayout(state);
	focusWindow(state);
	closeButton.addEventListener("click", () => closeWindow(state.id));
	element.addEventListener("pointerdown", () => focusWindow(state));
	element.addEventListener("animationend", event => {
		if (event.target !== element) return;
		if (event.animationName === "window-spawn" || event.animationName === "reduce-window-spawn") {
			element.classList.remove("browser-window--opening");
		} else if (event.animationName === "window-spawn-initial" || event.animationName === "reduce-window-spawn-initial") {
			element.classList.remove("browser-window--initial-opening");
		}
	});
	return state;
}

function openTab(state) {
	if (!state || state.closing) return null;
	const tab = state.tabs.open(defaultNewTabUrl());
	state.address.value = "";
	focusWindow(state);
	state.address.focus();
	return tab;
}

async function navigate(state, input, options = {}) {
	if (!state || state.closing) return;

	const { url, kind } = resolveInput(input, searchTemplate());
	switch (kind) {
		case "empty":
			return;
		case "blocked":
			setStatus(state, "That address cannot be opened through the proxy.");
			return;
		case "external":
			location.assign(url);
			return;
		default: {
			setStatus(state, "");
			const tab = state.tabs.active ?? state.tabs.open();
			if (options.record === false) {
				tab.url = url;
				// Keep the frame glass-transparent while the destination loads.
				tab.element.classList.add("frame--empty");
				tab.element.removeAttribute("srcdoc");
				const session = await tab.ensureSession();
				if (state.closing || !state.tabs.tabs.includes(tab)) return;
				session.go(url);
				state.tabs.emit();
			} else {
				await tab.go(url);
			}
		}
	}
}

/* ========================================
   POINTER-BASED TAB DRAG AND DROP
======================================== */

let pendingTabDrag = null;
let draggedTab = null;
let dragGhost = null;
let suppressTabClickUntil = 0;
let dropWindow = null;
let dropTabStrip = null;

const TAB_DRAG_THRESHOLD = 6;

function beginTabPointerDrag(event, state, tab, element) {
	lastPointerPosition = { x: event.clientX, y: event.clientY };
	if (event.button !== 0 || state.closing) return;
	if (event.target.closest("button")) return;

	pendingTabDrag = {
		pointerId: event.pointerId,
		windowId: state.id,
		tabId: tab.id,
		state,
		tab,
		element,
		startX: event.clientX,
		startY: event.clientY,
		offsetX: event.clientX - element.getBoundingClientRect().left,
		offsetY: event.clientY - element.getBoundingClientRect().top,
	};
}

function startTabDrag(event) {
	if (!pendingTabDrag || draggedTab) return;
	const pending = pendingTabDrag;
	const dx = event.clientX - pending.startX;
	const dy = event.clientY - pending.startY;
	if (Math.hypot(dx, dy) < TAB_DRAG_THRESHOLD) return;
	if (pending.state.closing || !pending.state.tabs.tabs.includes(pending.tab)) {
		pendingTabDrag = null;
		return;
	}

	draggedTab = pending;
	pending.element.classList.add("tab--dragging");
	desktop.classList.add("desktop--dragging");

	dragGhost = createElement("div", "tab-drag-ghost", pending.tab.title || "New tab");
	dragGhost.setAttribute("aria-hidden", "true");
	document.body.append(dragGhost);
	updateTabDrag(event);
}

function updateTabDrag(event) {
	if (!draggedTab || !dragGhost) return;
	dragGhost.style.left = `${event.clientX - draggedTab.offsetX}px`;
	dragGhost.style.top = `${event.clientY - draggedTab.offsetY}px`;

	const hit = document.elementFromPoint(event.clientX, event.clientY);
	const windowElement = hit?.closest?.(".browser-window") ?? null;
	const candidate = windowElement
		? windows.get(windowElement.dataset.windowId) ?? null
		: null;
	const candidateStrip = hit?.closest?.(".window__tabs") ?? null;

	if (dropWindow && dropWindow !== candidate) {
		dropWindow.element.classList.remove("browser-window--drop-target");
	}
	if (dropTabStrip && dropTabStrip !== candidateStrip) {
		dropTabStrip.classList.remove("window__tabs--drop-target");
	}

	dropWindow = candidate && !candidate.closing ? candidate : null;
	dropTabStrip = dropWindow && candidateStrip && dropWindow.tabStrip.contains(candidateStrip)
		? candidateStrip
		: null;

	if (dropWindow && dropWindow.id !== draggedTab.windowId) {
		dropWindow.element.classList.add("browser-window--drop-target");
	}
	if (dropTabStrip) dropTabStrip.classList.add("window__tabs--drop-target");
}

function tabInsertionIndex(state, clientX) {
	const tabElements = [...state.tabStrip.querySelectorAll(".tab[data-tab-id]")];
	for (let index = 0; index < tabElements.length; index++) {
		const rect = tabElements[index].getBoundingClientRect();
		if (clientX < rect.left + rect.width / 2) return index;
	}
	return state.tabs.tabs.length;
}

function finishTabDrag(event) {
	if (!pendingTabDrag || event.pointerId !== pendingTabDrag.pointerId) return;

	if (!draggedTab) {
		pendingTabDrag = null;
		return;
	}

	event.preventDefault();
	suppressTabClickUntil = performance.now() + 350;

	const dragged = draggedTab;
	const source = windows.get(dragged.windowId);
	const hit = document.elementFromPoint(event.clientX, event.clientY);
	const targetWindowElement = hit?.closest?.(".browser-window") ?? null;
	const target = (targetWindowElement
		? windows.get(targetWindowElement.dataset.windowId) ?? null
		: null) ?? windowAtPoint({ x: event.clientX, y: event.clientY });
	const overTabStrip = hit?.closest?.(".window__tabs") ?? null;
	const overToolbar = hit?.closest?.(".window__toolbar") ?? null;
	const overDockArea = overTabStrip || overToolbar;

	if (source && !source.closing && source.tabs.tabs.some(tab => tab.id === dragged.tabId)) {
		if (target && !target.closing && target !== source && overDockArea && target.element.contains(overDockArea)) {
			// Dropping on another tile's tab strip or toolbar docks the tab there.
			const index = overTabStrip && target.tabStrip.contains(overTabStrip)
				? tabInsertionIndex(target, event.clientX)
				: target.tabs.tabs.length;
			source.tabs.transferTo(dragged.tabId, target.tabs, index);
			focusWindow(target);
		} else if (target === source && overTabStrip && source.tabStrip.contains(overTabStrip)) {
			// Dropping in the original tab strip reorders the tab.
			const fromIndex = source.tabs.tabs.findIndex(tab => tab.id === dragged.tabId);
			let toIndex = tabInsertionIndex(source, event.clientX);
			if (fromIndex >= 0) {
				if (fromIndex < toIndex) toIndex--;
				source.tabs.move(dragged.tabId, toIndex);
			}
		} else {
			// Anywhere outside the source tab strip detaches into a new tile.
			// If the pointer is over another tile's content/titlebar/toolbar,
			// split that tile; otherwise split the source tile.
			const anchor = target && !target.closing ? target : source;
			const detached = createWindow({
				empty: true,
				anchorState: anchor,
				dropPoint: { x: event.clientX, y: event.clientY },
				forkFrom: null,
			});
			void source.tabs.transferTo(dragged.tabId, detached.tabs, 0, { forkData: true });
			focusWindow(detached);
		}
	}

	clearTabDragState();
}

function clearTabDragState() {
	if (dropWindow) dropWindow.element.classList.remove("browser-window--drop-target");
	if (dropTabStrip) dropTabStrip.classList.remove("window__tabs--drop-target");
	dropWindow = null;
	dropTabStrip = null;

	if (draggedTab?.element) draggedTab.element.classList.remove("tab--dragging");
	dragGhost?.remove();
	dragGhost = null;
	draggedTab = null;	
	pendingTabDrag = null;
	desktop.classList.remove("desktop--dragging");
}

document.addEventListener("pointermove", event => {
	lastPointerPosition = { x: event.clientX, y: event.clientY };

	if (!pendingTabDrag || event.pointerId !== pendingTabDrag.pointerId) return;
	if (!draggedTab) startTabDrag(event);
	else updateTabDrag(event);
	if (draggedTab) event.preventDefault();
}, true);

document.addEventListener("pointerup", finishTabDrag, true);
document.addEventListener("pointercancel", event => {
	if (pendingTabDrag && event.pointerId === pendingTabDrag.pointerId) clearTabDragState();
}, true);

/* ========================================
   WINDOW LIFECYCLE
======================================== */

function closeWindow(id) {
	const state = windows.get(id);
	if (!state || state.closing) return;

	state.closing = true;
	state.element.classList.remove("browser-window--opening", "browser-window--initial-opening");
	state.element.classList.add("browser-window--closing");
	const returningHome = ![...windows.values()].some(item => item !== state && !item.closing);
	if (returningHome) window.dispatchEvent(new Event("onix:return-home"));

	// Remove the closing tile from the dwindle tree immediately. The
	// remaining windows begin expanding into its space while this window
	// is still visible and animating out above them.
	removeWindowFromLayout(state);

	if (activeWindowId === id) {
		activeWindowId = null;
		const next = [...windows.values()].find(item => item !== state && !item.closing)
			?? null;
		if (next) focusWindow(next);
	}

	let finished = false;
	const finish = () => {
		if (finished) return;
		finished = true;

		// Keep the iframe elements and their sessions alive throughout the
		// close animation; tear them down only after the window disappears.
		state.tabs?.destroy();
		state.element.remove();
		windows.delete(id);

		if (windows.size === 0) {
			layoutRoot = null;
			desktop.hidden = true;
			document.body.classList.remove("browser-mode");
		}
	};

	state.element.addEventListener("animationend", event => {
		if (event.target === state.element && event.animationName === "window-dismiss") finish();
	}, { once: true });
	setTimeout(finish, 300);
}

/* ========================================
   START PAGE -> FIRST WINDOW
======================================== */

window.addEventListener("onix:launch", event => {
	if (event.detail?.settings) {
		createSettingsWindow({ initialOpening: true });
		return;
	}
	if (event.detail?.privacy) {
		createPrivacyWindow({ initialOpening: true });
		return;
	}
	const state = createWindow({ empty: true, initialOpening: true });
	const input = event.detail?.input ?? "";
	state.tabs.open();
	if (input.trim()) void navigate(state, input);
	state.address.value = input;
});

/* ========================================
   KEYBOARD SHORTCUTS
======================================== */

window.addEventListener("keydown", event => {
	if (!(event.ctrlKey || event.metaKey)) return;
	const key = event.key.toLowerCase();
	const state = getActiveWindow();

	switch (key) {
		case "l":
			if (!state?.address) return;
			event.preventDefault();
			state.address.focus();
			state.address.select();
			break;
		case "t":
			if (!state?.tabs) return;
			event.preventDefault();
			openTab(state);
			break;
		case "n": {
			if (!state) return;
			event.preventDefault();
			const next = createWindow();
			next.address.focus();
			break;
		}
		case "w":
			event.preventDefault();
			if (event.shiftKey) {
				if (state) closeWindow(state.id);
			} else if (state?.tabs?.active) {
				state.tabs.close(state.tabs.active.id);
			} else if (state) {
				closeWindow(state.id);
			}
			break;
	}
});

window.addEventListener("resize", scheduleLayout);
window.addEventListener("blur", () => {
	if (pendingTabDrag) clearTabDragState();
});
