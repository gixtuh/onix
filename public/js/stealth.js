// ./public/js/stealth.js

const BROWSERS = ["chrome", "firefox", "safari", "edge"];
const OPERATING_SYSTEMS = ["windows", "gnu-linux", "mac-os"];
const BROWSER_VERSIONS = {
    chrome: { major: 159, full: "159.0.8154.112" },
    edge: { major: 159, full: "159.0.4402.70" },
    firefox: { major: 162, full: "162.0.1" },
    safari: { major: 27, full: "27.3" },
};
const WEBGL_RENDERERS_BY_OS = {
    windows: [
        "ANGLE (Google, Vulkan 1.3.0)",
        "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Direct3D11 vs_5_0 ps_5_0, D3D11)",
        "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
        "ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)"
    ],
    "gnu-linux": [
        "ANGLE (Google, Vulkan 1.3.0)",
        "Mesa Intel(R) UHD Graphics 630 (CML GT2)",
        "Mesa AMD Radeon RX 580 Series (POLARIS10)",
        "NVIDIA GeForce GTX 1660/PCIe/SSE2"
    ],
    "mac-os": [
        "ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)",
        "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)",
        "Apple M3",
        "Apple M4"
    ]
};
const LOCALES = [
    { language: "en-US", languages: ["en-US", "en"], acceptLanguage: "en-US,en;q=0.9" },
    { language: "en-GB", languages: ["en-GB", "en"], acceptLanguage: "en-GB,en;q=0.9" },
    { language: "en-CA", languages: ["en-CA", "en"], acceptLanguage: "en-CA,en;q=0.9" },
    { language: "en-AU", languages: ["en-AU", "en"], acceptLanguage: "en-AU,en;q=0.9" }
];
const SCREEN_PROFILES = [
    { width: 1366, height: 768, availWidth: 1366, availHeight: 728, colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1 },
    { width: 1536, height: 864, availWidth: 1536, availHeight: 824, colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1 },
    { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1 },
    { width: 2560, height: 1440, availWidth: 2560, availHeight: 1400, colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1.25 }
];
const TIME_ZONES = ["America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "Europe/London"];
const randomChoice = values => values[Math.floor(Math.random() * values.length)];
let blockedDomains = new Set();
let blockedPatterns = [];
let allowedDomains = new Set();
let allowedPatterns = [];
const installedStealthDocuments = new WeakMap();
const randomUint32 = () => {
    const value = new Uint32Array(1);
    try { crypto.getRandomValues(value); }
    catch { value[0] = Math.floor(Math.random() * 0xffffffff); }
    return value[0] || 0x51a7e;
};

const buildUserAgent = (browser, os, version) => {
    const major = String(version.major);
    switch (browser) {
        case "firefox": {
            const rv = version.full;
            if (os === "windows") {
                return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
            }
            if (os === "mac-os") {
                return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
            }
            return `Mozilla/5.0 (X11; Linux x86_64; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
        }
        case "safari":
            // Safari is only selected with macOS; there is no current Windows or
            // GNU/Linux desktop Safari release to represent coherently.
            return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version.full} Safari/605.1.15`;
        case "edge":
        case "chrome": {
            let platformToken;
            if (os === "windows") platformToken = "Windows NT 10.0; Win64; x64";
            else if (os === "mac-os") platformToken = "Macintosh; Intel Mac OS X 10_15_7";
            else platformToken = "X11; Linux x86_64";
            const suffix = browser === "edge" ? ` Edg/${major}.0.0.0` : "";
            return `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36${suffix}`;
        }
        default:
            throw new TypeError(`Unsupported stealth browser: ${browser}`);
    }
};

export function createStealthProfile(versionOverride = null, options = {}) {
    // Preserve the old createStealthProfile(version) call shape while also
    // allowing deterministic profiles with createStealthProfile({ browser, os }).
    if (versionOverride && typeof versionOverride === "object") {
        options = versionOverride;
        versionOverride = null;
    }
    options = options && typeof options === "object" ? options : {};
    const requestedBrowser = String(options.browser ?? "").toLowerCase();
    const legacyVersionCall = versionOverride !== null && versionOverride !== undefined
        && Number.isFinite(Number(versionOverride)) && Number(versionOverride) > 0;
    if (requestedBrowser && !BROWSERS.includes(requestedBrowser)) {
        throw new RangeError(`Unsupported stealth browser: ${requestedBrowser}`);
    }
    const browser = requestedBrowser || (legacyVersionCall ? "chrome" : randomChoice(BROWSERS));
    // Safari desktop is macOS-only. The other three browser families can be
    // represented on all three requested desktop operating systems.
    const supportedOS = browser === "safari" ? ["mac-os"] : OPERATING_SYSTEMS;
    const requestedOS = String(options.os ?? "").toLowerCase();
    if (requestedOS && !supportedOS.includes(requestedOS)) {
        throw new RangeError(`${browser} is not a supported desktop browser on ${requestedOS}`);
    }
    const os = requestedOS || randomChoice(supportedOS);
    const versionInfo = { ...BROWSER_VERSIONS[browser] };
    if (Number.isFinite(Number(versionOverride)) && Number(versionOverride) > 0) {
        versionInfo.major = Math.floor(Number(versionOverride));
        if (browser === "firefox") versionInfo.full = `${versionInfo.major}.0`;
        else if (browser === "safari") versionInfo.full = `${versionInfo.major}.0`;
        else versionInfo.full = `${versionInfo.major}.0.0.0`;
    }

    const platformByOS = {
        windows: { navigatorPlatform: "Win32", uaPlatform: "Windows", uaPlatformVersion: "15.0.0" },
        "gnu-linux": { navigatorPlatform: "Linux x86_64", uaPlatform: "Linux", uaPlatformVersion: "6.8.0" },
        "mac-os": { navigatorPlatform: "MacIntel", uaPlatform: "macOS", uaPlatformVersion: "27.2.0" },
    }[os];
    const isChromium = browser === "chrome" || browser === "edge";
    const vendor = browser === "safari" ? "Apple Computer, Inc." : browser === "firefox" ? "" : "Google Inc.";
    const major = String(versionInfo.major);
    const brands = browser === "edge"
        ? [
            { brand: "Microsoft Edge", version: major },
            { brand: "Chromium", version: major },
            { brand: "Not_A Brand", version: "24" },
        ]
        : browser === "chrome"
            ? [
                { brand: "Google Chrome", version: major },
                { brand: "Chromium", version: major },
                { brand: "Not_A Brand", version: "24" },
            ]
            : null;
    const fullVersionList = isChromium
        ? brands.map(item => ({
            brand: item.brand,
            version: item.brand === "Not_A Brand"
                ? "24.0.0.0"
                : item.brand === "Microsoft Edge"
                    ? versionInfo.full
                    : BROWSER_VERSIONS.chrome.full,
        }))
        : null;

    const locale = randomChoice(LOCALES);
    const screen = randomChoice(SCREEN_PROFILES);
    const hardwareConcurrency = randomChoice([4, 8, 12, 16]);
    const deviceMemory = randomChoice([4, 8, 16]);
    const maxTextureSize = randomChoice([8192, 16384]);
    const jsHeapSizeLimit = randomChoice([2147483648, 4294705152]);
    const storageQuota = randomChoice([2147483648, 4294967296, 8589934592]);
    return {
        browser,
        os,
        version: versionInfo.major,
        fullVersion: versionInfo.full,
        userAgent: buildUserAgent(browser, os, versionInfo),
        platform: platformByOS.navigatorPlatform,
        vendor,
        uaPlatform: platformByOS.uaPlatform,
        uaPlatformVersion: platformByOS.uaPlatformVersion,
        uaArchitecture: "x86",
        uaBitness: "64",
        uaBrands: brands,
        uaFullVersionList: fullVersionList,
        seed: randomUint32(),
        hardwareConcurrency,
        deviceMemory,
        renderer: randomChoice(WEBGL_RENDERERS_BY_OS[os]),
        webglVendor: browser === "safari" && os === "mac-os" ? "Apple Inc." : "Google Inc. (Google)",
        webgl: {
            maxTextureSize,
            maxRenderbufferSize: maxTextureSize,
            maxCubeMapTextureSize: maxTextureSize,
            maxCombinedTextureUnits: 32,
            maxTextureUnits: 16,
            maxVertexTextureUnits: 16,
            maxVertexAttribs: 16,
            maxVaryingVectors: 30,
            maxVertexUniformVectors: 1024,
            maxFragmentUniformVectors: 1024,
            maxSamples: 4
        },
        screen,
        timeZone: randomChoice(TIME_ZONES),
        connection: Object.freeze({
            effectiveType: randomChoice(["4g", "3g"]),
            downlink: randomChoice([1.5, 5, 10]),
            rtt: randomChoice([50, 100, 200]),
            saveData: false
        }),
        memory: Object.freeze({
            jsHeapSizeLimit,
            totalJSHeapSize: 50331648 + Math.floor(Math.random() * 16777216),
            usedJSHeapSize: 16777216 + Math.floor(Math.random() * 8388608)
        }),
        storageQuota,
        language: locale.language,
        languages: locale.languages,
        acceptLanguage: locale.acceptLanguage
    };
}
function compileRule(line) {
    let rule = line.trim();
    if (!rule || rule.startsWith("!") || rule.startsWith("[") || rule.startsWith("##") || rule.startsWith("#@#") || rule.startsWith("#?#")) return null;
    const allow = rule.startsWith("@@");
    if (allow) rule = rule.slice(2);
    // ABP options constrain a rule by request type, initiator domain, and other
    // context. Until those conditions are evaluated, ignoring the rule is safer
    // than broadening it to every request (which can break CSS and images).
    if (rule.includes("$")) return null;
    if (!rule) return null;
    const anchoredDomain = rule.match(/^\|\|([^/*^|]+)\^?$/);
    if (anchoredDomain) return { allow, domain: anchoredDomain[1].toLowerCase() };
    let source = "";
    if (rule.startsWith("||")) {
        source = "^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/]+\\.)?";
        rule = rule.slice(2);
    }
    for (let i = 0; i < rule.length; i++) {
        const char = rule[i];
        if (char === "*") source += ".*";
        else if (char === "^") source += "(?:[^a-zA-Z0-9_.%-]|$)";
        else if (char === "|") source += i === 0 ? "^" : i === rule.length - 1 ? "$" : "\\|";
        else source += char.replace(/[.+?${}()|[\]\\]/g, "\\$&");
    }
    try { return { allow, pattern: new RegExp(source, "i") }; } catch { return null; }
}
export function loadRules(text) {
    blockedDomains = new Set(); blockedPatterns = [];
    allowedDomains = new Set(); allowedPatterns = [];
    for (const line of text.split(/\r?\n/)) {
        const rule = compileRule(line);
        if (!rule) continue;
        const domains = rule.allow ? allowedDomains : blockedDomains;
        const patterns = rule.allow ? allowedPatterns : blockedPatterns;
        if (rule.domain) domains.add(rule.domain);
        else if (rule.pattern) patterns.push(rule.pattern);
    }
}
export async function loadEasyList() {
    const response = await fetch("/api/easylist.txt", { cache: "no-store" });
    if (!response.ok) throw new Error("EasyList could not be loaded");
    loadRules(await response.text());
}
export function isEasyListBlocked(value) {
    let url;
    try { url = new URL(value, location.href); } catch { return false; }
    const text = url.href.toLowerCase();
    const host = url.hostname.toLowerCase();
    const matchesDomain = set => {
        for (let candidate = host; candidate; candidate = candidate.includes(".") ? candidate.slice(candidate.indexOf(".") + 1) : "") {
            if (set.has(candidate)) return true;
            if (!candidate.includes(".")) break;
        }
        return false;
    };
    if (matchesDomain(allowedDomains) || allowedPatterns.some(pattern => pattern.test(text))) return false;
    return matchesDomain(blockedDomains) || blockedPatterns.some(pattern => pattern.test(text));
}

// Disable the native WebRTC peer-connection entry points in a Window realm.
// The parent Onix realm is locked before any proxied tab is created, and the
// same operation is repeated by the document-start bootstrap in each page realm.
export function disableWebRTC(windowObject = globalThis) {
    if (!windowObject) return false;
    const targets = [];
    try { if (windowObject.Window?.prototype) targets.push(windowObject.Window.prototype); } catch {}
    try {
        const prototype = Object.getPrototypeOf(windowObject);
        if (prototype && !targets.includes(prototype)) targets.push(prototype);
    } catch {}
    if (!targets.includes(windowObject)) targets.push(windowObject);

    let blocked = true;
    for (const target of targets) {
        for (const key of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) {
            try {
                const own = Object.getOwnPropertyDescriptor(target, key);
                if (own && own.configurable === false) {
                    if (target[key] !== undefined) blocked = false;
                    continue;
                }
                Object.defineProperty(target, key, {
                    configurable: false,
                    enumerable: false,
                    writable: false,
                    value: undefined,
                });
            } catch {
                try { target[key] = undefined; } catch {}
            }
            try { if (target[key] !== undefined) blocked = false; }
            catch { blocked = false; }
        }
    }
    try {
        const key = windowObject.Symbol.for("onix.webrtc.block.status.v1");
        Object.defineProperty(windowObject, key, { configurable: true, value: blocked });
    } catch {}
    return blocked;
}

// Patch a script-disabled same-origin iframe by operating on its Document
// directly from the parent realm. This mirrors the browser-extension technique
// needed for BrowserLeaks: discover the child's own constructors through
// doc.createElement(), then patch those exact prototypes before returning the
// Document to page code.
export function installSandboxCanvasDocument(documentObject, profile) {
    try {
        if (!documentObject || typeof documentObject.createElement !== "function") return false;
        const marker = Symbol.for("onix.sandbox-canvas-document.v1");
        const existing = documentObject[marker];
        if (existing?.document === documentObject) return existing.complete === true;

        const canvasProbe = documentObject.createElement("canvas");
        const contextProbe = canvasProbe?.getContext?.("2d", { willReadFrequently: true });
        if (!canvasProbe || !contextProbe) {
            Object.defineProperty(documentObject, marker, {
                configurable: true,
                value: Object.freeze({ document: documentObject, complete: false, reason: "2D canvas unavailable" }),
            });
            return false;
        }

        const canvasPrototype = canvasProbe.constructor?.prototype;
        const contextPrototype = contextProbe.constructor?.prototype ?? Object.getPrototypeOf(contextProbe);
        const nativeGetImageData = contextPrototype?.getImageData;
        const nativePutImageData = contextPrototype?.putImageData;
        const nativeDrawImage = contextPrototype?.drawImage;
        const nativeToDataURL = canvasPrototype?.toDataURL;
        const nativeToBlob = canvasPrototype?.toBlob;
        if (!canvasPrototype || !contextPrototype || !nativeGetImageData || !nativePutImageData
            || !nativeDrawImage || !nativeToDataURL) {
            Object.defineProperty(documentObject, marker, {
                configurable: true,
                value: Object.freeze({ document: documentObject, complete: false, reason: "Required native canvas methods unavailable" }),
            });
            return false;
        }

        const seed = Number(profile?.seed) >>> 0 || 1;
        const pixelNoiseHash = (x, y) => {
            let value = seed ^ Math.imul((x | 0) + 1, 0x9e3779b1) ^ Math.imul((y | 0) + 1, 0x85ebca6b);
            value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
            value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
            return (value ^ (value >>> 16)) >>> 0;
        };
        const perturb = (data, width, height, originX = 0, originY = 0) => {
            if (!data || data.BYTES_PER_ELEMENT !== 1) return data;
            const columns = Math.max(0, Math.floor(Number(width) || 0));
            const rows = Math.max(0, Math.floor(Number(height) || 0));
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < columns; x++) {
                    const offset = (y * columns + x) * 4;
                    if (offset + 3 >= data.length || data[offset + 3] === 0) continue;
                    const noise = pixelNoiseHash(originX + x, originY + y);
                    if ((noise & 15) !== 0) continue;
                    const channel = (noise >>> 6) % 3;
                    const delta = (noise & 0x200) ? 1 : -1;
                    data[offset + channel] = Math.max(0, Math.min(255, data[offset + channel] + delta));
                }
            }
            return data;
        };
        const makeNoisyExportCanvas = source => {
            if (!source?.width || !source?.height) return null;
            const copy = documentObject.createElement("canvas");
            copy.width = source.width;
            copy.height = source.height;
            const context = copy.getContext("2d", { willReadFrequently: true });
            if (!context) return null;
            Reflect.apply(nativeDrawImage, context, [source, 0, 0]);
            const image = Reflect.apply(nativeGetImageData, context, [0, 0, source.width, source.height]);
            perturb(image.data, image.width, image.height);
            Reflect.apply(nativePutImageData, context, [image, 0, 0]);
            return copy;
        };
        const proxyMethod = (original, handler) => new Proxy(original, {
            apply(target, thisArg, args) { return handler(target, thisArg, args); },
        });

        const wrappedGetImageData = proxyMethod(nativeGetImageData, (target, thisArg, args) => {
            const image = Reflect.apply(target, thisArg, args);
            const sx = Number(args[0]) || 0;
            const sy = Number(args[1]) || 0;
            const sw = Number(args[2]) || 0;
            const sh = Number(args[3]) || 0;
            perturb(image.data, image.width, image.height, sx + (sw < 0 ? sw : 0), sy + (sh < 0 ? sh : 0));
            return image;
        });
        contextPrototype.getImageData = wrappedGetImageData;

        const wrappedToDataURL = proxyMethod(nativeToDataURL, (target, thisArg, args) => {
            try {
                const copy = makeNoisyExportCanvas(thisArg);
                if (copy) return Reflect.apply(target, copy, args);
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
        canvasPrototype.toDataURL = wrappedToDataURL;

        let toBlobPatched = false;
        if (typeof nativeToBlob === "function") {
            const wrappedToBlob = proxyMethod(nativeToBlob, (target, thisArg, args) => {
                try {
                    const copy = makeNoisyExportCanvas(thisArg);
                    if (copy) return Reflect.apply(target, copy, args);
                } catch {}
                return Reflect.apply(target, thisArg, args);
            });
            canvasPrototype.toBlob = wrappedToBlob;
            toBlobPatched = canvasPrototype.toBlob === wrappedToBlob;
        }

        const complete = contextPrototype.getImageData === wrappedGetImageData
            && canvasPrototype.toDataURL === wrappedToDataURL
            && (typeof nativeToBlob !== "function" || toBlobPatched);
        Object.defineProperty(documentObject, marker, {
            configurable: true,
            value: Object.freeze({
                document: documentObject,
                complete,
                installedAt: documentObject.defaultView?.performance?.now?.() ?? Date.now(),
                readyState: documentObject.readyState ?? "unknown",
                features: Object.freeze({
                    contextConstructor: true,
                    getImageData: contextPrototype.getImageData === wrappedGetImageData,
                    toDataURL: canvasPrototype.toDataURL === wrappedToDataURL,
                    toBlob: typeof nativeToBlob !== "function" || toBlobPatched,
                }),
            }),
        });
        return complete;
    } catch (error) {
        try {
            const marker = Symbol.for("onix.sandbox-canvas-document.v1");
            Object.defineProperty(documentObject, marker, {
                configurable: true,
                value: Object.freeze({ document: documentObject, complete: false, reason: error?.message ?? String(error) }),
            });
        } catch {}
        return false;
    }
}

export function getSandboxCanvasInstallStatus(documentObject) {
    try {
        const status = documentObject?.[Symbol.for("onix.sandbox-canvas-document.v1")];
        return status?.document === documentObject ? status : null;
    } catch {
        return null;
    }
}

// Restrict script-driven font probing to generic CSS families and declared
// web fonts. Local system fonts are not exposed as individual candidates.
// Keep this helper self-contained because it is serialized into each proxied
// document's parser-blocking bootstrap URL.
// Restrict script-driven font probing to generic CSS families and declared
// web fonts. Local system font names collapse to the same generic fallback.
// Keep this helper self-contained because it is serialized into each document
// and worker bootstrap by the engine.
export function installFontFingerprintProtection(windowObject = globalThis, profile = null, proxyMethod = null) {
    const w = windowObject || globalThis;
    if (!w) return false;
    let doc = null;
    try { doc = w.document ?? null; } catch {}

    const marker = w.Symbol?.for?.("onix.font-fingerprint-protection.v1");
    if (marker) {
        try {
            const existing = w[marker];
            if (existing?.document === doc && existing.attempted === true) return existing.complete === true;
        } catch {}
    }

    const state = { document: doc, attempted: true, complete: false, features: {} };
    if (marker) {
        try { Object.defineProperty(w, marker, { configurable: true, value: state }); }
        catch { try { w[marker] = state; } catch {} }
    }

    const makeProxy = typeof proxyMethod === "function"
        ? proxyMethod
        : (original, handler) => new Proxy(original, {
            apply(target, thisArg, args) { return handler(target, thisArg, args); },
        });
    const genericFamilies = new Set([
        "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui",
        "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math",
        "emoji", "fangsong",
    ]);
    const cleanFamilyName = value => String(value ?? "").trim()
        .replace(/^("|')(.*)\1$/, "$2").trim().toLowerCase();
    const splitCssList = value => {
        const result = [];
        let current = "";
        let quote = "";
        let depth = 0;
        let escaped = false;
        for (const character of String(value ?? "")) {
            if (escaped) {
                current += character;
                escaped = false;
                continue;
            }
            if (character === "\\") {
                current += character;
                escaped = true;
                continue;
            }
            if (quote) {
                current += character;
                if (character === quote) quote = "";
                continue;
            }
            if (character === '"' || character === "'") {
                quote = character;
                current += character;
            } else if (character === "(") {
                depth++;
                current += character;
            } else if (character === ")") {
                depth = Math.max(0, depth - 1);
                current += character;
            } else if (character === "," && depth === 0) {
                if (current.trim()) result.push(current.trim());
                current = "";
            } else {
                current += character;
            }
        }
        if (current.trim()) result.push(current.trim());
        return result;
    };

    const fontSet = (() => {
        try { return doc?.fonts ?? w.fonts ?? null; } catch { return null; }
    })();
    const stripLocalSources = value => splitCssList(value)
        .filter(source => !/^\s*local\s*\(/i.test(source))
        .join(", ").trim();
    const dynamicWebFamilies = new Set();
    let declaredFontsCache = null;
    const invalidateDeclaredFonts = () => { declaredFontsCache = null; };
    const declaredWebFamilies = () => {
        if (declaredFontsCache) return declaredFontsCache;
        const result = new Set(dynamicWebFamilies);
        const visitRules = rules => {
            try {
                for (const rule of rules ?? []) {
                    try {
                        if (rule.type === (w.CSSRule?.FONT_FACE_RULE ?? 5)) {
                            const family = cleanFamilyName(rule.style?.fontFamily);
                            const safeSource = stripLocalSources(rule.style?.src ?? "");
                            // Only preserve faces backed by a page-supplied URL.
                            // local() sources are removed and cannot whitelist a
                            // host-installed family by merely declaring its name.
                            if (family && /\burl\s*\(/i.test(safeSource)) result.add(family);
                        }
                        if (rule.cssRules) visitRules(rule.cssRules);
                        if (rule.styleSheet?.cssRules) visitRules(rule.styleSheet.cssRules);
                    } catch {}
                }
            } catch {}
        };
        if (doc) {
            try { for (const sheet of doc.styleSheets ?? []) visitRules(sheet.cssRules); } catch {}
            try { for (const sheet of doc.adoptedStyleSheets ?? []) visitRules(sheet.cssRules); } catch {}
        }
        declaredFontsCache = result;
        return result;
    };
    const normalizeFamilies = value => {
        const source = String(value ?? "").trim();
        if (/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(source)) return source;
        const declared = declaredWebFamilies();
        const result = [];
        for (const family of splitCssList(value)) {
            const name = cleanFamilyName(family);
            if (!name) continue;
            // These are CSS generic families, not a list of installed OS fonts.
            // Names not declared by a page's own @font-face rules are normalized.
            const normalized = genericFamilies.has(name) || declared.has(name) ? family : "sans-serif";
            if (!result.some(item => cleanFamilyName(item) === cleanFamilyName(normalized))) result.push(normalized);
        }
        return result.length ? result.join(", ") : "sans-serif";
    };
    const normalizeFontShorthand = value => {
        const source = String(value ?? "").trim();
        if (!source) return value;
        if (/^(?:caption|icon|menu|message-box|small-caption|status-bar)$/i.test(source)) {
            return "normal 16px sans-serif";
        }
        if (/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(source)) return source;
        const match = source.match(/(^|\s)((?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|(?:\d*\.\d+|\d+)(?:px|pt|pc|in|cm|mm|em|rem|ex|ch|vw|vh|vmin|vmax|%)))(?:\s*\/\s*([^\s]+))?\s+(.+)$/i);
        if (!match) return source;
        const prefix = source.slice(0, match.index) + match[1] + match[2]
            + (match[3] ? `/${match[3]}` : "");
        return `${prefix} ${normalizeFamilies(match[4])}`;
    };
    const isFontFaceRule = declaration => {
        try { return declaration?.parentRule?.type === (w.CSSRule?.FONT_FACE_RULE ?? 5); }
        catch { return false; }
    };
    const rewriteDeclaration = (declaration, property, value) => {
        const key = String(property ?? "").toLowerCase();
        if (key === "src") return stripLocalSources(value);
        if (isFontFaceRule(declaration)) return value;
        if (key === "font-family") return normalizeFamilies(value);
        if (key === "font") return normalizeFontShorthand(value);
        return value;
    };
    const sanitizeStyleText = (value, preserveFamily = false) => {
        let css = String(value ?? "");
        if (!preserveFamily) {
            css = css.replace(/(^|[;{])\s*font-family\s*:\s*([^;}]*)/gi, (_whole, prefix, family) =>
                `${prefix}font-family: ${normalizeFamilies(family)}`);
            css = css.replace(/(^|[;{])\s*font\s*:\s*([^;}]*)/gi, (_whole, prefix, font) =>
                `${prefix}font: ${normalizeFontShorthand(font)}`);
        }
        css = css.replace(/(^|[;{])\s*src\s*:\s*([^;}]*)/gi, (_whole, prefix, source) =>
            `${prefix}src: ${stripLocalSources(source)}`);
        return css;
    };
    const sanitizeStylesheetText = value => {
        let css = String(value ?? "");
        const fontFaceBlocks = [];
        css = css.replace(/@font-face\s*\{[^{}]*\}/gi, block => {
            const token = `__ONIX_FONT_FACE_${fontFaceBlocks.length}__`;
            fontFaceBlocks.push(sanitizeStyleText(block, true));
            return token;
        });
        css = sanitizeStyleText(css, false);
        return css.replace(/__ONIX_FONT_FACE_(\d+)__/g, (_whole, index) => fontFaceBlocks[Number(index)] ?? "");
    };

    const stylePrototype = w.CSSStyleDeclaration?.prototype;
    const styleFeatures = { familySetter: false, fontSetter: false, cssTextSetter: false, setProperty: false };
    if (stylePrototype) {
        const patchSetter = (property, rewrite) => {
            const descriptor = Object.getOwnPropertyDescriptor(stylePrototype, property);
            if (!descriptor?.set || descriptor.configurable === false) return false;
            const setter = makeProxy(descriptor.set, (target, thisArg, args) =>
                Reflect.apply(target, thisArg, [rewrite(thisArg, args[0])]));
            try {
                Object.defineProperty(stylePrototype, property, { ...descriptor, set: setter });
                return Object.getOwnPropertyDescriptor(stylePrototype, property)?.set === setter;
            } catch { return false; }
        };
        styleFeatures.familySetter = patchSetter("fontFamily", (style, value) => rewriteDeclaration(style, "font-family", value));
        styleFeatures.fontSetter = patchSetter("font", (style, value) => rewriteDeclaration(style, "font", value));
        patchSetter("src", (style, value) => rewriteDeclaration(style, "src", value));

        const cssTextDescriptor = Object.getOwnPropertyDescriptor(stylePrototype, "cssText");
        if (cssTextDescriptor?.set && cssTextDescriptor.configurable !== false) {
            const setter = makeProxy(cssTextDescriptor.set, (target, thisArg, args) =>
                Reflect.apply(target, thisArg, [sanitizeStyleText(args[0], isFontFaceRule(thisArg))]));
            try {
                Object.defineProperty(stylePrototype, "cssText", { ...cssTextDescriptor, set: setter });
                styleFeatures.cssTextSetter = Object.getOwnPropertyDescriptor(stylePrototype, "cssText")?.set === setter;
            } catch {}
        }
        const nativeSetProperty = stylePrototype.setProperty;
        if (typeof nativeSetProperty === "function") {
            const wrapped = makeProxy(nativeSetProperty, (target, thisArg, args) => {
                const property = String(args[0] ?? "").toLowerCase();
                if (["font-family", "font", "src"].includes(property)) {
                    args[1] = rewriteDeclaration(thisArg, property, args[1]);
                }
                return Reflect.apply(target, thisArg, args);
            });
            try {
                stylePrototype.setProperty = wrapped;
                styleFeatures.setProperty = stylePrototype.setProperty === wrapped;
            } catch {}
        }
    }

    const canvasPrototypes = new Set([
        w.CanvasRenderingContext2D?.prototype,
        w.OffscreenCanvasRenderingContext2D?.prototype,
    ].filter(Boolean));
    if (w.OffscreenCanvas) {
        try {
            const context = new w.OffscreenCanvas(1, 1).getContext("2d");
            if (context) canvasPrototypes.add(Object.getPrototypeOf(context));
        } catch {}
    }
    let canvasFontSetterReady = false;
    for (const prototype of canvasPrototypes) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, "font");
        if (!descriptor?.set || descriptor.configurable === false) continue;
        const setter = makeProxy(descriptor.set, (target, thisArg, args) =>
            Reflect.apply(target, thisArg, [normalizeFontShorthand(args[0])]));
        try {
            Object.defineProperty(prototype, "font", { ...descriptor, set: setter });
            canvasFontSetterReady = Object.getOwnPropertyDescriptor(prototype, "font")?.set === setter || canvasFontSetterReady;
        } catch {}
    }

    const elementPrototype = w.Element?.prototype;
    if (elementPrototype?.setAttribute) {
        const nativeSetAttribute = elementPrototype.setAttribute;
        const wrapped = makeProxy(nativeSetAttribute, (target, thisArg, args) => {
            if (String(args[0] ?? "").toLowerCase() === "style") args[1] = sanitizeStyleText(args[1]);
            return Reflect.apply(target, thisArg, args);
        });
        try { elementPrototype.setAttribute = wrapped; } catch {}
    }
    if (elementPrototype?.setAttributeNS) {
        const nativeSetAttributeNS = elementPrototype.setAttributeNS;
        const wrapped = makeProxy(nativeSetAttributeNS, (target, thisArg, args) => {
            if (String(args[1] ?? "").toLowerCase() === "style") args[2] = sanitizeStyleText(args[2]);
            return Reflect.apply(target, thisArg, args);
        });
        try { elementPrototype.setAttributeNS = wrapped; } catch {}
    }

    // textContent/innerHTML can populate a style element without using the CSSOM
    // or CSSStyleDeclaration setters above. Normalize its source synchronously,
    // before the browser recalculates layout for a following script.
    const nodePrototype = w.Node?.prototype;
    const textContentDescriptor = nodePrototype && Object.getOwnPropertyDescriptor(nodePrototype, "textContent");
    if (textContentDescriptor?.set && textContentDescriptor.configurable !== false) {
        const setter = makeProxy(textContentDescriptor.set, (target, thisArg, args) => {
            const parentName = String(thisArg?.parentElement?.localName ?? "").toLowerCase();
            const ownName = String(thisArg?.localName ?? "").toLowerCase();
            if (ownName === "style" || (thisArg?.nodeType === 3 && parentName === "style")) {
                args[0] = sanitizeStylesheetText(args[0]);
            }
            return Reflect.apply(target, thisArg, args);
        });
        try { Object.defineProperty(nodePrototype, "textContent", { ...textContentDescriptor, set: setter }); } catch {}
    }
    const innerHTMLDescriptor = elementPrototype && Object.getOwnPropertyDescriptor(elementPrototype, "innerHTML");
    if (innerHTMLDescriptor?.set && innerHTMLDescriptor.configurable !== false) {
        const setter = makeProxy(innerHTMLDescriptor.set, (target, thisArg, args) => {
            if (String(thisArg?.localName ?? "").toLowerCase() === "style") {
                args[0] = sanitizeStylesheetText(args[0]);
            }
            return Reflect.apply(target, thisArg, args);
        });
        try { Object.defineProperty(elementPrototype, "innerHTML", { ...innerHTMLDescriptor, set: setter }); } catch {}
    }

    const stylesheetPrototypes = new Set([
        w.CSSStyleSheet?.prototype,
        w.CSSGroupingRule?.prototype,
    ].filter(Boolean));
    const patchStylesheetMethod = (prototype, method, sanitizeArgs) => {
        const nativeMethod = prototype?.[method];
        if (typeof nativeMethod !== "function") return false;
        const wrapped = makeProxy(nativeMethod, (target, thisArg, args) => {
            sanitizeArgs(args);
            const result = Reflect.apply(target, thisArg, args);
            invalidateDeclaredFonts();
            if (result && typeof result.then === "function") {
                return result.then(value => {
                    invalidateDeclaredFonts();
                    return value;
                });
            }
            return result;
        });
        try {
            prototype[method] = wrapped;
            return prototype[method] === wrapped;
        } catch { return false; }
    };
    let stylesheetReady = false;
    for (const prototype of stylesheetPrototypes) {
        stylesheetReady = patchStylesheetMethod(prototype, "insertRule", args => {
            args[0] = sanitizeStylesheetText(args[0]);
        }) || stylesheetReady;
    }
    const styleSheetPrototype = w.CSSStyleSheet?.prototype;
    stylesheetReady = patchStylesheetMethod(styleSheetPrototype, "replace", args => {
        args[0] = sanitizeStylesheetText(args[0]);
    }) || stylesheetReady;
    stylesheetReady = patchStylesheetMethod(styleSheetPrototype, "replaceSync", args => {
        args[0] = sanitizeStylesheetText(args[0]);
    }) || stylesheetReady;

    const fontSetPrototype = w.FontFaceSet?.prototype ?? (fontSet ? Object.getPrototypeOf(fontSet) : null);
    let fontSetMethodsFound = 0;
    let fontSetMethodsPatched = 0;
    if (fontSetPrototype) {
        for (const method of ["check", "load"]) {
            const nativeMethod = fontSetPrototype[method];
            if (typeof nativeMethod !== "function") continue;
            fontSetMethodsFound++;
            const wrapped = makeProxy(nativeMethod, (target, thisArg, args) => {
                args[0] = normalizeFontShorthand(args[0]);
                return Reflect.apply(target, thisArg, args);
            });
            try {
                fontSetPrototype[method] = wrapped;
                if (fontSetPrototype[method] === wrapped) fontSetMethodsPatched++;
            } catch {}
        }
    }

    const NativeFontFace = w.FontFace;
    let fontFaceConstructorReady = typeof NativeFontFace !== "function";
    if (typeof NativeFontFace === "function") {
        const wrappedFontFace = new Proxy(NativeFontFace, {
            construct(target, args, newTarget) {
                const safeArgs = [...args];
                if (typeof safeArgs[1] === "string") safeArgs[1] = stripLocalSources(safeArgs[1]);
                const instance = Reflect.construct(target, safeArgs, newTarget === wrappedFontFace ? target : newTarget);
                const family = cleanFamilyName(safeArgs[0]);
                if (family && /\burl\s*\(/i.test(String(safeArgs[1] ?? ""))) {
                    dynamicWebFamilies.add(family);
                    invalidateDeclaredFonts();
                }
                return instance;
            },
        });
        try {
            Object.defineProperty(w, "FontFace", { configurable: true, writable: true, value: wrappedFontFace });
            fontFaceConstructorReady = w.FontFace === wrappedFontFace;
        } catch {}
    }

    const scrubFontFaceRules = rules => {
        try {
            for (const rule of rules ?? []) {
                try {
                    if (rule.type === (w.CSSRule?.FONT_FACE_RULE ?? 5)) {
                        if (rule.style?.src) {
                            const safeSource = stripLocalSources(rule.style.src);
                            if (safeSource !== rule.style.src) rule.style.setProperty("src", safeSource);
                        }
                    } else if (rule.style) {
                        const family = rule.style.fontFamily;
                        if (family) {
                            const safeFamily = normalizeFamilies(family);
                            if (safeFamily !== family) rule.style.setProperty("font-family", safeFamily, rule.style.getPropertyPriority("font-family"));
                        }
                        const font = rule.style.font;
                        if (font) {
                            const safeFont = normalizeFontShorthand(font);
                            if (safeFont !== font) rule.style.setProperty("font", safeFont, rule.style.getPropertyPriority("font"));
                        }
                    }
                    if (rule.cssRules) scrubFontFaceRules(rule.cssRules);
                    if (rule.styleSheet?.cssRules) scrubFontFaceRules(rule.styleSheet.cssRules);
                } catch {}
            }
        } catch {}
    };
    const scrubDocumentStyleSheets = () => {
        if (!doc) return;
        invalidateDeclaredFonts();
        const sheets = [];
        try { for (const sheet of doc.styleSheets ?? []) sheets.push(sheet); } catch {}
        try { for (const sheet of doc.adoptedStyleSheets ?? []) sheets.push(sheet); } catch {}
        for (const sheet of sheets) {
            try { scrubFontFaceRules(sheet.cssRules); } catch {}
        }
        invalidateDeclaredFonts();
    };
    const scrubInlineElement = element => {
        try {
            const style = element?.style;
            const family = style?.fontFamily;
            if (family) {
                const safe = normalizeFamilies(family);
                if (safe !== family) style.setProperty("font-family", safe, style.getPropertyPriority("font-family"));
            }
            const font = style?.font;
            if (font) {
                const safe = normalizeFontShorthand(font);
                if (safe !== font) style.setProperty("font", safe, style.getPropertyPriority("font"));
            }
        } catch {}
    };
    const scrubInlineStyles = root => {
        if (!root) return;
        try {
            if (root.nodeType === 1 && root.hasAttribute?.("style")) scrubInlineElement(root);
            for (const element of root.querySelectorAll?.("[style]") ?? []) scrubInlineElement(element);
        } catch {}
    };
    const watchedStyleLinks = new WeakSet();
    const watchStylesheetLinks = root => {
        if (!root) return;
        const links = [];
        try {
            if (root.nodeType === 1 && String(root.localName ?? "").toLowerCase() === "link") links.push(root);
            for (const link of root.querySelectorAll?.('link[rel~="stylesheet"]') ?? []) links.push(link);
        } catch {}
        for (const link of links) {
            if (watchedStyleLinks.has(link)) continue;
            watchedStyleLinks.add(link);
            try { link.addEventListener("load", scrubDocumentStyleSheets, { once: true }); } catch {}
        }
    };
    scrubDocumentStyleSheets();
    scrubInlineStyles(doc);
    watchStylesheetLinks(doc);

    if (doc && typeof w.MutationObserver === "function") {
        try {
            const observer = new w.MutationObserver(records => {
                let shouldScrubSheets = false;
                for (const record of records) {
                    if (record.type === "attributes" && record.attributeName === "style") {
                        const style = record.target?.style;
                        if (style?.fontFamily) {
                            const family = style.fontFamily;
                            const safe = normalizeFamilies(family);
                            if (safe !== family) style.setProperty("font-family", safe, style.getPropertyPriority("font-family"));
                        }
                        if (style?.font) {
                            const font = style.font;
                            const safe = normalizeFontShorthand(font);
                            if (safe !== font) style.setProperty("font", safe, style.getPropertyPriority("font"));
                        }
                    }
                    if (record.type === "characterData" && String(record.target?.parentElement?.localName ?? "").toLowerCase() === "style") {
                        shouldScrubSheets = true;
                    }
                    for (const node of record.addedNodes ?? []) {
                        if (node?.nodeType !== 1) continue;
                        if (node.hasAttribute?.("style") || node.querySelector?.("[style]")) scrubInlineStyles(node);
                        const localName = String(node.localName ?? "").toLowerCase();
                        if (localName === "style" || localName === "link") {
                            shouldScrubSheets = true;
                            if (localName === "link") watchStylesheetLinks(node);
                        } else if (node.querySelector?.("style,link")) {
                            shouldScrubSheets = true;
                            watchStylesheetLinks(node);
                        }
                    }
                }
                if (shouldScrubSheets) scrubDocumentStyleSheets();
            });
            observer.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style"] });
            state.observer = observer;
        } catch {}
    }

    const hasCssSurface = !doc || styleFeatures.setProperty || styleFeatures.familySetter || styleFeatures.cssTextSetter;
    const hasCanvasSurface = canvasPrototypes.size === 0 || canvasFontSetterReady;
    const hasFontFaceSurface = fontFaceConstructorReady;
    const hasFontSetSurface = fontSetMethodsFound === 0 || fontSetMethodsPatched === fontSetMethodsFound;
    const complete = hasCssSurface && hasCanvasSurface && hasFontFaceSurface && hasFontSetSurface;
    Object.assign(state.features, {
        css: hasCssSurface,
        canvas: hasCanvasSurface,
        fontFace: hasFontFaceSurface,
        fontSet: hasFontSetSurface,
        stylesheets: stylesheetReady,
    });
    state.complete = complete;
    try { Object.freeze(state.features); Object.freeze(state); } catch {}
    if (marker) {
        try { Object.defineProperty(w, marker, { configurable: true, value: state }); }
        catch { try { w[marker] = state; } catch {} }
    }
    return complete;
}

// Install synchronous guards for frames as they enter a document. This matters
// for script-disabled same-origin frames: page code can reach them through
// window.frames[index] without invoking iframe.contentWindow/contentDocument.
// The helper is intentionally self-contained because it is serialized into the
// parser-blocking bootstrap URL.
export function installFrameInsertionGuards(windowObject, profile, bootstrap, disable, proxyMethod, sandboxCanvasInstaller, fontFingerprintInstaller) {
    const w = windowObject;
    const doc = w?.document;
    if (!w || !doc || typeof proxyMethod !== "function") return false;

    const stateKey = w.Symbol.for("onix.frame-insertion-guards.v1");
    let state = w[stateKey];
    if (!state || state.document !== doc) {
        state = {
            document: doc,
            getterRecords: new WeakMap(),
            methodRecords: new WeakMap(),
            watchedFrames: new WeakSet(),
            observer: null,
        };
        try { Object.defineProperty(w, stateKey, { configurable: true, value: state }); }
        catch { try { w[stateKey] = state; } catch {} }
    }

    const frameNames = new Set(["iframe", "frame", "object", "embed"]);
    let appendHookReady = false;
    let insertBeforeHookReady = false;
    const recordsFor = (weakMap, prototype) => {
        let records = weakMap.get(prototype);
        if (!records) { records = new Map(); weakMap.set(prototype, records); }
        return records;
    };

    const findNativeGetter = (element, property) => {
        for (let prototype = Object.getPrototypeOf(element); prototype; prototype = Object.getPrototypeOf(prototype)) {
            const record = state.getterRecords.get(prototype)?.get(property);
            if (record?.original) return record.original;
            const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
            if (typeof descriptor?.get === "function") return descriptor.get;
        }
        return null;
    };

    const isScriptDisabledSandbox = element => {
        try {
            const raw = element.getAttribute?.("sandbox") ?? element.attributes?.sandbox?.value ?? null;
            if (raw === null) return false;
            return !String(raw).split(/\s+/).includes("allow-scripts");
        } catch { return false; }
    };

    const bootstrapChild = (childWindow, childDocument, element) => {
        try {
            if (!childWindow || childWindow === w) return false;
            childDocument ??= childWindow.document;
            if (!childDocument || childWindow.document !== childDocument) return false;
            if (isScriptDisabledSandbox(element)) {
                const canvasReady = typeof sandboxCanvasInstaller === "function"
                    ? sandboxCanvasInstaller(childDocument, profile) === true
                    : false;
                if (typeof fontFingerprintInstaller === "function") {
                    fontFingerprintInstaller(childWindow, profile, proxyMethod);
                }
                if (typeof disable === "function") disable(childWindow);
                return canvasReady;
            }
            if (typeof bootstrap === "function") {
                bootstrap(profile, childWindow, installFrameInsertionGuards, disable, sandboxCanvasInstaller, fontFingerprintInstaller);
            } else if (typeof disable === "function") {
                disable(childWindow);
            }
            return true;
        } catch {
            // Cross-origin and opaque-origin frames are not parent-accessible.
            return false;
        }
    };

    const installFrame = (element, knownDocument = null, knownWindow = null) => {
        if (!element || !frameNames.has(String(element.localName || element.tagName || "").toLowerCase())) return false;
        if (!state.watchedFrames.has(element)) {
            state.watchedFrames.add(element);
            // This listener is registered during the synchronous insertion call,
            // before the page can register its own load listener after append().
            try {
                element.addEventListener("load", () => {
                    try {
                        const getter = findNativeGetter(element, "contentWindow");
                        const childWindow = getter ? Reflect.apply(getter, element, []) : element.contentWindow;
                        const documentGetter = findNativeGetter(element, "contentDocument");
                        const childDocument = documentGetter ? Reflect.apply(documentGetter, element, []) : childWindow?.document;
                        bootstrapChild(childWindow, childDocument, element);
                    } catch {}
                }, true);
            } catch {}
        }

        try {
            const windowGetter = findNativeGetter(element, "contentWindow");
            const childWindow = knownWindow ?? (windowGetter ? Reflect.apply(windowGetter, element, []) : element.contentWindow);
            const documentGetter = findNativeGetter(element, "contentDocument");
            const childDocument = knownDocument ?? (documentGetter ? Reflect.apply(documentGetter, element, []) : childWindow?.document);
            return bootstrapChild(childWindow, childDocument, element);
        } catch {
            return false;
        }
    };

    const scanNode = root => {
        if (!root) return;
        try {
            if (root.nodeType === 1 && frameNames.has(String(root.localName || root.tagName || "").toLowerCase())) {
                installFrame(root);
            }
            const descendants = root.querySelectorAll?.("iframe,frame,object,embed");
            if (descendants) for (const element of descendants) installFrame(element);
        } catch {}
    };

    // `window.frames[index]` first performs a normal property read of
    // `window.frames`. Shadow the inherited accessor on this specific Window
    // so every indexed lookup synchronously scans newly inserted frames before
    // the browser resolves the numeric/named property on the returned object.
    // The getter returns the exact native WindowProxy value; only the scan is
    // added. Keeping this per Window avoids relying on whether a browser puts
    // the accessor on Window.prototype or a more distant WindowProperties proto.
    let framesGetterReady = false;
    let nativeFramesGetter = state.framesNativeGetter ?? null;
    let nativeFramesValue = state.framesNativeValue;
    let framesEnumerable = state.framesEnumerable ?? true;
    try {
        const initialOwnDescriptor = Object.getOwnPropertyDescriptor(w, "frames");
        if (!nativeFramesGetter && typeof initialOwnDescriptor?.get === "function"
            && initialOwnDescriptor.get !== state.framesWrapper) {
            nativeFramesGetter = initialOwnDescriptor.get;
        }
        if (!nativeFramesGetter) {
            let owner = Object.getPrototypeOf(w);
            while (owner && !nativeFramesGetter) {
                const descriptor = Object.getOwnPropertyDescriptor(owner, "frames");
                if (descriptor) {
                    framesEnumerable = Boolean(descriptor.enumerable);
                    if (typeof descriptor.get === "function") nativeFramesGetter = descriptor.get;
                    break;
                }
                owner = Object.getPrototypeOf(owner);
            }
        }
        if (!Object.prototype.hasOwnProperty.call(state, "framesNativeValue")) {
            if (!nativeFramesGetter) nativeFramesValue = Reflect.get(w, "frames", w);
            state.framesNativeValue = nativeFramesValue;
        }
        state.framesNativeGetter = nativeFramesGetter;
        state.framesEnumerable = framesEnumerable;

        const ownDescriptor = Object.getOwnPropertyDescriptor(w, "frames");
        if (ownDescriptor?.get && ownDescriptor.get === state.framesWrapper) {
            framesGetterReady = true;
        } else if (!ownDescriptor || ownDescriptor.configurable) {
            const nativeGetter = nativeFramesGetter;
            const nativeValue = nativeFramesValue;
            const wrappedFramesGetter = nativeGetter
                ? proxyMethod(nativeGetter, (target, _thisArg, args) => {
                    try { scanNode(doc.documentElement ?? doc); } catch {}
                    return Reflect.apply(target, w, args);
                })
                : function() {
                    try { scanNode(doc.documentElement ?? doc); } catch {}
                    return nativeValue;
                };
            Object.defineProperty(w, "frames", {
                configurable: true,
                enumerable: ownDescriptor?.enumerable ?? framesEnumerable,
                get: wrappedFramesGetter,
            });
            if (Object.getOwnPropertyDescriptor(w, "frames")?.get === wrappedFramesGetter) {
                state.framesWrapper = wrappedFramesGetter;
                framesGetterReady = true;
            }
        }
    } catch {}

    // Hook the native frame accessors for code paths that do use them.
    const framePrototypes = [
        w.HTMLIFrameElement?.prototype,
        w.HTMLFrameElement?.prototype,
        w.HTMLObjectElement?.prototype,
        w.HTMLEmbedElement?.prototype,
    ].filter(Boolean);
    for (const prototype of framePrototypes) {
        for (const property of ["contentWindow", "contentDocument"]) {
            try {
                const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
                if (!descriptor || typeof descriptor.get !== "function") continue;
                const records = recordsFor(state.getterRecords, prototype);
                const prior = records.get(property);
                const currentGetter = descriptor.get;
                if (prior?.wrapper === currentGetter) continue;
                const originalGetter = prior?.original ?? currentGetter;
                const wrappedGetter = proxyMethod(currentGetter, (target, element, args) => {
                    const result = Reflect.apply(target, element, args);
                    if (property === "contentDocument") installFrame(element, result, null);
                    else installFrame(element, null, result);
                    return result;
                });
                Object.defineProperty(prototype, property, { ...descriptor, get: wrappedGetter });
                records.set(property, { original: originalGetter, wrapper: wrappedGetter });
            } catch {}
        }
    }

    const wrapAfterInsert = (prototype, property, getNodes) => {
        if (!prototype) return;
        try {
            const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
            const current = descriptor?.value ?? prototype[property];
            if (typeof current !== "function") return;
            const records = recordsFor(state.methodRecords, prototype);
            const prior = records.get(property);
            if (prior?.wrapper === current) {
                if (prototype === w.Node?.prototype && property === "appendChild") appendHookReady = true;
                if (prototype === w.Node?.prototype && property === "insertBefore") insertBeforeHookReady = true;
                return true;
            }
            const wrapped = proxyMethod(current, (target, thisArg, args) => {
                const result = Reflect.apply(target, thisArg, args);
                try {
                    for (const node of getNodes(thisArg, args) || []) scanNode(node);
                } catch {}
                return result;
            });
            if (descriptor && "value" in descriptor) {
                Object.defineProperty(prototype, property, { ...descriptor, value: wrapped });
            } else {
                prototype[property] = wrapped;
            }
            if (prototype[property] === wrapped) {
                records.set(property, { wrapper: wrapped, original: current });
                if (prototype === w.Node?.prototype && property === "appendChild") appendHookReady = true;
                if (prototype === w.Node?.prototype && property === "insertBefore") insertBeforeHookReady = true;
            }
        } catch {}
    };

    const firstArgument = (_thisArg, args) => [args[0]];
    for (const prototype of [w.Node?.prototype]) {
        wrapAfterInsert(prototype, "appendChild", firstArgument);
        wrapAfterInsert(prototype, "insertBefore", firstArgument);
        wrapAfterInsert(prototype, "replaceChild", firstArgument);
    }
    for (const prototype of [w.Element?.prototype, w.Document?.prototype, w.DocumentFragment?.prototype].filter(Boolean)) {
        for (const property of ["append", "prepend", "replaceChildren"]) {
            wrapAfterInsert(prototype, property, (_thisArg, args) => args.filter(value => value && typeof value === "object"));
        }
    }
    wrapAfterInsert(w.Element?.prototype, "insertAdjacentElement", (_thisArg, args) => [args[1]]);
    wrapAfterInsert(w.Element?.prototype, "insertAdjacentHTML", thisArg => [thisArg]);
    wrapAfterInsert(w.Document?.prototype, "write", thisArg => [thisArg]);
    wrapAfterInsert(w.Document?.prototype, "writeln", thisArg => [thisArg]);

    // innerHTML is a common synchronous construction path; the MutationObserver
    // below is a fallback for less common parser/DOM insertion mechanisms.
    for (const prototype of [w.Element?.prototype, w.ShadowRoot?.prototype].filter(Boolean)) {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(prototype, "innerHTML");
            if (!descriptor?.configurable || typeof descriptor.set !== "function") continue;
            const records = recordsFor(state.methodRecords, prototype);
            const prior = records.get("innerHTML:set");
            if (prior?.wrapper === descriptor.set) continue;
            const originalSetter = prior?.original ?? descriptor.set;
            const wrappedSetter = proxyMethod(descriptor.set, (target, thisArg, args) => {
                const result = Reflect.apply(target, thisArg, args);
                scanNode(thisArg);
                return result;
            });
            Object.defineProperty(prototype, "innerHTML", { ...descriptor, set: wrappedSetter });
            records.set("innerHTML:set", { original: originalSetter, wrapper: wrappedSetter });
        } catch {}
    }

    try {
        if (w.MutationObserver && !state.observer) {
            state.observer = new w.MutationObserver(records => {
                for (const record of records) for (const node of record.addedNodes || []) scanNode(node);
            });
            state.observer.observe(doc, { subtree: true, childList: true });
        }
    } catch {}

    scanNode(doc);
    state.framesGetterReady = framesGetterReady;
    return appendHookReady && insertBeforeHookReady && framesGetterReady;
}

// This function is serialized and inserted as the first parser-blocking script
// in each rewritten HTML document. Keep it self-contained: it runs before the
// Scramjet client/controller scripts are present in the child realm.
export function earlyFingerprintBootstrap(profile, targetWindow = globalThis, frameGuardInstaller, webRTCDisabler, sandboxCanvasInstaller, fontFingerprintInstaller) {
    const w = targetWindow || globalThis;
    const marker = w.Symbol.for("onix.early-fingerprint.v1");
    const stateMarker = w.Symbol.for("onix.early-fingerprint.state.v1");
    const doc = w.document;
    if (!doc || w[marker] === doc) return;

    const functionPrototype = w.Function?.prototype;
    const nativeFunctionToString = functionPrototype?.toString;
    const nativeFunctionSources = new WeakMap();
    const rememberNativeSource = (wrapper, original) => {
        try {
            if (typeof wrapper === "function" && typeof original === "function" && nativeFunctionToString) {
                nativeFunctionSources.set(wrapper, nativeFunctionToString.call(original));
            }
        } catch {}
        return wrapper;
    };
    const proxyMethod = (original, handler) => {
        if (typeof original !== "function") return original;
        return rememberNativeSource(new Proxy(original, {
            apply(target, thisArg, args) { return handler(target, thisArg, args); }
        }), original);
    };
    const installedFeatures = {
        functionToString: false,
        fonts: false,
        navigator: false,
        screen: false,
        intl: false,
        canvas2d: false,
        canvasExport: false,
        offscreenCanvas: false,
        webgl: false,
        audio: false,
        webrtc: false,
        iframeContentWindow: false,
        iframeContentDocument: false,
        framesIndexedAccess: false,
        frameInsertion: false,
        frameHooks: false,
    };
    installedFeatures.fonts = typeof fontFingerprintInstaller === "function"
        ? fontFingerprintInstaller(w, profile, proxyMethod) === true
        : installFontFingerprintProtection(w, profile, proxyMethod) === true;

    if (functionPrototype && nativeFunctionToString) {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(functionPrototype, "toString");
            const maskedToString = proxyMethod(nativeFunctionToString, (target, thisArg, args) => {
                const source = nativeFunctionSources.get(thisArg);
                return source ?? Reflect.apply(target, thisArg, args);
            });
            rememberNativeSource(maskedToString, nativeFunctionToString);
            Object.defineProperty(functionPrototype, "toString", { ...descriptor, value: maskedToString });
            installedFeatures.functionToString = functionPrototype.toString === maskedToString;
        } catch {}
    }

    // Install the complete JS-visible profile before Scramjet's own bootstrap
    // and before any original page script can execute.
    const version = Number(profile?.version) || 159;
    const userAgent = profile?.userAgent
        || `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;
    const navigatorPlatform = profile?.platform ?? "Win32";
    const navigatorVendor = profile?.vendor ?? "Google Inc.";
    const defineGetter = (object, key, value) => {
        try {
            Object.defineProperty(object, key, { configurable: true, get: () => value });
            return object[key] === value;
        } catch {
            return false;
        }
    };

    const navigatorObject = w.navigator;
    const navigatorPrototype = w.Navigator?.prototype;
    const navigatorValues = {
        userAgent,
        appVersion: userAgent.replace(/^Mozilla\//, ""),
        hardwareConcurrency: Number(profile?.hardwareConcurrency) || 8,
        deviceMemory: Number(profile?.deviceMemory) || 8,
        platform: navigatorPlatform,
        vendor: navigatorVendor,
        maxTouchPoints: 0,
        webdriver: false,
        languages: Object.freeze((profile?.languages ?? ["en-US", "en"]).slice()),
        language: profile?.language ?? profile?.languages?.[0] ?? "en-US",
        plugins: Object.freeze([]),
        mimeTypes: Object.freeze([]),
        pdfViewerEnabled: false,
        connection: Object.freeze(profile?.connection ?? { effectiveType: "4g", downlink: 5, rtt: 100, saveData: false }),
    };
    for (const [key, value] of Object.entries(navigatorValues)) {
        defineGetter(navigatorPrototype, key, value);
        defineGetter(navigatorObject, key, value);
    }

    const brands = Array.isArray(profile?.uaBrands) ? profile.uaBrands : null;
    const fullVersionList = Array.isArray(profile?.uaFullVersionList) ? profile.uaFullVersionList : [];
    const userAgentData = brands ? Object.freeze({
        brands: Object.freeze(brands.map(value => Object.freeze({ ...value }))),
        mobile: false,
        platform: profile?.uaPlatform ?? "Windows",
        async getHighEntropyValues(hints = []) {
            const available = {
                architecture: profile?.uaArchitecture ?? "x86",
                bitness: profile?.uaBitness ?? "64",
                model: "",
                platformVersion: profile?.uaPlatformVersion ?? "15.0.0",
                uaFullVersion: profile?.fullVersion ?? `${version}.0.0.0`,
                fullVersionList: fullVersionList.map(value => ({ ...value })),
                wow64: false,
            };
            const result = { brands: brands.map(value => ({ ...value })), mobile: false, platform: profile?.uaPlatform ?? "Windows" };
            for (const hint of hints) {
                if (Object.hasOwn(available, hint)) result[hint] = available[hint];
            }
            return result;
        },
        toJSON: () => ({ brands: brands.map(value => ({ ...value })), mobile: false, platform: profile?.uaPlatform ?? "Windows" }),
    }) : undefined;
    if (userAgentData) {
        defineGetter(navigatorPrototype, "userAgentData", userAgentData);
        defineGetter(navigatorObject, "userAgentData", userAgentData);
    } else {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(navigatorPrototype, "userAgentData");
            if (descriptor?.configurable) delete navigatorPrototype.userAgentData;
        } catch {}
        try {
            const descriptor = Object.getOwnPropertyDescriptor(navigatorObject, "userAgentData");
            if (descriptor?.configurable) delete navigatorObject.userAgentData;
        } catch {}
    }

    const navigatorOverrides = {
        ...navigatorValues,
        userAgentData,
        gpu: undefined,
        queryLocalFonts: () => Promise.reject(new w.DOMException("Local font access is disabled by Stealth mode", "NotAllowedError")),
        getBattery: undefined,
    };
    if (navigatorObject?.mediaDevices) {
        const devices = navigatorObject.mediaDevices;
        navigatorOverrides.getUserMedia = () => Promise.reject(new w.DOMException("Media capture is disabled by Stealth mode", "NotAllowedError"));
        navigatorOverrides.mediaDevices = new Proxy(devices, {
            get(target, property) {
                if (property === "enumerateDevices") return async () => [];
                if (property === "getUserMedia") return navigatorOverrides.getUserMedia;
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
    }
    if (navigatorObject?.permissions) {
        const permissions = navigatorObject.permissions;
        navigatorOverrides.permissions = new Proxy(permissions, {
            get(target, property) {
                if (property === "query") return async () => ({
                    state: "prompt", onchange: null,
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
                });
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
    }
    if (navigatorObject?.storage) {
        const storage = navigatorObject.storage;
        navigatorOverrides.storage = new Proxy(storage, {
            get(target, property) {
                if (property === "estimate") return async () => ({ quota: profile?.storageQuota ?? 4294967296, usage: 33554432 });
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
    }
    if (navigatorObject) {
        const boundMethods = new Map();
        const navigatorProxy = new Proxy(navigatorObject, {
            get(target, property) {
                if (Object.hasOwn(navigatorOverrides, property)) return navigatorOverrides[property];
                const value = Reflect.get(target, property, target);
                if (typeof value !== "function") return value;
                if (!boundMethods.has(property)) boundMethods.set(property, value.bind(target));
                return boundMethods.get(property);
            },
            has(target, property) {
                if (property === "userAgentData" && !userAgentData) return false;
                return Reflect.has(target, property);
            },
        });
        try {
            Object.defineProperty(w, "navigator", { configurable: true, get: () => navigatorProxy });
        } catch {}
        installedFeatures.navigator = w.navigator.userAgent === userAgent
            && w.navigator.platform === navigatorPlatform
            && w.navigator.hardwareConcurrency === navigatorValues.hardwareConcurrency;
    }

    const screenProfile = profile?.screen ?? {
        width: 1920, height: 1080, availWidth: 1920, availHeight: 1040,
        colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1,
    };
    const screenValues = { ...screenProfile };
    delete screenValues.devicePixelRatio;
    const screenObject = w.screen;
    for (const [key, value] of Object.entries(screenValues)) {
        defineGetter(w.Screen?.prototype, key, value);
        defineGetter(screenObject, key, value);
    }
    try {
        Object.defineProperty(w, "devicePixelRatio", {
            configurable: true,
            get: () => Number(screenProfile.devicePixelRatio) || 1,
        });
    } catch {}
    if (w.performance && profile?.memory) {
        try { Object.defineProperty(w.performance, "memory", { configurable: true, value: Object.freeze({ ...profile.memory }) }); } catch {}
    }
    installedFeatures.screen = Boolean(screenObject)
        && screenObject.width === screenProfile.width
        && screenObject.height === screenProfile.height
        && w.devicePixelRatio === (Number(screenProfile.devicePixelRatio) || 1);

    try {
        const intl = w.Intl;
        const NativeDateTimeFormat = intl.DateTimeFormat;
        const timeZone = profile?.timeZone || "America/Los_Angeles";
        const patchIntlConstructor = (name, optionsForProfile = null) => {
            const NativeConstructor = intl[name];
            if (typeof NativeConstructor !== "function") return;
            let proxy;
            const withProfile = args => {
                if (args[0] == null) args[0] = navigatorValues.language;
                if (optionsForProfile) {
                    const options = args[1] ?? {};
                    args[1] = { ...optionsForProfile, ...options };
                }
                return args;
            };
            proxy = new Proxy(NativeConstructor, {
                construct(target, args, newTarget) {
                    return Reflect.construct(target, withProfile(args), newTarget === proxy ? target : newTarget);
                },
                apply(target, _thisArg, args) {
                    return Reflect.construct(target, withProfile(args), target);
                },
                get(target, property) {
                    const value = Reflect.get(target, property, target);
                    return typeof value === "function" ? value.bind(target) : value;
                },
            });
            Object.defineProperty(intl, name, { configurable: true, writable: true, value: proxy });
        };
        patchIntlConstructor("DateTimeFormat", { timeZone });
        for (const name of ["NumberFormat", "Collator", "RelativeTimeFormat", "PluralRules", "ListFormat", "DisplayNames", "Segmenter"]) {
            patchIntlConstructor(name);
        }
        const timeZoneParts = new NativeDateTimeFormat("en-US", {
            timeZone, year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
        });
        w.Date.prototype.getTimezoneOffset = function() {
            const timestamp = this.getTime();
            if (!Number.isFinite(timestamp)) return NaN;
            const parts = Object.fromEntries(timeZoneParts.formatToParts(this).map(part => [part.type, part.value]));
            const localAsUtc = w.Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
            return Math.round((timestamp - localAsUtc) / 60000);
        };
        installedFeatures.intl = new w.Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
    } catch {}

    // One stable seed per tab profile. The same seed produces the same noise
    // mask on every read, while another tab profile receives a different mask.
    const seed = Number(profile?.seed) >>> 0 || 1;
    const hash = index => {
        let value = Math.imul(seed ^ index, 0x45d9f3b) >>> 0;
        value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
        return (value ^ (value >>> 16)) >>> 0;
    };
    // Generate a stable mask from absolute pixel coordinates. Cropped
    // getImageData() reads therefore agree with the same pixels in a full read.
    const pixelNoiseHash = (x, y) => {
        let value = seed ^ Math.imul((x | 0) + 1, 0x9e3779b1) ^ Math.imul((y | 0) + 1, 0x85ebca6b);
        value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
        value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
        return (value ^ (value >>> 16)) >>> 0;
    };
    const perturbCanvasPixels = (data, width, height, originX = 0, originY = 0) => {
        if (!data || data.BYTES_PER_ELEMENT !== 1) return data;
        const columns = Math.max(0, Math.floor(Number(width) || data.length / 4));
        const rows = Math.max(0, Math.floor(Number(height) || (columns ? data.length / 4 / columns : 0)));
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < columns; x++) {
                const offset = (y * columns + x) * 4;
                if (offset + 3 >= data.length || data[offset + 3] === 0) continue;
                const noise = pixelNoiseHash(originX + x, originY + y);
                if ((noise & 15) !== 0) continue;
                const channel = (noise >>> 6) % 3;
                const delta = (noise & 0x200) ? 1 : -1;
                data[offset + channel] = Math.max(0, Math.min(255, data[offset + channel] + delta));
            }
        }
        return data;
    };
    const addCanvasNoise = (image, x = 0, y = 0) => {
        perturbCanvasPixels(image.data, image.width, image.height, x, y);
        return image;
    };

    // Keep the unmodified native methods so internal export preparation never
    // passes through our public getImageData wrapper a second time.
    const canvasContextPrototypes = new Set([
        w.CanvasRenderingContext2D?.prototype,
        w.OffscreenCanvasRenderingContext2D?.prototype
    ].filter(Boolean));
    let htmlCanvasContextPrototype = null;
    try {
        const probeCanvas = doc.createElement("canvas");
        const probeContext = probeCanvas.getContext("2d", { willReadFrequently: true });
        htmlCanvasContextPrototype = probeContext?.constructor?.prototype ?? (probeContext ? Object.getPrototypeOf(probeContext) : null);
        if (probeContext) {
            canvasContextPrototypes.add(probeContext.constructor?.prototype);
            canvasContextPrototypes.add(Object.getPrototypeOf(probeContext));
        }
    } catch {}
    if (w.OffscreenCanvas) {
        try {
            const offscreenContext = new w.OffscreenCanvas(1, 1).getContext("2d");
            if (offscreenContext) {
                canvasContextPrototypes.add(offscreenContext.constructor?.prototype);
                canvasContextPrototypes.add(Object.getPrototypeOf(offscreenContext));
            }
        } catch {}
    }
    canvasContextPrototypes.delete(undefined);
    const nativeCanvasMethods = new WeakMap();
    let htmlCanvasReadbackPatched = false;
    for (const prototype of canvasContextPrototypes) {
        const nativeGetImageData = prototype?.getImageData;
        const nativePutImageData = prototype?.putImageData;
        const nativeMeasureText = prototype?.measureText;
        nativeCanvasMethods.set(prototype, {
            getImageData: nativeGetImageData,
            putImageData: nativePutImageData
        });
        if (nativeGetImageData) {
            const wrappedGetImageData = proxyMethod(nativeGetImageData, (target, thisArg, args) => {
                const image = Reflect.apply(target, thisArg, args);
                const sx = Number(args[0]) || 0;
                const sy = Number(args[1]) || 0;
                const sw = Number(args[2]) || 0;
                const sh = Number(args[3]) || 0;
                return addCanvasNoise(image, sx + (sw < 0 ? sw : 0), sy + (sh < 0 ? sh : 0));
            });
            try {
                prototype.getImageData = wrappedGetImageData;
                if (prototype.getImageData === wrappedGetImageData && prototype === htmlCanvasContextPrototype) {
                    htmlCanvasReadbackPatched = true;
                }
            } catch {}
        }
        if (nativeMeasureText) {
            prototype.measureText = proxyMethod(nativeMeasureText, (target, thisArg, args) => {
                const metrics = Reflect.apply(target, thisArg, args);
                let textHash = 0;
                const key = `${thisArg.font}|${String(args[0] ?? "")}`;
                for (let index = 0; index < key.length; index++) {
                    textHash = Math.imul(textHash ^ key.charCodeAt(index), 16777619) >>> 0;
                }
                const delta = 0.25 + (hash(textHash) % 50) / 100;
                return new Proxy(metrics, {
                    get(targetMetrics, property) {
                        const value = Reflect.get(targetMetrics, property, targetMetrics);
                        return typeof value === "number" && /width|height|baseline|boundingbox/i.test(String(property))
                            ? value + delta
                            : value;
                    }
                });
            });
        }
    }
    installedFeatures.canvas2d = htmlCanvasReadbackPatched;
    const nativeMethodsForContext = context => {
        for (let prototype = Object.getPrototypeOf(context); prototype; prototype = Object.getPrototypeOf(prototype)) {
            const methods = nativeCanvasMethods.get(prototype);
            if (methods?.getImageData && methods?.putImageData) return methods;
        }
        return null;
    };
    const makeNoisyCanvasCopy = (source, createCanvas) => {
        if (!source?.width || !source?.height) return null;
        const temporary = createCanvas(source.width, source.height);
        const context = temporary.getContext("2d", { willReadFrequently: true });
        const methods = context && nativeMethodsForContext(context);
        if (!context || !methods) return null;
        context.drawImage(source, 0, 0);
        const image = methods.getImageData.call(context, 0, 0, source.width, source.height);
        perturbCanvasPixels(image.data, source.width, source.height, 0, 0);
        methods.putImageData.call(context, image, 0, 0);
        return temporary;
    };

    const canvasElementPrototypes = new Set([w.HTMLCanvasElement?.prototype].filter(Boolean));
    try {
        const canvasConstructor = doc.createElement("canvas").constructor;
        if (canvasConstructor?.prototype) canvasElementPrototypes.add(canvasConstructor.prototype);
    } catch {}
    const canvasContexts = new WeakMap();
    for (const prototype of canvasElementPrototypes) {
        const nativeCanvasGetContext = prototype?.getContext;
        if (nativeCanvasGetContext) {
            const wrappedGetContext = proxyMethod(nativeCanvasGetContext, (target, thisArg, args) => {
                const context = Reflect.apply(target, thisArg, args);
                if (String(args[0] ?? "").toLowerCase() === "2d" && context) canvasContexts.set(thisArg, context);
                return context;
            });
            try { prototype.getContext = wrappedGetContext; } catch {}
        }
    }
    const exportCanvasWithNoise = (canvas, nativeExport, args) => {
        if (!canvas.width || !canvas.height) return Reflect.apply(nativeExport, canvas, args);
        // Always export a noisy copy. This avoids mutating the live source canvas,
        // avoids async toBlob restoration races, and also covers canvases created
        // before getContext tracking plus WebGL-backed canvases.
        try {
            const temporary = makeNoisyCanvasCopy(
                canvas,
                (width, height) => {
                    const copy = doc.createElement("canvas");
                    copy.width = width;
                    copy.height = height;
                    return copy;
                }
            );
            if (temporary) return Reflect.apply(nativeExport, temporary, args);
        } catch {}
        return Reflect.apply(nativeExport, canvas, args);
    };
    let canvasExportMethods = 0;
    for (const prototype of canvasElementPrototypes) {
        for (const method of ["toDataURL", "toBlob"]) {
            const nativeExport = prototype?.[method];
            if (!nativeExport) continue;
            const wrappedExport = proxyMethod(nativeExport, (target, thisArg, args) =>
                exportCanvasWithNoise(thisArg, target, args));
            try {
                prototype[method] = wrappedExport;
                if (prototype[method] === wrappedExport) canvasExportMethods++;
            } catch {}
        }
    }
    installedFeatures.canvasExport = canvasExportMethods >= 2;

    const offscreenPrototype = w.OffscreenCanvas?.prototype;
    let offscreenMethods = 0;
    const nativeOffscreenConvertToBlob = offscreenPrototype?.convertToBlob;
    if (nativeOffscreenConvertToBlob) {
        offscreenPrototype.convertToBlob = proxyMethod(nativeOffscreenConvertToBlob, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyCanvasCopy(
                    thisArg,
                    (width, height) => new w.OffscreenCanvas(width, height)
                );
                if (temporary) return Reflect.apply(target, temporary, args);
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
        offscreenMethods++;
    }
    const nativeTransferToImageBitmap = offscreenPrototype?.transferToImageBitmap;
    if (nativeTransferToImageBitmap) {
        offscreenPrototype.transferToImageBitmap = proxyMethod(nativeTransferToImageBitmap, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyCanvasCopy(
                    thisArg,
                    (width, height) => new w.OffscreenCanvas(width, height)
                );
                if (temporary) {
                    const noisyBitmap = Reflect.apply(target, temporary, args);
                    // Preserve transferToImageBitmap()'s source-clearing behavior.
                    const originalBitmap = Reflect.apply(target, thisArg, args);
                    try { originalBitmap?.close?.(); } catch {}
                    return noisyBitmap;
                }
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
        offscreenMethods++;
    }
    installedFeatures.offscreenCanvas = !offscreenPrototype || offscreenMethods === Number(Boolean(nativeOffscreenConvertToBlob)) + Number(Boolean(nativeTransferToImageBitmap));
    let webglReadPixelsPatched = false;
    const patchWebGL = prototype => {
        if (!prototype) return;
        if (prototype.getParameter) {
            const original = prototype.getParameter;
            const gl = profile?.webgl ?? {};
            const isWebGL2 = prototype === w.WebGL2RenderingContext?.prototype;
            const maskedParameters = new Map([
                [0x1f00, "WebKit"],
                [0x1f01, "WebKit WebGL"],
                [0x1f02, isWebGL2 ? "WebGL 2.0 (OpenGL ES 3.0 Chromium)" : "WebGL 1.0 (OpenGL ES 2.0 Chromium)"],
                [0x8b8c, isWebGL2 ? "WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)" : "WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)"],
                [0x0d33, gl.maxTextureSize ?? 8192],
                [0x851c, gl.maxCubeMapTextureSize ?? 8192],
                [0x84e8, gl.maxRenderbufferSize ?? 8192],
                [0x8b4d, gl.maxCombinedTextureUnits ?? 32],
                [0x8872, gl.maxTextureUnits ?? 16],
                [0x8b4c, gl.maxVertexTextureUnits ?? 16],
                [0x8869, gl.maxVertexAttribs ?? 16],
                [0x8dfb, gl.maxVaryingVectors ?? 30],
                [0x8dfd, gl.maxVertexUniformVectors ?? 1024],
                [0x8df4, gl.maxFragmentUniformVectors ?? 1024]
            ]);
            if (isWebGL2) maskedParameters.set(0x8d57, gl.maxSamples ?? 4);
            prototype.getParameter = proxyMethod(original, (target, thisArg, args) => {
                const parameter = args[0];
                if (maskedParameters.has(parameter)) return maskedParameters.get(parameter);
                if (parameter === 0x9245) return profile?.webglVendor ?? "Google Inc. (Google)";
                if (parameter === 0x9246) return profile?.renderer || "ANGLE (Google, Vulkan 1.3.0)";
                if (parameter === 0x0d3a) return new w.Int32Array([gl.maxTextureSize ?? 8192, gl.maxTextureSize ?? 8192]);
                if (parameter === 0x0d3b || parameter === 0x846d) return new w.Float32Array([1, 1]);
                return Reflect.apply(target, thisArg, args);
            });
        }
        if (prototype.getExtension) {
            const original = prototype.getExtension;
            prototype.getExtension = proxyMethod(original, (target, thisArg, args) => {
                if (String(args[0]).toLowerCase() === "webgl_debug_renderer_info") return null;
                return Reflect.apply(target, thisArg, args);
            });
        }
        if (prototype.getSupportedExtensions) {
            const original = prototype.getSupportedExtensions;
            prototype.getSupportedExtensions = proxyMethod(original, (target, thisArg, args) =>
                Reflect.apply(target, thisArg, args)?.filter(name => String(name).toLowerCase() !== "webgl_debug_renderer_info") ?? []);
        }
        if (prototype.readPixels) {
            const original = prototype.readPixels;
            const wrappedReadPixels = proxyMethod(original, (target, thisArg, args) => {
                const result = Reflect.apply(target, thisArg, args);
                const pixels = args[6];
                const format = args[4];
                const pixelType = args[5];
                const width = Math.max(1, Number(args[2]) || 1);
                const height = Math.max(0, Number(args[3]) || 0);
                const baseOffset = Math.max(0, Number(args[7]) || 0);
                if ((pixels instanceof w.Uint8Array || pixels instanceof w.Uint8ClampedArray)
                    && format === 0x1908 && pixelType === 0x1401) {
                    const count = Math.min(width * height, Math.floor((pixels.length - baseOffset) / 4));
                    for (let pixel = 0; pixel < count; pixel++) {
                        const noise = pixelNoiseHash(pixel % width, Math.floor(pixel / width));
                        if ((noise & 15) === 0) {
                            const index = baseOffset + pixel * 4;
                            const delta = (noise & 0x200) ? 1 : -1;
                            pixels[index] = Math.max(0, Math.min(255, pixels[index] + delta));
                        }
                    }
                }
                return result;
            });
            try {
                prototype.readPixels = wrappedReadPixels;
                if (prototype.readPixels === wrappedReadPixels) webglReadPixelsPatched = true;
            } catch {}
        }
    };
    const webglPrototypes = [w.WebGLRenderingContext?.prototype, w.WebGL2RenderingContext?.prototype].filter(Boolean);
    for (const prototype of webglPrototypes) patchWebGL(prototype);
    installedFeatures.webgl = webglReadPixelsPatched;
    const audioPrototype = w.AudioBuffer?.prototype;
    if (audioPrototype?.getChannelData) {
        const original = audioPrototype.getChannelData;
        const alteredBuffers = new WeakSet();
        const wrappedGetChannelData = proxyMethod(original, (target, thisArg, args) => {
            const channel = args[0];
            const data = Reflect.apply(target, thisArg, args);
            if (!alteredBuffers.has(data)) {
                for (let index = 0; index < data.length; index += 997) {
                    data[index] += ((hash(index + channel) % 3) - 1) * 1e-7;
                }
                alteredBuffers.add(data);
            }
            return data;
        });
        try {
            audioPrototype.getChannelData = wrappedGetChannelData;
            installedFeatures.audio = audioPrototype.getChannelData === wrappedGetChannelData;
        } catch {}
    }

    const webrtcTargets = [];
    try { if (w.Window?.prototype) webrtcTargets.push(w.Window.prototype); } catch {}
    try {
        const prototype = Object.getPrototypeOf(w);
        if (prototype && !webrtcTargets.includes(prototype)) webrtcTargets.push(prototype);
    } catch {}
    if (!webrtcTargets.includes(w)) webrtcTargets.push(w);
    const webrtcResults = [];
    for (const target of webrtcTargets) {
        for (const key of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) {
            try {
                const own = Object.getOwnPropertyDescriptor(target, key);
                if (own && own.configurable === false) {
                    webrtcResults.push(target[key] === undefined);
                    continue;
                }
                Object.defineProperty(target, key, {
                    configurable: false, enumerable: false, writable: false, value: undefined,
                });
            } catch {
                try { target[key] = undefined; } catch {}
            }
            try { webrtcResults.push(target[key] === undefined); } catch { webrtcResults.push(false); }
        }
    }
    installedFeatures.webrtc = webrtcResults.length === webrtcTargets.length * 3
        && webrtcResults.every(Boolean);
    try {
        Object.defineProperty(w, w.Symbol.for("onix.webrtc.block.status.v1"), {
            configurable: true, value: installedFeatures.webrtc,
        });
    } catch {}

    // Install both property-getter hooks and synchronous DOM insertion hooks.
    // The latter covers BrowserLeaks-style access through window.frames[index].
    try {
        if (typeof frameGuardInstaller === "function") {
            installedFeatures.frameInsertion = frameGuardInstaller(w, profile, earlyFingerprintBootstrap, webRTCDisabler, proxyMethod, sandboxCanvasInstaller, fontFingerprintInstaller ?? installFontFingerprintProtection) === true;
            installedFeatures.framesIndexedAccess = w[w.Symbol.for("onix.frame-insertion-guards.v1")]?.framesGetterReady === true;
            const iframePrototype = w.HTMLIFrameElement?.prototype;
            installedFeatures.iframeContentWindow = typeof Object.getOwnPropertyDescriptor(iframePrototype, "contentWindow")?.get === "function";
            installedFeatures.iframeContentDocument = typeof Object.getOwnPropertyDescriptor(iframePrototype, "contentDocument")?.get === "function";
            installedFeatures.frameHooks = installedFeatures.iframeContentWindow && installedFeatures.iframeContentDocument;
        }
    } catch {}

    const requiredFeatures = ["functionToString", "fonts", "navigator", "screen", "intl", "canvas2d", "canvasExport", "webgl", "webrtc", "frameHooks", "frameInsertion", "framesIndexedAccess"];
    const complete = requiredFeatures.every(name => installedFeatures[name] === true)
        && (typeof w.AudioBuffer !== "function" || installedFeatures.audio === true)
        && (!w.OffscreenCanvas || installedFeatures.offscreenCanvas === true);
    const profileSummary = Object.freeze({
        userAgent,
        browser: profile?.browser ?? "chrome",
        os: profile?.os ?? "windows",
        platform: navigatorValues.platform,
        hardwareConcurrency: navigatorValues.hardwareConcurrency,
        deviceMemory: navigatorValues.deviceMemory,
        language: navigatorValues.language,
        languages: navigatorValues.languages,
        screen: Object.freeze({ ...screenProfile }),
        timeZone: profile?.timeZone || "America/Los_Angeles",
        renderer: profile?.renderer ?? "",
    });
    const state = Object.freeze({
        document: doc,
        href: w.location?.href ?? "",
        readyState: doc.readyState,
        installedAt: w.performance?.now?.() ?? Date.now(),
        complete,
        features: Object.freeze({ ...installedFeatures }),
        profile: profileSummary,
    });
    try {
        Object.defineProperty(w, marker, { configurable: true, value: doc });
        Object.defineProperty(w, stateMarker, { configurable: true, value: state });
    } catch {
        try { w[marker] = doc; w[stateMarker] = state; } catch {}
    }
}

// Read the document-start bootstrap marker from a target realm. The record is
// tied to the exact Document object so a stale WindowProxy/navigation cannot
// accidentally report an earlier document's installation as current.
export function getStealthInstallStatus(windowObject) {
    try {
        if (!windowObject || !windowObject.document || !windowObject.Symbol) return null;
        const currentDocument = windowObject.document;
        const stateMarker = windowObject.Symbol.for("onix.early-fingerprint.state.v1");
        const state = windowObject[stateMarker];
        if (!state || state.document !== currentDocument) return null;
        return Object.freeze({
            documentUrl: state.href ?? currentDocument.URL ?? "",
            readyStateAtInstall: state.readyState ?? "unknown",
            installedAt: state.installedAt ?? null,
            currentReadyState: currentDocument.readyState ?? "unknown",
            complete: state.complete === true,
            features: state.features ?? {},
            profile: state.profile ?? null,
            postInitAt: state.postInitAt ?? null,
        });
    } catch {
        return null;
    }
}

export function installStealth(windowObject, suppliedProfile = null) {
    if (!windowObject || (typeof windowObject !== "object" && typeof windowObject !== "function")) return;
    let currentDocument;
    try { currentDocument = windowObject.document; } catch { return; }
    if (!currentDocument || installedStealthDocuments.get(windowObject) === currentDocument) return;
    installedStealthDocuments.set(windowObject, currentDocument);
    let earlyFingerprintInstalled = false;
    try {
        const marker = windowObject.Symbol.for("onix.early-fingerprint.v1");
        const state = windowObject[windowObject.Symbol.for("onix.early-fingerprint.state.v1")];
        // Any record for this exact Document means the early bootstrap ran.
        // Do not re-wrap a partially installed profile during init.post: doing
        // so would double-perturb APIs and falsely make a late repair look early.
        earlyFingerprintInstalled = windowObject[marker] === currentDocument && state?.document === currentDocument;
    } catch {}

    const profile = suppliedProfile ?? createStealthProfile();
    const functionPrototype = windowObject.Function?.prototype;
    const nativeFunctionToString = functionPrototype?.toString;
    const nativeFunctionSources = new WeakMap();
    const rememberNativeSource = (wrapper, original) => {
        try {
            if (typeof wrapper === "function" && typeof original === "function" && nativeFunctionToString) {
                nativeFunctionSources.set(wrapper, nativeFunctionToString.call(original));
            }
        } catch {}
        return wrapper;
    };
    const proxyMethod = (original, handler) => {
        if (typeof original !== "function") return original;
        const wrapper = new Proxy(original, {
            apply(target, thisArg, args) { return handler(target, thisArg, args); }
        });
        return rememberNativeSource(wrapper, original);
    };
    // Reassert insertion guards after Scramjet has installed its own DOM hooks.
    // If Scramjet wrapped an insertion API after the document-start bootstrap,
    // this layers Onix back over the current method without stacking duplicates.
    try { installFrameInsertionGuards(windowObject, profile, earlyFingerprintBootstrap, disableWebRTC, proxyMethod, installSandboxCanvasDocument, installFontFingerprintProtection); } catch {}
    if (!earlyFingerprintInstalled) {
        try { installFontFingerprintProtection(windowObject, profile, proxyMethod); } catch {}
    }
    if (!earlyFingerprintInstalled && functionPrototype && nativeFunctionToString) {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(functionPrototype, "toString");
            const maskedToString = proxyMethod(nativeFunctionToString, (target, thisArg, args) => {
                const source = nativeFunctionSources.get(thisArg);
                return source ?? Reflect.apply(target, thisArg, args);
            });
            rememberNativeSource(maskedToString, nativeFunctionToString);
            Object.defineProperty(functionPrototype, "toString", { ...descriptor, value: maskedToString });
        } catch {}
    }

    if (!earlyFingerprintInstalled) {
    const version = Number(profile?.version) || 159;
    const userAgent = profile?.userAgent
        || `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;
    const navigatorPlatform = profile?.platform ?? "Win32";
    const navigatorVendor = profile?.vendor ?? "Google Inc.";
    const defineGetter = (object, key, value) => {
        try { Object.defineProperty(object, key, { configurable: true, get: () => value }); } catch {}
    };
    const navigatorObject = windowObject.navigator;
    const navigatorPrototype = windowObject.Navigator?.prototype;
    const navigatorValues = {
        userAgent,
        appVersion: userAgent.replace(/^Mozilla\//, ""),
        hardwareConcurrency: Number(profile?.hardwareConcurrency) || 8,
        deviceMemory: Number(profile?.deviceMemory) || 8,
        platform: navigatorPlatform,
        vendor: navigatorVendor,
        maxTouchPoints: 0,
        webdriver: false,
        languages: Object.freeze((profile?.languages ?? ["en-US", "en"]).slice()),
        language: profile?.language ?? profile?.languages?.[0] ?? "en-US",
        plugins: Object.freeze([]),
        mimeTypes: Object.freeze([]),
        pdfViewerEnabled: false,
        connection: Object.freeze(profile?.connection ?? { effectiveType: "4g", downlink: 5, rtt: 100, saveData: false })
    };
    for (const [key, value] of Object.entries(navigatorValues)) {
        defineGetter(navigatorPrototype, key, value);
        defineGetter(navigatorObject, key, value);
    }
    const brands = Array.isArray(profile?.uaBrands) ? profile.uaBrands : null;
    const fullVersionList = Array.isArray(profile?.uaFullVersionList) ? profile.uaFullVersionList : [];
    const userAgentData = brands ? Object.freeze({
        brands: Object.freeze(brands.map(value => Object.freeze({ ...value }))),
        mobile: false,
        platform: profile?.uaPlatform ?? "Windows",
        getHighEntropyValues: async hints => {
            const available = {
                architecture: profile?.uaArchitecture ?? "x86",
                bitness: profile?.uaBitness ?? "64",
                model: "",
                platformVersion: profile?.uaPlatformVersion ?? "15.0.0",
                uaFullVersion: profile?.fullVersion ?? `${version}.0.0.0`,
                fullVersionList: fullVersionList.map(value => ({ ...value })),
                wow64: false
            };
            const result = { brands: brands.map(value => ({ ...value })), mobile: false, platform: profile?.uaPlatform ?? "Windows" };
            for (const hint of hints ?? []) {
                if (Object.hasOwn(available, hint)) result[hint] = available[hint];
            }
            return result;
        },
        toJSON: () => ({ brands: brands.map(value => ({ ...value })), mobile: false, platform: profile?.uaPlatform ?? "Windows" })
    }) : undefined;
    if (userAgentData) {
        defineGetter(navigatorPrototype, "userAgentData", userAgentData);
        defineGetter(navigatorObject, "userAgentData", userAgentData);
    } else {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(navigatorPrototype, "userAgentData");
            if (descriptor?.configurable) delete navigatorPrototype.userAgentData;
        } catch {}
        try {
            const descriptor = Object.getOwnPropertyDescriptor(navigatorObject, "userAgentData");
            if (descriptor?.configurable) delete navigatorObject.userAgentData;
        } catch {}
    }
    const navigatorOverrides = {
        ...navigatorValues,
        userAgentData,
        gpu: undefined,
        queryLocalFonts: () => Promise.reject(new windowObject.DOMException("Local font access is disabled by Stealth mode", "NotAllowedError")),
        getBattery: undefined
    };
    if (navigatorObject.mediaDevices) {
        const devices = navigatorObject.mediaDevices;
        navigatorOverrides.mediaDevices = new Proxy(devices, {
            get(target, property) {
                if (property === "enumerateDevices") return async () => [];
                if (property === "getUserMedia") return navigatorOverrides.getUserMedia;
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            }
        });
        navigatorOverrides.getUserMedia = () => Promise.reject(new windowObject.DOMException("Media capture is disabled by Stealth mode", "NotAllowedError"));
    }
    if (navigatorObject.permissions) {
        const permissions = navigatorObject.permissions;
        navigatorOverrides.permissions = new Proxy(permissions, {
            get(target, property) {
                if (property === "query") return async () => ({
                    state: "prompt", onchange: null,
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }
                });
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            }
        });
    }
    if (navigatorObject.storage) {
        const storage = navigatorObject.storage;
        navigatorOverrides.storage = new Proxy(storage, {
            get(target, property) {
                if (property === "estimate") return async () => ({ quota: profile.storageQuota ?? 4294967296, usage: 33554432 });
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            }
        });
    }
    const boundMethods = new Map();
    const navigatorProxy = new Proxy(navigatorObject, {
        get(target, property) {
            if (Object.hasOwn(navigatorOverrides, property)) return navigatorOverrides[property];
            const value = Reflect.get(target, property, target);
            if (typeof value !== "function") return value;
            if (!boundMethods.has(property)) boundMethods.set(property, value.bind(target));
            return boundMethods.get(property);
        },
        has(target, property) {
            if (property === "userAgentData" && !userAgentData) return false;
            return Reflect.has(target, property);
        }
    });
    try { Object.defineProperty(windowObject, "navigator", { configurable: true, get: () => navigatorProxy }); } catch {}

    const screenProfile = profile?.screen ?? { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24, devicePixelRatio: 1 };
    const screenValues = { ...screenProfile };
    delete screenValues.devicePixelRatio;
    const screenObject = windowObject.screen;
    for (const [key, value] of Object.entries(screenValues)) {
        defineGetter(windowObject.Screen?.prototype, key, value);
        defineGetter(screenObject, key, value);
    }
    try { Object.defineProperty(windowObject, "devicePixelRatio", { configurable: true, get: () => Number(screenProfile.devicePixelRatio) || 1 }); } catch {}
    if (windowObject.performance && profile?.memory) {
        try { Object.defineProperty(windowObject.performance, "memory", { configurable: true, value: Object.freeze({ ...profile.memory }) }); } catch {}
    }
    try {
        const intl = windowObject.Intl;
        const NativeDateTimeFormat = intl.DateTimeFormat;
        const timeZone = profile?.timeZone || "America/Los_Angeles";
        const patchIntlConstructor = (name, optionsForProfile = null) => {
            const NativeConstructor = intl[name];
            if (typeof NativeConstructor !== "function") return;
            let proxy;
            const withProfile = args => {
                if (args[0] == null) args[0] = navigatorValues.language;
                if (optionsForProfile) {
                    const options = args[1] ?? {};
                    args[1] = { ...optionsForProfile, ...options };
                }
                return args;
            };
            proxy = new Proxy(NativeConstructor, {
                construct(target, args, newTarget) {
                    return Reflect.construct(target, withProfile(args), newTarget === proxy ? target : newTarget);
                },
                apply(target, _thisArg, args) {
                    return Reflect.construct(target, withProfile(args), target);
                },
                get(target, property) {
                    const value = Reflect.get(target, property, target);
                    return typeof value === "function" ? value.bind(target) : value;
                }
            });
            Object.defineProperty(intl, name, { configurable: true, writable: true, value: proxy });
        };
        patchIntlConstructor("DateTimeFormat", { timeZone });
        for (const name of ["NumberFormat", "Collator", "RelativeTimeFormat", "PluralRules", "ListFormat", "DisplayNames", "Segmenter"]) {
            patchIntlConstructor(name);
        }
        const timeZoneParts = new NativeDateTimeFormat("en-US", {
            timeZone, year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
        });
        windowObject.Date.prototype.getTimezoneOffset = function() {
            const timestamp = this.getTime();
            if (!Number.isFinite(timestamp)) return NaN;
            const parts = Object.fromEntries(timeZoneParts.formatToParts(this).map(part => [part.type, part.value]));
            const localAsUtc = windowObject.Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
            return Math.round((timestamp - localAsUtc) / 60000);
        };
    } catch {}

    }

    if (!earlyFingerprintInstalled) {
    // One stable seed per tab profile. The same seed produces the same noise
    // mask on every read, while another tab profile receives a different mask.
    const seed = Number(profile?.seed) >>> 0 || randomUint32();
    const hash = index => {
        let value = Math.imul(seed ^ index, 0x45d9f3b) >>> 0;
        value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
        return (value ^ (value >>> 16)) >>> 0;
    };
    // Generate a stable mask from absolute pixel coordinates. Cropped
    // getImageData() reads therefore agree with the same pixels in a full read.
    const pixelNoiseHash = (x, y) => {
        let value = seed ^ Math.imul((x | 0) + 1, 0x9e3779b1) ^ Math.imul((y | 0) + 1, 0x85ebca6b);
        value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
        value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
        return (value ^ (value >>> 16)) >>> 0;
    };
    const perturbCanvasPixels = (data, width, height, originX = 0, originY = 0) => {
        if (!data || data.BYTES_PER_ELEMENT !== 1) return data;
        const columns = Math.max(0, Math.floor(Number(width) || data.length / 4));
        const rows = Math.max(0, Math.floor(Number(height) || (columns ? data.length / 4 / columns : 0)));
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < columns; x++) {
                const offset = (y * columns + x) * 4;
                if (offset + 3 >= data.length || data[offset + 3] === 0) continue;
                const noise = pixelNoiseHash(originX + x, originY + y);
                if ((noise & 63) !== 0) continue;
                const channel = (noise >>> 6) % 3;
                const delta = (noise & 0x200) ? 1 : -1;
                data[offset + channel] = Math.max(0, Math.min(255, data[offset + channel] + delta));
            }
        }
        return data;
    };
    const addCanvasNoise = (image, x = 0, y = 0) => {
        perturbCanvasPixels(image.data, image.width, image.height, x, y);
        return image;
    };

    // Keep the unmodified native methods so internal export preparation never
    // passes through our public getImageData wrapper a second time.
    const canvasContextPrototypes = new Set([
        windowObject.CanvasRenderingContext2D?.prototype,
        windowObject.OffscreenCanvasRenderingContext2D?.prototype
    ].filter(Boolean));
    if (windowObject.OffscreenCanvas) {
        try {
            const offscreenContext = new windowObject.OffscreenCanvas(1, 1).getContext("2d");
            if (offscreenContext) canvasContextPrototypes.add(Object.getPrototypeOf(offscreenContext));
        } catch {}
    }
    const nativeCanvasMethods = new WeakMap();
    for (const prototype of canvasContextPrototypes) {
        const nativeGetImageData = prototype?.getImageData;
        const nativePutImageData = prototype?.putImageData;
        const nativeMeasureText = prototype?.measureText;
        nativeCanvasMethods.set(prototype, {
            getImageData: nativeGetImageData,
            putImageData: nativePutImageData
        });
        if (nativeGetImageData) {
            prototype.getImageData = proxyMethod(nativeGetImageData, (target, thisArg, args) => {
                const image = Reflect.apply(target, thisArg, args);
                const sx = Number(args[0]) || 0;
                const sy = Number(args[1]) || 0;
                const sw = Number(args[2]) || 0;
                const sh = Number(args[3]) || 0;
                return addCanvasNoise(image, sx + (sw < 0 ? sw : 0), sy + (sh < 0 ? sh : 0));
            });
        }
        if (nativeMeasureText) {
            prototype.measureText = proxyMethod(nativeMeasureText, (target, thisArg, args) => {
                const metrics = Reflect.apply(target, thisArg, args);
                let textHash = 0;
                const key = `${thisArg.font}|${String(args[0] ?? "")}`;
                for (let index = 0; index < key.length; index++) {
                    textHash = Math.imul(textHash ^ key.charCodeAt(index), 16777619) >>> 0;
                }
                const delta = 0.25 + (hash(textHash) % 50) / 100;
                return new Proxy(metrics, {
                    get(targetMetrics, property) {
                        const value = Reflect.get(targetMetrics, property, targetMetrics);
                        return typeof value === "number" && /width|height|baseline|boundingbox/i.test(String(property))
                            ? value + delta
                            : value;
                    }
                });
            });
        }
    }
    const nativeMethodsForContext = context => {
        for (let prototype = Object.getPrototypeOf(context); prototype; prototype = Object.getPrototypeOf(prototype)) {
            const methods = nativeCanvasMethods.get(prototype);
            if (methods?.getImageData && methods?.putImageData) return methods;
        }
        return null;
    };
    const makeNoisyCanvasCopy = (source, createCanvas) => {
        if (!source?.width || !source?.height) return null;
        const temporary = createCanvas(source.width, source.height);
        const context = temporary.getContext("2d", { willReadFrequently: true });
        const methods = context && nativeMethodsForContext(context);
        if (!context || !methods) return null;
        context.drawImage(source, 0, 0);
        const image = methods.getImageData.call(context, 0, 0, source.width, source.height);
        perturbCanvasPixels(image.data, source.width, source.height, 0, 0);
        methods.putImageData.call(context, image, 0, 0);
        return temporary;
    };

    const canvasElementPrototype = windowObject.HTMLCanvasElement?.prototype;
    const nativeCanvasGetContext = canvasElementPrototype?.getContext;
    const canvasContexts = new WeakMap();
    if (nativeCanvasGetContext) {
        canvasElementPrototype.getContext = proxyMethod(nativeCanvasGetContext, (target, thisArg, args) => {
            const context = Reflect.apply(target, thisArg, args);
            if (String(args[0]).toLowerCase() === "2d" && context) canvasContexts.set(thisArg, context);
            return context;
        });
    }
    const exportCanvasWithNoise = (canvas, nativeExport, args) => {
        if (!canvas.width || !canvas.height) return nativeExport.apply(canvas, args);
        const context = canvasContexts.get(canvas);
        const methods = context && nativeMethodsForContext(context);
        if (context && methods) {
            let pristine;
            try {
                const altered = methods.getImageData.call(context, 0, 0, canvas.width, canvas.height);
                pristine = methods.getImageData.call(context, 0, 0, canvas.width, canvas.height);
                perturbCanvasPixels(altered.data, canvas.width, canvas.height, 0, 0);
                methods.putImageData.call(context, altered, 0, 0);
            } catch {
                return nativeExport.apply(canvas, args);
            }
            try {
                return nativeExport.apply(canvas, args);
            } finally {
                try { methods.putImageData.call(context, pristine, 0, 0); } catch {}
            }
        }

        // Covers canvases created before the getContext hook and canvases whose
        // rendering context is WebGL rather than 2D.
        try {
            const temporary = makeNoisyCanvasCopy(
                canvas,
                (width, height) => {
                    const copy = windowObject.document.createElement("canvas");
                    copy.width = width;
                    copy.height = height;
                    return copy;
                }
            );
            if (temporary) return nativeExport.apply(temporary, args);
        } catch {}
        return nativeExport.apply(canvas, args);
    };
    for (const method of ["toDataURL", "toBlob"]) {
        const nativeExport = canvasElementPrototype?.[method];
        if (nativeExport) {
            canvasElementPrototype[method] = proxyMethod(nativeExport, (target, thisArg, args) =>
                exportCanvasWithNoise(thisArg, target, args));
        }
    }

    const offscreenPrototype = windowObject.OffscreenCanvas?.prototype;
    const nativeOffscreenConvertToBlob = offscreenPrototype?.convertToBlob;
    if (nativeOffscreenConvertToBlob) {
        offscreenPrototype.convertToBlob = proxyMethod(nativeOffscreenConvertToBlob, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyCanvasCopy(
                    thisArg,
                    (width, height) => new windowObject.OffscreenCanvas(width, height)
                );
                if (temporary) return Reflect.apply(target, temporary, args);
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
    }
    const nativeTransferToImageBitmap = offscreenPrototype?.transferToImageBitmap;
    if (nativeTransferToImageBitmap) {
        offscreenPrototype.transferToImageBitmap = proxyMethod(nativeTransferToImageBitmap, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyCanvasCopy(
                    thisArg,
                    (width, height) => new windowObject.OffscreenCanvas(width, height)
                );
                if (temporary) {
                    const noisyBitmap = Reflect.apply(target, temporary, args);
                    // Preserve transferToImageBitmap()'s source-clearing behavior.
                    const originalBitmap = Reflect.apply(target, thisArg, args);
                    try { originalBitmap?.close?.(); } catch {}
                    return noisyBitmap;
                }
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
    }
    const patchWebGL = prototype => {
        if (!prototype) return;
        if (prototype.getParameter) {
            const original = prototype.getParameter;
            const gl = profile?.webgl ?? {};
            const isWebGL2 = prototype === windowObject.WebGL2RenderingContext?.prototype;
            const maskedParameters = new Map([
                [0x1f00, "WebKit"],
                [0x1f01, "WebKit WebGL"],
                [0x1f02, isWebGL2 ? "WebGL 2.0 (OpenGL ES 3.0 Chromium)" : "WebGL 1.0 (OpenGL ES 2.0 Chromium)"],
                [0x8b8c, isWebGL2 ? "WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)" : "WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)"],
                [0x0d33, gl.maxTextureSize ?? 8192],
                [0x851c, gl.maxCubeMapTextureSize ?? 8192],
                [0x84e8, gl.maxRenderbufferSize ?? 8192],
                [0x8b4d, gl.maxCombinedTextureUnits ?? 32],
                [0x8872, gl.maxTextureUnits ?? 16],
                [0x8b4c, gl.maxVertexTextureUnits ?? 16],
                [0x8869, gl.maxVertexAttribs ?? 16],
                [0x8dfb, gl.maxVaryingVectors ?? 30],
                [0x8dfd, gl.maxVertexUniformVectors ?? 1024],
                [0x8df4, gl.maxFragmentUniformVectors ?? 1024]
            ]);
            if (isWebGL2) maskedParameters.set(0x8d57, gl.maxSamples ?? 4);
            prototype.getParameter = proxyMethod(original, (target, thisArg, args) => {
                const parameter = args[0];
                if (maskedParameters.has(parameter)) return maskedParameters.get(parameter);
                if (parameter === 0x9245) return profile?.webglVendor ?? "Google Inc. (Google)";
                if (parameter === 0x9246) return profile?.renderer || "ANGLE (Google, Vulkan 1.3.0)";
                if (parameter === 0x0d3a) return new windowObject.Int32Array([gl.maxTextureSize ?? 8192, gl.maxTextureSize ?? 8192]);
                if (parameter === 0x0d3b || parameter === 0x846d) return new windowObject.Float32Array([1, 1]);
                return Reflect.apply(target, thisArg, args);
            });
        }
        if (prototype.getExtension) {
            const original = prototype.getExtension;
            prototype.getExtension = proxyMethod(original, (target, thisArg, args) => {
                if (String(args[0]).toLowerCase() === "webgl_debug_renderer_info") return null;
                return Reflect.apply(target, thisArg, args);
            });
        }
        if (prototype.getSupportedExtensions) {
            const original = prototype.getSupportedExtensions;
            prototype.getSupportedExtensions = proxyMethod(original, (target, thisArg, args) =>
                Reflect.apply(target, thisArg, args)?.filter(name => String(name).toLowerCase() !== "webgl_debug_renderer_info") ?? []);
        }
        if (prototype.readPixels) {
            const original = prototype.readPixels;
            prototype.readPixels = proxyMethod(original, (target, thisArg, args) => {
                const result = Reflect.apply(target, thisArg, args);
                const pixels = args[6];
                const format = args[4];
                const pixelType = args[5];
                const width = Math.max(1, Number(args[2]) || 1);
                const height = Math.max(0, Number(args[3]) || 0);
                const baseOffset = Math.max(0, Number(args[7]) || 0);
                if ((pixels instanceof windowObject.Uint8Array || pixels instanceof windowObject.Uint8ClampedArray)
                    && format === 0x1908 && pixelType === 0x1401) {
                    const count = Math.min(width * height, Math.floor((pixels.length - baseOffset) / 4));
                    for (let pixel = 0; pixel < count; pixel++) {
                        const noise = pixelNoiseHash(pixel % width, Math.floor(pixel / width));
                        if ((noise & 63) === 0) {
                            const index = baseOffset + pixel * 4;
                            const delta = (noise & 0x200) ? 1 : -1;
                            pixels[index] = Math.max(0, Math.min(255, pixels[index] + delta));
                        }
                    }
                }
                return result;
            });
        }
    };
    patchWebGL(windowObject.WebGLRenderingContext?.prototype);
    patchWebGL(windowObject.WebGL2RenderingContext?.prototype);
    const audioPrototype = windowObject.AudioBuffer?.prototype;
    if (audioPrototype?.getChannelData) {
        const original = audioPrototype.getChannelData;
        const alteredBuffers = new WeakSet();
        audioPrototype.getChannelData = proxyMethod(original, (target, thisArg, args) => {
            const channel = args[0];
            const data = Reflect.apply(target, thisArg, args);
            if (!alteredBuffers.has(data)) {
                for (let index = 0; index < data.length; index += 997) {
                    data[index] += ((hash(index + channel) % 3) - 1) * 1e-7;
                }
                alteredBuffers.add(data);
            }
            return data;
        });
    }
    }
    const blocked = () => new windowObject.DOMException("Blocked by Stealth mode", "NotAllowedError");
    disableWebRTC(windowObject);
    const originalFetch = windowObject.fetch?.bind(windowObject);
    if (originalFetch) windowObject.fetch = (input, init) => {
        const url = typeof input === "string" || input instanceof URL ? input : input?.url;
        if (url && isEasyListBlocked(url)) return Promise.reject(blocked());
        return originalFetch(input, init);
    };
    const XHR = windowObject.XMLHttpRequest;
    if (XHR) {
        const open = XHR.prototype.open;
        XHR.prototype.open = function(method, url, ...rest) {
            if (isEasyListBlocked(url)) throw blocked();
            return open.call(this, method, url, ...rest);
        };
    }
    for (const name of ["WebSocket", "EventSource"]) {
        const Original = windowObject[name];
        if (!Original) continue;
        try {
            windowObject[name] = new Proxy(Original, { construct(target, args, newTarget) {
                if (isEasyListBlocked(args[0])) throw blocked();
                return Reflect.construct(target, args, newTarget);
            }});
        } catch {}
    }
    const checkElement = element => {
        for (const attr of ["src", "href", "srcset"]) {
            const value = element.getAttribute?.(attr);
            if (value && isEasyListBlocked(value)) element.removeAttribute(attr);
        }
    };
    try {
        const observer = new windowObject.MutationObserver(records => records.forEach(record => {
            record.addedNodes.forEach(node => {
                if (node.nodeType !== 1) return;
                checkElement(node);
                node.querySelectorAll?.("[src], [href], [srcset]").forEach(checkElement);
            });
            if (record.type === "attributes") checkElement(record.target);
        }));
        observer.observe(windowObject.document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "href", "srcset"] });
    } catch {}

    // Preserve the document-start result while recording that the post-init
    // fallback also ran. A late repair must never be mistaken for early success.
    try {
        const stateKey = windowObject.Symbol.for("onix.early-fingerprint.state.v1");
        const state = windowObject[stateKey];
        if (state?.document === currentDocument) {
            Object.defineProperty(windowObject, stateKey, {
                configurable: true,
                value: Object.freeze({ ...state, postInitAt: windowObject.performance?.now?.() ?? Date.now() }),
            });
        }
    } catch {}
}
