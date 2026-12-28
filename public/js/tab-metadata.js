
const readRel = link =>
	String(link?.rel ?? link?.getAttribute?.("rel") ?? "");

export function getDocumentTitle(document, fallbackTitle) {
	try {
		const title = String(document?.title ?? "").trim();
		return title || fallbackTitle;
	} catch {
		return fallbackTitle;
	}
}

export function getDocumentFavicons(document, pageUrl) {
	const candidates = [];

	try {
		const links = [...(document?.querySelectorAll?.("link") ?? [])];

		for (let index = links.length - 1; index >= 0; index--) {
			const link = links[index];

			const isIcon = readRel(link)
				.split(/\s+/)
				.some(token => token.toLowerCase() === "icon");

			if (!isIcon) continue;

			const rawHref = link?.href || link?.getAttribute?.("href");
			if (!rawHref) continue;

			try {
				const url = new URL(
					rawHref,
					link?.baseURI || document?.baseURI || pageUrl,
				).href;

				if (!candidates.includes(url)) {
					candidates.push(url);
				}
			} catch {}
		}
	} catch {}

	// Conventional favicon location used by websites without an explicit
	// <link rel="icon"> declaration.
	try {
		const fallback = new URL("/favicon.ico", pageUrl).href;

		if (!candidates.includes(fallback)) {
			candidates.push(fallback);
		}
	} catch {}

	return candidates;
}

export function getDocumentFavicon(document, pageUrl) {
	return getDocumentFavicons(document, pageUrl)[0] ?? null;
}

const metadataFor = (document, pageUrl) => {
	const faviconCandidates = getDocumentFavicons(document, pageUrl);

	return {
		title: getDocumentTitle(document, pageUrl),
		favicon: faviconCandidates[0] ?? null,
		faviconCandidates,
	};
};

export function observeDocumentMetadata(document, pageUrl, onChange) {
	if (!document) return () => {};

	const MutationObserver =
		document.defaultView?.MutationObserver ??
		globalThis.MutationObserver;

	let previous = metadataFor(document, pageUrl);

	onChange(previous);

	if (typeof MutationObserver !== "function") return () => {};

	const observer = new MutationObserver(() => {
		const next = metadataFor(document, pageUrl);

		const sameFavicons =
			next.faviconCandidates.length === previous.faviconCandidates.length &&
			next.faviconCandidates.every(
				(favicon, index) =>
					favicon === previous.faviconCandidates[index],
			);

		if (next.title === previous.title && sameFavicons) return;

		previous = next;
		onChange(next);
	});

	observer.observe(document.documentElement ?? document, {
		subtree: true,
		childList: true,
		characterData: true,
		attributes: true,
		attributeFilter: ["rel", "href"],
	});

	return () => observer.disconnect();
}
