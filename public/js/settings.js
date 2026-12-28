export const SETTINGS_KEY = "onix:settings";

export const DEFAULT_SETTINGS = Object.freeze({
    theme: "Default",
    wispServer: "",
    stealthMode: false,
    saveWebsiteInfo: false,
    reduceEffects: false,
    searchEngine: "DuckDuckGo",
});

export const SEARCH_ENGINES = Object.freeze({
    DuckDuckGo: {
        template: "https://duckduckgo.com/?q=%s",
        homepage: "https://duckduckgo.com/",
    },
    Bing: {
        template: "https://www.bing.com/search?q=%s",
        homepage: "https://www.bing.com/",
    },
    Brave: {
        template: "https://search.brave.com/search?q=%s",
        homepage: "https://search.brave.com/",
    },
    Ecosia: {
        template: "https://www.ecosia.org/search?q=%s",
        homepage: "https://www.ecosia.org/",
    },
});

export function getSettings() {
    try {
        const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        return {
            ...DEFAULT_SETTINGS,
            ...stored,
            theme: typeof stored.theme === "string" ? stored.theme : DEFAULT_SETTINGS.theme,
            wispServer: typeof stored.wispServer === "string" ? stored.wispServer : DEFAULT_SETTINGS.wispServer,
            stealthMode: stored.stealthMode === true,
            saveWebsiteInfo: stored.saveWebsiteInfo === true,
            reduceEffects: stored.reduceEffects === true,
            searchEngine: Object.hasOwn(SEARCH_ENGINES, stored.searchEngine)
                ? stored.searchEngine
                : DEFAULT_SETTINGS.searchEngine,
        };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

export function saveSettings(changes) {
    const next = { ...getSettings(), ...changes };
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
        // The current page can still use the preference if storage is unavailable.
    }
    return next;
}

export function resetSettings() {
    const next = { ...DEFAULT_SETTINGS };
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
        // The page will still refresh to the defaults if storage is unavailable.
    }
    return next;
}

export function getSearchEngine(name = getSettings().searchEngine) {
    return SEARCH_ENGINES[name] ?? SEARCH_ENGINES[DEFAULT_SETTINGS.searchEngine];
}
