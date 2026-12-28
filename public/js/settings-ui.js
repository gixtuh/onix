import { DEFAULT_SETTINGS, SEARCH_ENGINES, getSettings, saveSettings, resetSettings } from "./settings.js";
import { engine } from "./engine.js";

const openButton = document.querySelector("#settings-open");
const wallpaper = document.querySelector("#desktop-wallpaper");
const themeStylesheet = document.querySelector("#theme-colors");
function applyReduceEffects(enabled) {
    document.documentElement.dataset.reduceEffects = String(enabled);
}

applyReduceEffects(getSettings().reduceEffects);
let themes = { Default: { path: "/themes/default/bg.jpg", scheme: "/themes/default/colors.css" } };
let themesReady = null;

async function loadThemes() {
    themesReady ??= (async () => {
        try {
            const response = await fetch("/themes/themes.json", { cache: "no-cache" });
            if (response.ok) {
                const loadedThemes = await response.json();
                if (loadedThemes && typeof loadedThemes === "object" && Object.keys(loadedThemes).length) {
                    themes = loadedThemes;
                }
            }
        } catch {
            // Keep the default theme if the theme list is unavailable.
        }
        if (!themes[DEFAULT_SETTINGS.theme]) {
            themes[DEFAULT_SETTINGS.theme] = { path: "/themes/default/bg.jpg", scheme: "/themes/default/colors.css" };
        }
    })();
    return themesReady;
}

function applyTheme(name) {
    const theme = themes[name] ?? themes[DEFAULT_SETTINGS.theme];
    if (!theme) return;
    themeStylesheet.href = theme.scheme;
    wallpaper.src = theme.path;
    document.documentElement.style.setProperty("--theme-wallpaper", `url("${theme.path}")`);
    document.documentElement.dataset.theme = name in themes ? name : DEFAULT_SETTINGS.theme;
}

function waitForWallpaperLoad(image) {
    return new Promise(resolve => {
        async function finish() {
            if (image.naturalWidth > 0 && image.decode) {
                try {
                    await image.decode();
                } catch {
                    // Keep startup moving if decoding is unavailable.
                }
            }
            resolve();
        }

        if (image.complete) {
            void finish();
            return;
        }
        image.addEventListener("load", finish, { once: true });
        image.addEventListener("error", resolve, { once: true });
    });
}

function populateOptions(select, options) {
    select.replaceChildren(...options.map(name => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        return option;
    }));
}

function normalizeWispAddress(value) {
    const trimmed = value.trim();
    if (!trimmed) return "";
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }
    if (parsed.protocol === "http:") parsed.protocol = "ws:";
    if (parsed.protocol === "https:") parsed.protocol = "wss:";
    if (!["ws:", "wss:"].includes(parsed.protocol) || !parsed.hostname) return null;
    return parsed.href;
}

async function initializeSettingsPanel(root) {
    await loadThemes();
    const $ = selector => root.querySelector(selector);
    const themeSelect = $("#setting-theme");
    const wispInput = $("#setting-wisp");
    const wispError = $("#setting-wisp-error");
    const saveWebsiteInfoInput = $("#setting-save-website-info");
    const stealthModeInput = $("#setting-stealth-mode");
    const reduceEffectsInput = $("#setting-reduce-effects");
    const searchEngineSelect = $("#setting-search-engine");

    populateOptions(themeSelect, Object.keys(themes));
    populateOptions(searchEngineSelect, Object.keys(SEARCH_ENGINES));
    const settings = getSettings();
    const themeName = Object.hasOwn(themes, settings.theme) ? settings.theme : DEFAULT_SETTINGS.theme;
    themeSelect.value = themeName;
    wispInput.value = settings.wispServer;
    saveWebsiteInfoInput.checked = settings.saveWebsiteInfo;
    stealthModeInput.checked = settings.stealthMode;
    reduceEffectsInput.checked = settings.reduceEffects;
    searchEngineSelect.value = settings.searchEngine;
    applyTheme(themeName);

    themeSelect.addEventListener("change", () => {
        const theme = Object.hasOwn(themes, themeSelect.value) ? themeSelect.value : DEFAULT_SETTINGS.theme;
        saveSettings({ theme });
        applyTheme(theme);
    });

    searchEngineSelect.addEventListener("change", () => {
        saveSettings({ searchEngine: searchEngineSelect.value });
    });

    wispInput.addEventListener("input", () => {
        wispError.hidden = true;
    });
    wispInput.addEventListener("change", () => {
        const normalized = normalizeWispAddress(wispInput.value);
        if (normalized === null) {
            wispError.hidden = false;
            return;
        }
        if (normalized === getSettings().wispServer) {
            wispInput.value = normalized;
            return;
        }
        wispInput.value = normalized;
        saveSettings({ wispServer: normalized });
        if (engine.isInitialized()) {
            window.setTimeout(() => location.reload(), 250);
        }
    });

    stealthModeInput.addEventListener("change", () => {
        saveSettings({ stealthMode: stealthModeInput.checked });
        window.setTimeout(() => location.reload(), 250);
    });

    reduceEffectsInput.addEventListener("change", () => {
        const enabled = reduceEffectsInput.checked;
        saveSettings({ reduceEffects: enabled });
        applyReduceEffects(enabled);
    });

    saveWebsiteInfoInput.addEventListener("change", async () => {
        const enabled = saveWebsiteInfoInput.checked;
        saveSettings({ saveWebsiteInfo: enabled });
        await engine.setWebsiteInfoSaving(enabled);
    });
    $("#download-source").addEventListener("click", () => {
        window.location.assign("https://github.com/gixtuh/onix");
    });


    $("#settings-reset").addEventListener("click", () => {
        resetSettings();
        location.reload();
    });
}

openButton.addEventListener("click", () => {
    window.dispatchEvent(new Event("onix:open-settings"));
});

window.addEventListener("onix:settings-window", event => {
    const root = event.detail?.root;
    if (root) void initializeSettingsPanel(root);
});

void loadThemes().then(async () => {
    applyTheme(getSettings().theme);
    await waitForWallpaperLoad(wallpaper);
    document.documentElement.dataset.themeReady = "true";
    document.documentElement.dispatchEvent(new Event("onix:theme-ready"));
});
