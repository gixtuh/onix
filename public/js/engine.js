// ./public/js/engine.js

import { SETTINGS_KEY, getSettings } from "./settings.js";
import { createStealthProfile, disableWebRTC, earlyFingerprintBootstrap, installFontFingerprintProtection, installFrameInsertionGuards, installSandboxCanvasDocument, installStealth, isEasyListBlocked, loadEasyList } from "./stealth.js";
let controller = null;
let ready = null;
let websiteInfoSaving = getSettings().saveWebsiteInfo;
let storageCleanupGeneration = 0;
let cookiePersistence = null;
const stealthProfilesByWindow = new Map();
const knownWindowIds = new Set();
const windowCookieJars = new Map();
const framesByWindow = new Map();
const windowLocalStorageBaselines = new Map();
const windowCookieBaselines = new Map();
const windowCacheBaselines = new Map();
const windowDatabaseBaselines = new Map();
let sharedCookieBaseline = "{}";
const frameCookieSenders = new WeakMap();
const frameCookieBootstrapHooks = new WeakSet();
const clientCookieSenders = new WeakMap();
const clientSubcontextHooks = new WeakMap();
const frameWindowIds = new WeakMap();
// Apply the parent-realm lock synchronously while the Onix application module
// evaluates, not after the first asynchronous engine boot step.
if (getSettings().stealthMode) disableWebRTC(window);
export const defaultWispUrl = () => {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    return scheme + "//" + location.host + (getSettings().stealthMode ? "/stealth/" : "/wisp/");
};
const runtimeScripts = [
    "/scram/scramjet.js",
    "/controller/controller.api.js",
    "/utils/scramjet-utils.js"
];
const loadScript = (src) => {
    return new Promise((resolve, reject) => {
        const el = document.createElement("script");
        el.src = src;
        el.async = false;
        el.onload = () => resolve();
        el.onerror = () => reject(new Error("Failed to load " + src));
        document.head.append(el);
    });
};
const loadRuntimeScripts = async () => {
    await Promise.all(runtimeScripts.map(loadScript));
};
const isDevHost = () => location.hostname === "localhost" || location.hostname === "127.0.0.1";
const registerServiceWorker = async () => {
    if (!("serviceWorker" in navigator)) {
        throw new Error("Service workers are unavailable. The page must be served over https:// " +
            "or from a localhost secure context.");
    }
    if (isDevHost()) {
        for (const existing of await navigator.serviceWorker.getRegistrations()) {
            if (!existing.active?.scriptURL.endsWith("/sw.js")) {
                await existing.unregister();
            }
        }
    }
    const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none"
    });
    void registration.update();
    const ready = await navigator.serviceWorker.ready;
    const worker = ready.active ?? navigator.serviceWorker.controller;
    if (!worker)
        throw new Error("Service worker registered but never became active");
    return worker;
};
const transportModules = {
    libcurl: "/libcurl/index.mjs"
};
const getStealthProfile = (windowId) => {
    const key = String(windowId ?? "default-window");
    if (stealthProfilesByWindow.has(key)) return stealthProfilesByWindow.get(key);
    const profile = createStealthProfile();
    stealthProfilesByWindow.set(key, profile);
    return profile;
};
const headersForProfile = (headers, profile) => {
    const filtered = (headers ?? []).filter(([name]) =>
        !/^(?:user-agent|accept-language|sec-ch-ua(?:-.+)?)$/i.test(String(name))
    );
    filtered.push(
        ["User-Agent", profile.userAgent],
        ["Accept-Language", profile.acceptLanguage]
    );

    // UA Client Hints are a Chromium-family feature. Do not send Chrome hints
    // for Firefox or Safari personas, which do not expose NavigatorUAData.
    if (Array.isArray(profile.uaBrands) && Array.isArray(profile.uaFullVersionList)) {
        const serializeBrands = brands => brands
            .map(item => `"${String(item.brand).replace(/"/g, "\\\"")}";v="${item.version}"`)
            .join(", ");
        filtered.push(
            ["Sec-CH-UA", serializeBrands(profile.uaBrands)],
            ["Sec-CH-UA-Mobile", "?0"],
            ["Sec-CH-UA-Platform", `"${profile.uaPlatform ?? "Windows"}"`],
            ["Sec-CH-UA-Arch", `"${profile.uaArchitecture ?? "x86"}"`],
            ["Sec-CH-UA-Bitness", `"${profile.uaBitness ?? "64"}"`],
            ["Sec-CH-UA-Platform-Version", `"${profile.uaPlatformVersion ?? "15.0.0"}"`],
            ["Sec-CH-UA-Model", '""'],
            ["Sec-CH-UA-Full-Version-List", serializeBrands(profile.uaFullVersionList)]
        );
        if (profile.os === "windows") filtered.push(["Sec-CH-UA-WoW64", "?0"]);
    }
    return filtered;
};
const transportForProfile = (transport, profile) => new Proxy(transport, {
    get(target, property) {
        if (property === "request") return (remote, method, body, headers, signal) => {
            if (isEasyListBlocked(remote.href)) throw new Error("Request blocked by EasyList");
            return target.request(remote, method, body, headersForProfile(headers, profile), signal);
        };
        if (property === "connect") return (remote, protocols, headers, onopen, onmessage, onclose, onerror) => {
            if (isEasyListBlocked(remote.href)) {
                onerror("WebSocket blocked by EasyList");
                return [() => {}, () => {}];
            }
            return target.connect(remote, protocols, headersForProfile(headers, profile), onopen, onmessage, onclose, onerror);
        };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
    }
});

const createEarlyFingerprintUrl = profile => {
    const source = `(${earlyFingerprintBootstrap.toString()})(${JSON.stringify(profile)},globalThis,(${installFrameInsertionGuards.toString()}),(${disableWebRTC.toString()}),(${installSandboxCanvasDocument.toString()}),(${installFontFingerprintProtection.toString()}));`;
    const bytes = new TextEncoder().encode(source);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `data:text/javascript;charset=utf-8;base64,${btoa(binary)}`;
};
const createWorkerStealthUrl = (profile) => {
    const source = `(${stealthWorkerBootstrap.toString()})(${JSON.stringify(profile)},(${installFontFingerprintProtection.toString()}));`;
    const bytes = new TextEncoder().encode(source);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `data:text/javascript;charset=utf-8;base64,${btoa(binary)}`;
};
function stealthWorkerBootstrap(profile, fontFingerprintInstaller) {
    const nav = self.navigator;
    const defineGetter = (object, key, value) => {
        try { Object.defineProperty(object, key, { configurable: true, get: () => value }); } catch {}
    };
    const navValues = {
        userAgent: profile.userAgent,
        appVersion: profile.userAgent.replace(/^Mozilla\//, ""),
        platform: profile.platform ?? "Win32",
        vendor: profile.vendor ?? "Google Inc.",
        hardwareConcurrency: profile.hardwareConcurrency,
        deviceMemory: profile.deviceMemory,
        language: profile.language,
        languages: profile.languages,
        webdriver: false
    };
    const navPrototype = self.WorkerNavigator?.prototype ?? Object.getPrototypeOf(nav);
    for (const [key, value] of Object.entries(navValues)) {
        defineGetter(navPrototype, key, value);
        defineGetter(nav, key, value);
    }
    const brands = Array.isArray(profile.uaBrands) ? profile.uaBrands : null;
    const fullVersionList = Array.isArray(profile.uaFullVersionList) ? profile.uaFullVersionList : [];
    const userAgentData = brands ? Object.freeze({
        brands: Object.freeze(brands.map(value => Object.freeze({ ...value }))),
        mobile: false,
        platform: profile.uaPlatform ?? "Windows",
        async getHighEntropyValues(hints = []) {
            const highEntropy = {
                architecture: profile.uaArchitecture ?? "x86",
                bitness: profile.uaBitness ?? "64",
                model: "",
                platformVersion: profile.uaPlatformVersion ?? "15.0.0",
                uaFullVersion: profile.fullVersion ?? `${profile.version}.0.0.0`,
                fullVersionList: fullVersionList.map(value => ({ ...value })),
                wow64: false
            };
            const result = { brands: brands.map(value => ({ ...value })), mobile: false, platform: profile.uaPlatform ?? "Windows" };
            for (const hint of hints) if (Object.hasOwn(highEntropy, hint)) result[hint] = highEntropy[hint];
            return result;
        },
        toJSON() { return { brands: brands.map(value => ({ ...value })), mobile: false, platform: profile.uaPlatform ?? "Windows" }; }
    }) : undefined;
    if (userAgentData) {
        defineGetter(navPrototype, "userAgentData", userAgentData);
    } else {
        try {
            const descriptor = Object.getOwnPropertyDescriptor(navPrototype, "userAgentData");
            if (descriptor?.configurable) delete navPrototype.userAgentData;
        } catch {}
    }
    const navOverrides = { ...navValues, userAgentData, gpu: undefined };
    const boundNavigatorMethods = new Map();
    const navigatorProxy = new Proxy(nav, {
        get(target, property) {
            if (Object.hasOwn(navOverrides, property)) return navOverrides[property];
            const value = Reflect.get(target, property, target);
            if (typeof value !== "function") return value;
            if (!boundNavigatorMethods.has(property)) boundNavigatorMethods.set(property, value.bind(target));
            return boundNavigatorMethods.get(property);
        },
        has(target, property) {
            if (property === "userAgentData" && !userAgentData) return false;
            return Reflect.has(target, property);
        }
    });
    try { Object.defineProperty(self, "navigator", { configurable: true, get: () => navigatorProxy }); } catch {}
    if (userAgentData) defineGetter(nav, "userAgentData", userAgentData);
    defineGetter(navPrototype, "gpu", undefined);
    defineGetter(nav, "gpu", undefined);

    // Workers do not normally expose RTCPeerConnection, but explicitly shadow
    // the standard and prefixed names wherever the worker global permits it.
    for (const key of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
        try {
            Object.defineProperty(self, key, { configurable: false, enumerable: false, writable: false, value: undefined });
        } catch {
            try { self[key] = undefined; } catch {}
        }
    }

    const seed = Number(profile.seed) >>> 0 || 1;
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
    const functionPrototype = self.Function?.prototype;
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
    // Workers have no DOM, but OffscreenCanvas and worker FontFace APIs can
    // still expose host font metrics. Reuse the same font-family policy here.
    try {
        if (typeof fontFingerprintInstaller === "function") {
            fontFingerprintInstaller(self, profile, proxyMethod);
        }
    } catch {}
    if (functionPrototype && nativeFunctionToString) {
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
    const hash = index => {
        let value = Math.imul(seed ^ index, 0x45d9f3b) >>> 0;
        value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
        return (value ^ (value >>> 16)) >>> 0;
    };
    let canvasContext = self.OffscreenCanvasRenderingContext2D?.prototype;
    if (!canvasContext && self.OffscreenCanvas) {
        try { canvasContext = Object.getPrototypeOf(new self.OffscreenCanvas(1, 1).getContext("2d")); } catch {}
    }
    const nativeGetImageData = canvasContext?.getImageData;
    const nativePutImageData = canvasContext?.putImageData;
    if (nativeGetImageData) {
        canvasContext.getImageData = proxyMethod(nativeGetImageData, (target, thisArg, args) => {
            const image = Reflect.apply(target, thisArg, args);
            const sx = Number(args[0]) || 0;
            const sy = Number(args[1]) || 0;
            const sw = Number(args[2]) || 0;
            const sh = Number(args[3]) || 0;
            return addCanvasNoise(image, sx + (sw < 0 ? sw : 0), sy + (sh < 0 ? sh : 0));
        });
    }
    if (canvasContext?.measureText) {
        const nativeMeasureText = canvasContext.measureText;
        canvasContext.measureText = proxyMethod(nativeMeasureText, (target, thisArg, args) => {
            const metrics = Reflect.apply(target, thisArg, args);
            let textHash = 0;
            const key = `${thisArg.font}|${String(args[0] ?? "")}`;
            for (let index = 0; index < key.length; index++) textHash = Math.imul(textHash ^ key.charCodeAt(index), 16777619) >>> 0;
            const delta = 0.25 + (hash(textHash) % 50) / 100;
            return new Proxy(metrics, {
                get(targetMetrics, property) {
                    const value = Reflect.get(targetMetrics, property, targetMetrics);
                    return typeof value === "number" && /width|height|baseline|boundingbox/i.test(String(property)) ? value + delta : value;
                }
            });
        });
    }
    const offscreenPrototype = self.OffscreenCanvas?.prototype;
    const makeNoisyOffscreenCopy = source => {
        if (!source?.width || !source?.height || !nativeGetImageData || !nativePutImageData) return null;
        const temporary = new self.OffscreenCanvas(source.width, source.height);
        const context = temporary.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        context.drawImage(source, 0, 0);
        const image = nativeGetImageData.call(context, 0, 0, source.width, source.height);
        perturbCanvasPixels(image.data, source.width, source.height, 0, 0);
        nativePutImageData.call(context, image, 0, 0);
        return temporary;
    };
    const nativeConvertToBlob = offscreenPrototype?.convertToBlob;
    if (nativeConvertToBlob) {
        offscreenPrototype.convertToBlob = proxyMethod(nativeConvertToBlob, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyOffscreenCopy(thisArg);
                if (temporary) return Reflect.apply(target, temporary, args);
            } catch {}
            return Reflect.apply(target, thisArg, args);
        });
    }
    const nativeTransferToImageBitmap = offscreenPrototype?.transferToImageBitmap;
    if (nativeTransferToImageBitmap) {
        offscreenPrototype.transferToImageBitmap = proxyMethod(nativeTransferToImageBitmap, (target, thisArg, args) => {
            try {
                const temporary = makeNoisyOffscreenCopy(thisArg);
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
    const patchWebGL = (prototype, isWebGL2) => {
        if (!prototype?.getParameter) return;
        const originalGetParameter = prototype.getParameter;
        const values = profile.webgl ?? {};
        const masked = new Map([
            [0x1f00, "WebKit"], [0x1f01, "WebKit WebGL"],
            [0x1f02, isWebGL2 ? "WebGL 2.0 (OpenGL ES 3.0 Chromium)" : "WebGL 1.0 (OpenGL ES 2.0 Chromium)"],
            [0x8b8c, isWebGL2 ? "WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)" : "WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)"],
            [0x0d33, values.maxTextureSize], [0x851c, values.maxCubeMapTextureSize],
            [0x84e8, values.maxRenderbufferSize], [0x8b4d, values.maxCombinedTextureUnits],
            [0x8872, values.maxTextureUnits], [0x8b4c, values.maxVertexTextureUnits],
            [0x8869, values.maxVertexAttribs], [0x8dfb, values.maxVaryingVectors],
            [0x8dfd, values.maxVertexUniformVectors], [0x8df4, values.maxFragmentUniformVectors]
        ]);
        if (isWebGL2) masked.set(0x8d57, values.maxSamples);
        prototype.getParameter = proxyMethod(originalGetParameter, (target, thisArg, args) => {
            const parameter = args[0];
            if (masked.has(parameter)) return masked.get(parameter);
            if (parameter === 0x9245) return profile.webglVendor ?? "Google Inc. (Google)";
            if (parameter === 0x9246) return profile.renderer;
            if (parameter === 0x0d3a) return new Int32Array([values.maxTextureSize, values.maxTextureSize]);
            if (parameter === 0x0d3b || parameter === 0x846d) return new Float32Array([1, 1]);
            return Reflect.apply(target, thisArg, args);
        });
        if (prototype.getExtension) {
            const original = prototype.getExtension;
            prototype.getExtension = proxyMethod(original, (target, thisArg, args) =>
                String(args[0]).toLowerCase() === "webgl_debug_renderer_info" ? null : Reflect.apply(target, thisArg, args));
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
                if ((pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray)
                    && format === 0x1908 && pixelType === 0x1401) {
                    const count = Math.min(width * height, Math.floor((pixels.length - baseOffset) / 4));
                    for (let pixel = 0; pixel < count; pixel++) {
                        const noise = pixelNoiseHash(pixel % width, Math.floor(pixel / width));
                        if ((noise & 63) === 0) {
                            const index = baseOffset + pixel * 4;
                            pixels[index] = Math.max(0, Math.min(255, pixels[index] + ((noise & 0x200) ? 1 : -1)));
                        }
                    }
                }
                return result;
            });
        }
    };
    patchWebGL(self.WebGLRenderingContext?.prototype, false);
    patchWebGL(self.WebGL2RenderingContext?.prototype, true);
    const audioPrototype = self.AudioBuffer?.prototype;
    if (audioPrototype?.getChannelData) {
        const original = audioPrototype.getChannelData;
        const altered = new WeakSet();
        audioPrototype.getChannelData = proxyMethod(original, (target, thisArg, args) => {
            const channel = args[0];
            const data = Reflect.apply(target, thisArg, args);
            if (!altered.has(data)) {
                for (let index = 0; index < data.length; index += 997) data[index] += ((hash(index + channel) % 3) - 1) * 1e-7;
                altered.add(data);
            }
            return data;
        });
    }

    try {
        const nativeDateTimeFormat = Intl.DateTimeFormat;
        const timeZone = profile.timeZone || "America/Los_Angeles";
        for (const name of ["DateTimeFormat", "NumberFormat", "Collator", "RelativeTimeFormat", "PluralRules", "ListFormat", "DisplayNames", "Segmenter"]) {
            const Native = Intl[name];
            if (typeof Native !== "function") continue;
            let proxy;
            proxy = new Proxy(Native, {
                construct(target, args, newTarget) {
                    if (args[0] == null) args[0] = profile.language;
                    if (name === "DateTimeFormat") args[1] = { timeZone, ...(args[1] ?? {}) };
                    return Reflect.construct(target, args, newTarget === proxy ? target : newTarget);
                },
                apply(target, _thisArg, args) {
                    if (args[0] == null) args[0] = profile.language;
                    if (name === "DateTimeFormat") args[1] = { timeZone, ...(args[1] ?? {}) };
                    return Reflect.construct(target, args, target);
                }
            });
            Object.defineProperty(Intl, name, { configurable: true, writable: true, value: proxy });
        }
        const zonedParts = new nativeDateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
        Date.prototype.getTimezoneOffset = function() {
            const timestamp = this.getTime();
            if (!Number.isFinite(timestamp)) return NaN;
            const parts = Object.fromEntries(zonedParts.formatToParts(this).map(part => [part.type, part.value]));
            const localAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
            return Math.round((timestamp - localAsUtc) / 60000);
        };
    } catch {}
}
let currentTransport = {
    wisp: "",
    kind: "libcurl"
};
const resolveTransport = (config) => {
    const kind = transportModules[config.kind]
        ? config.kind
        : "libcurl";
    switch (kind) {
        default:
            return {
                path: transportModules[kind],
                kind,
                endpoint: (() => {
                    const endpoint = new URL(config.wisp || defaultWispUrl());
                    if (getSettings().stealthMode) endpoint.pathname = endpoint.pathname.replace(/wisp\/?$/i, "stealth/");
                    return endpoint.href;
                })()
            };
    }
};
const buildTransport = async (config) => {
    const { path, kind, endpoint } = resolveTransport(config);
    const module = (await import(/* @vite-ignore */ path));
    switch (kind) {
        default: {
            return new module.default({ wisp: endpoint });
        }
    }
};
const keepAliveIntervalMs = 15000; // super duper jank hopefully scramjet fixes
const clearLegacyProxyStorage = async () => {
    const generation = storageCleanupGeneration;
    const mayContinue = () => !websiteInfoSaving && generation === storageCleanupGeneration;
    if (!mayContinue()) return;

    try {
        for (let index = localStorage.length - 1; index >= 0; index--) {
            if (!mayContinue()) return;
            const key = localStorage.key(index);
            if (key !== SETTINGS_KEY) localStorage.removeItem(key);
        }
    } catch {}
    try {
        sessionStorage.clear();
    } catch {}

    if (!mayContinue()) return;
    clearOriginCookies();

    if ("caches" in window) {
        try {
            const names = await caches.keys();
            for (const key of names) {
                if (!mayContinue()) return;
                await caches.delete(key);
            }
        } catch {}
    }

    if (!mayContinue()) return;
    await deleteOriginDatabases(mayContinue);
};
const clearOriginCookies = () => {
    for (const item of document.cookie.split(";")) {
        const name = item.split("=", 1)[0].trim();
        if (!name) continue;
        for (const path of ["/", location.pathname, location.pathname.slice(0, location.pathname.lastIndexOf("/")) || "/"]) {
            document.cookie = `${name}=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}; SameSite=Lax`;
        }
    }
};
const deleteOriginDatabases = async (mayContinue = () => true) => {
    if (!window.indexedDB?.databases) return;
    try {
        const databases = await indexedDB.databases();
        for (const database of databases) {
            if (!database.name || !mayContinue()) return;
            // Scramjet holds this database open for its cookie jar. The boot
            // path clears and persists an empty jar whenever saving is off.
            if (database.name === "__scramjet_controller") continue;
            await new Promise((resolve) => {
                const request = indexedDB.deleteDatabase(database.name);
                request.onsuccess = request.onerror = () => resolve();
                // Site database connections close on versionchange. Wait for
                // the delete request itself so a blocked delete is not treated
                // as if the stored data were already gone.
            });
        }
    } catch {}
};
const startupCleanup = clearLegacyProxyStorage();
const clearStoredWebsiteInfo = async (generation) => {
    const mayContinue = () => !websiteInfoSaving && generation === storageCleanupGeneration;
    try {
        for (let index = localStorage.length - 1; index >= 0; index--) {
            if (!mayContinue()) return;
            const key = localStorage.key(index);
            if (key !== SETTINGS_KEY) localStorage.removeItem(key);
        }
    } catch {}
    if (!mayContinue()) return;
    try {
        sessionStorage.clear();
    } catch {}

    clearOriginCookies();
    try {
        controller?.cookieJar?.clear();
        await cookiePersistence?.persist?.();
    } catch {}

    if (!mayContinue()) return;
    try {
        const names = await caches.keys();
        for (const name of names) {
            if (!mayContinue()) return;
            await caches.delete(name);
        }
    } catch {}
    if (mayContinue()) await deleteOriginDatabases(mayContinue);
};
const applyCookiePersistence = (enabled) => {
    if (!controller || !cookiePersistence) return;
    controller.persistCookies = enabled ? cookiePersistence.persist : async () => {};
    if (cookiePersistence.propagate) {
        controller.propagateCookieSync = enabled ? cookiePersistence.propagate : async () => {};
    }
};
const siteStoragePrefix = (origin) => `onix:site:${encodeURIComponent(origin)}:`;
const windowStoragePrefix = (windowId) => `window:${encodeURIComponent(windowId)}:`;
const siteKeyParts = (key) => {
    const match = /^(onix:site:[^:]+:)(.*)$/.exec(String(key ?? ""));
    return match ? { originPrefix: match[1], remainder: match[2] } : null;
};
const transformPartitionKey = (key, sourceWindowId, targetWindowId) => {
    const parts = siteKeyParts(key);
    if (!parts) return null;
    const sourcePrefix = sourceWindowId == null ? "" : windowStoragePrefix(sourceWindowId);
    if (sourceWindowId == null) {
        if (parts.remainder.startsWith("window:")) return null;
    } else if (!parts.remainder.startsWith(sourcePrefix)) {
        return null;
    }
    const unscoped = sourceWindowId == null
        ? parts.remainder
        : parts.remainder.slice(sourcePrefix.length);
    return parts.originPrefix + (targetWindowId == null ? "" : windowStoragePrefix(targetWindowId)) + unscoped;
};

const createWindowCookieJar = () => {
    const CookieJar = window.$scramjet?.CookieJar;
    if (typeof CookieJar !== "function") return null;
    return new CookieJar();
};
const getPrivateCookieJar = (windowId) => {
    const key = String(windowId);
    let jar = windowCookieJars.get(key);
    if (!jar) {
        jar = createWindowCookieJar();
        if (!jar) throw new Error("Scramjet CookieJar is unavailable; cannot create an isolated window cookie store.");
        windowCookieJars.set(key, jar);
    }
    return jar;
};
const getCookieJarForWindow = (windowId) => websiteInfoSaving ? controller?.cookieJar : getPrivateCookieJar(windowId);
const encodeDataScript = (source) => {
    const bytes = new TextEncoder().encode(source);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `data:text/javascript;charset=utf-8;base64,${btoa(binary)}`;
};
const rewriteCookieBootstrap = (scriptUrl, windowId) => {
    const prefix = "data:text/javascript;charset=utf-8;base64,";
    if (typeof scriptUrl !== "string" || !scriptUrl.startsWith(prefix)) return scriptUrl;
    try {
        const binary = atob(scriptUrl.slice(prefix.length));
        const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
        const source = new TextDecoder().decode(bytes);
        if (!/\bcookies\s*:/.test(source)) return scriptUrl;
        const cookieJar = getCookieJarForWindow(windowId);
        const dump = cookieJar?.dump?.() ?? "{}";
        const rewritten = source.replace(/\bcookies\s*:\s*("(?:\\.|[^"\\])*")/, `cookies:${JSON.stringify(dump)}`);
        return rewritten === source ? scriptUrl : encodeDataScript(rewritten);
    } catch (error) {
        console.warn("[Onix] Could not scope Scramjet's initial cookie snapshot:", error);
        return scriptUrl;
    }
};
const bindScramjetClientCookieJar = (client, windowId, cookieJar) => {
    if (!client?.context || !client?.init || !cookieJar) return;
    client.context.cookieJar = cookieJar;

    if (!clientCookieSenders.has(client) && typeof client.init.sendSetCookie === "function") {
        clientCookieSenders.set(client, client.init.sendSetCookie);
    }
    const originalSendSetCookie = clientCookieSenders.get(client);
    if (websiteInfoSaving) {
        if (originalSendSetCookie) client.init.sendSetCookie = originalSendSetCookie;
    } else {
        // Scramjet's page-side document.cookie setter normally RPCs into the
        // controller's single global CookieJar. In fork mode that would leak
        // cookies across Onix windows, so keep the update inside this window's
        // shared CookieJar instead of forwarding it to the controller.
        client.init.sendSetCookie = async entries => {
            for (const entry of entries ?? []) {
                if (typeof entry?.cookie !== "string" || !entry.url) continue;
                try {
                    cookieJar.setCookies(entry.cookie, entry.url instanceof URL ? entry.url : new URL(entry.url));
                } catch {}
            }
        };
    }

    if (!clientSubcontextHooks.has(client) && typeof client.init.hookSubcontext === "function") {
        const originalHook = client.init.hookSubcontext;
        clientSubcontextHooks.set(client, originalHook);
        client.init.hookSubcontext = function(childWindow, frameElement) {
            const childClient = originalHook.call(this, childWindow, frameElement);
            bindScramjetClientCookieJar(childClient, windowId, getCookieJarForWindow(windowId));
            return childClient;
        };
    }
};
const bindScramjetClientsInRealmTree = (rootWindow, windowId, cookieJar) => {
    if (!rootWindow || !cookieJar) return;
    const clientSymbol = window.$scramjet?.SCRAMJETCLIENT;
    const visited = new Set();
    const visit = realm => {
        if (!realm || visited.has(realm)) return;
        visited.add(realm);
        try {
            const client = clientSymbol && (realm[clientSymbol] ?? realm.document?.[clientSymbol]);
            if (client) bindScramjetClientCookieJar(client, windowId, cookieJar);
        } catch {}
        try {
            const frames = realm.frames;
            const length = Number(frames?.length) || 0;
            for (let index = 0; index < length; index++) {
                try { visit(frames[index]); } catch {}
            }
        } catch {}
    };
    visit(rootWindow);
};
const bindFrameCookieJar = (frame, windowId) => {
    if (!frame?.fetchHandler?.context) return;
    const key = String(windowId);
    frameWindowIds.set(frame, key);
    let set = framesByWindow.get(key);
    if (!set) framesByWindow.set(key, set = new Set());

    const cookieJar = getCookieJarForWindow(key);
    if (cookieJar) frame.fetchHandler.context.cookieJar = cookieJar;

    if (!frameCookieSenders.has(frame)) {
        frameCookieSenders.set(frame, frame.fetchHandler.sendSetCookie);
    }
    frame.fetchHandler.sendSetCookie = websiteInfoSaving
        ? frameCookieSenders.get(frame)
        : async () => {};

    const injectionInterface = frame.fetchHandler.context.interface;
    if (injectionInterface && !frameCookieBootstrapHooks.has(frame)
        && typeof injectionInterface.getInjectScripts === "function") {
        const original = injectionInterface.getInjectScripts;
        injectionInterface.getInjectScripts = function(meta, root, htmlcontext, script, ...rest) {
            const scopedScript = typeof script === "function"
                ? (url, ...args) => script(rewriteCookieBootstrap(url, key), ...args)
                : script;
            return original.call(this, meta, root, htmlcontext, scopedScript, ...rest);
        };
        frameCookieBootstrapHooks.add(frame);
    }
    set.add(frame);

    // A page-side client has a separate CookieJar created by Scramjet's
    // controller.inject bootstrap. Bind it (and nested same-origin clients) to
    // this window's jar, including its document.cookie write path.
    try {
        bindScramjetClientsInRealmTree(frame.element?.contentWindow, key, cookieJar);
    } catch {}
};
const rebindWindowCookieJars = (windowIds) => {
    for (const windowId of windowIds) {
        const frames = framesByWindow.get(String(windowId));
        if (!frames) continue;
        for (const frame of frames) bindFrameCookieJar(frame, windowId);
    }
};
const idbRequestResult = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
});
const idbTransactionDone = (transaction) => new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
});
const openSiteDatabase = (name, version, onUpgrade) => new Promise((resolve, reject) => {
    const request = version == null ? indexedDB.open(name) : indexedDB.open(name, version);
    request.onupgradeneeded = event => {
        try { onUpgrade?.(request.result, event.oldVersion, request.transaction); }
        catch (error) { try { request.transaction?.abort(); } catch {} reject(error); }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(`Could not open IndexedDB database ${name}`));
    request.onblocked = () => console.warn(`[Onix] IndexedDB open for ${name} is blocked by another connection.`);
});
const deleteSiteDatabase = (name) => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Could not delete IndexedDB database ${name}`));
    request.onblocked = () => console.warn(`[Onix] IndexedDB deletion for ${name} is waiting for an open connection.`);
});
const readDatabaseSchema = (database) => Array.from(database.objectStoreNames, name => {
    const transaction = database.transaction(name, "readonly");
    const store = transaction.objectStore(name);
    return {
        name,
        keyPath: store.keyPath,
        autoIncrement: store.autoIncrement,
        indexes: Array.from(store.indexNames, indexName => {
            const index = store.index(indexName);
            return { name: index.name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
        })
    };
});
const createStoresFromSchema = (database, schema, upgradeTransaction) => {
    for (const definition of schema) {
        const store = database.objectStoreNames.contains(definition.name)
            ? upgradeTransaction?.objectStore(definition.name)
            : database.createObjectStore(definition.name, {
                keyPath: definition.keyPath,
                autoIncrement: definition.autoIncrement
            });
        if (!store) continue;
        for (const index of definition.indexes) {
            if (store.indexNames.contains(index.name)) continue;
            store.createIndex(index.name, index.keyPath, {
                unique: index.unique,
                multiEntry: index.multiEntry
            });
        }
    }
};
const mergeIndexedDatabase = async (sourceName, targetName) => {
    if (sourceName === targetName || !window.indexedDB?.databases) return;
    let sourceDatabase;
    let targetDatabase;
    try {
        sourceDatabase = await openSiteDatabase(sourceName);
        const sourceVersion = sourceDatabase.version;
        const schema = readDatabaseSchema(sourceDatabase);
        const info = (await indexedDB.databases()).find(database => database.name === targetName);
        if (!info) {
            targetDatabase = await openSiteDatabase(targetName, Math.max(1, sourceVersion), (database, _oldVersion, transaction) => createStoresFromSchema(database, schema, transaction));
        } else {
            targetDatabase = await openSiteDatabase(targetName);
            const missingSchema = schema.filter(definition => {
                if (!targetDatabase.objectStoreNames.contains(definition.name)) return true;
                const store = targetDatabase.transaction(definition.name, "readonly").objectStore(definition.name);
                return definition.indexes.some(index => !store.indexNames.contains(index.name));
            });
            if (missingSchema.length) {
                const nextVersion = Math.max(targetDatabase.version + 1, sourceVersion);
                targetDatabase.close();
                targetDatabase = await openSiteDatabase(targetName, nextVersion, (database, _oldVersion, transaction) => createStoresFromSchema(database, missingSchema, transaction));
            }
        }

        for (const definition of schema) {
            if (!targetDatabase.objectStoreNames.contains(definition.name)) continue;
            const sourceTransaction = sourceDatabase.transaction(definition.name, "readonly");
            const sourceStore = sourceTransaction.objectStore(definition.name);
            const valuesRequest = sourceStore.getAll();
            const keysRequest = sourceStore.getAllKeys();
            const [values, keys] = await Promise.all([idbRequestResult(valuesRequest), idbRequestResult(keysRequest)]);
            const targetTransaction = targetDatabase.transaction(definition.name, "readwrite");
            const done = idbTransactionDone(targetTransaction);
            const targetStore = targetTransaction.objectStore(definition.name);
            for (let index = 0; index < values.length; index++) {
                if (definition.keyPath == null) targetStore.put(values[index], keys[index]);
                else targetStore.put(values[index]);
            }
            await done;
        }
    } catch (error) {
        console.warn(`[Onix] Could not copy IndexedDB ${sourceName} to ${targetName}:`, error);
    } finally {
        try { sourceDatabase?.close(); } catch {}
        try { targetDatabase?.close(); } catch {}
    }
};
// Copy every IndexedDB database belonging to one window partition into the
// corresponding database in another partition. The destination partition is
// cleared before this runs, so mergeIndexedDatabase's upsert behavior gives us
// a faithful fork without needing a second, subtly different schema copier.
const copyPartitionedDatabases = async (sourceWindowId, targetWindowId) => {
    if (!window.indexedDB?.databases) return;

    let databaseNames;
    try {
        databaseNames = (await indexedDB.databases())
            .map(database => database.name)
            .filter(name => typeof name === "string" && name.length > 0);
    } catch (error) {
        console.warn("[Onix] Could not enumerate IndexedDB databases while forking website info:", error);
        return;
    }

    for (const sourceName of databaseNames) {
        const targetName = transformPartitionKey(sourceName, sourceWindowId, targetWindowId);
        if (targetName == null || targetName === sourceName) continue;
        await mergeIndexedDatabase(sourceName, targetName);
    }
};

const snapshotPartitionedLocalStorage = (windowId) => {
    const snapshot = new Map();
    for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (transformPartitionKey(key, windowId, windowId) != null) {
            snapshot.set(key, localStorage.getItem(key));
        }
    }
    return snapshot;
};
const mergePartitionedLocalStorage = (sourceWindowId, targetWindowId) => {
    const key = String(sourceWindowId);
    const baseline = windowLocalStorageBaselines.get(key) ?? new Map();
    const current = snapshotPartitionedLocalStorage(sourceWindowId);
    const changedKeys = new Set([...baseline.keys(), ...current.keys()]);
    for (const sourceKey of changedKeys) {
        const before = baseline.has(sourceKey) ? baseline.get(sourceKey) : undefined;
        const after = current.has(sourceKey) ? current.get(sourceKey) : undefined;
        if (before === after && baseline.has(sourceKey) === current.has(sourceKey)) continue;
        const targetKey = transformPartitionKey(sourceKey, sourceWindowId, targetWindowId);
        if (targetKey == null) continue;
        if (current.has(sourceKey)) localStorage.setItem(targetKey, after);
        else localStorage.removeItem(targetKey);
    }
    // Only the source baseline advances. The target keeps its own fork baseline,
    // so a later merge of that target includes changes merged into it as well.
    windowLocalStorageBaselines.set(key, current);
};

const copyPartitionedLocalStorage = (sourceWindowId, targetWindowId) => {
    for (let index = 0; index < localStorage.length; index++) {
        const sourceKey = localStorage.key(index);
        const targetKey = transformPartitionKey(sourceKey, sourceWindowId, targetWindowId);
        if (targetKey == null) continue;
        try {
            const value = localStorage.getItem(sourceKey);
            if (value != null) localStorage.setItem(targetKey, value);
        } catch (error) {
            console.warn(`[Onix] Could not fork localStorage key ${sourceKey}:`, error);
        }
    }
};
const copyPartitionedSessionStorage = (sourceWindowId, targetWindowId) => {
    for (let index = 0; index < sessionStorage.length; index++) {
        const sourceKey = sessionStorage.key(index);
        const targetKey = transformPartitionKey(sourceKey, sourceWindowId, targetWindowId);
        if (targetKey == null) continue;
        try {
            const value = sessionStorage.getItem(sourceKey);
            if (value != null) sessionStorage.setItem(targetKey, value);
        } catch (error) {
            console.warn(`[Onix] Could not fork sessionStorage key ${sourceKey}:`, error);
        }
    }
};
const copyPartitionedCaches = async (sourceWindowId, targetWindowId) => {
    if (!window.caches) return;
    let names = [];
    try { names = await caches.keys(); }
    catch (error) { console.warn("[Onix] Could not enumerate CacheStorage while forking:", error); return; }
    for (const sourceName of names) {
        const targetName = transformPartitionKey(sourceName, sourceWindowId, targetWindowId);
        if (targetName == null) continue;
        try {
            const sourceCache = await caches.open(sourceName);
            const targetCache = await caches.open(targetName);
            for (const request of await sourceCache.keys()) {
                try {
                    const response = await sourceCache.match(request);
                    if (response) await targetCache.put(request.clone(), response.clone());
                } catch (error) {
                    console.warn(`[Onix] Could not fork cache entry ${request.url}:`, error);
                }
            }
        } catch (error) {
            console.warn(`[Onix] Could not fork CacheStorage cache ${sourceName}:`, error);
        }
    }
};

const requestStorageKey = request => JSON.stringify({
    url: request.url,
    method: request.method,
    headers: [...request.headers.entries()].sort(([a], [b]) => a.localeCompare(b)),
});
const compactFingerprint = value => {
    let first = 2166136261;
    let second = 0x9e3779b9;
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        first = Math.imul(first ^ code, 16777619) >>> 0;
        second = Math.imul(second ^ (code + index), 0x85ebca6b) >>> 0;
    }
    return `${value.length}:${first}:${second}`;
};
const cacheResponseFingerprint = async response => {
    const headers = [...response.headers.entries()].sort(([a], [b]) => a.localeCompare(b));
    let bytes;
    try { bytes = new Uint8Array(await response.clone().arrayBuffer()); }
    catch {
        // Opaque responses do not expose their body to script. Still snapshot
        // their visible metadata so a fork can preserve them without aborting
        // the whole cache inventory.
        return JSON.stringify([response.type, response.status, response.statusText, headers, "body-unreadable"]);
    }
    let first = 2166136261;
    let second = 0x9e3779b9;
    for (let index = 0; index < bytes.length; index++) {
        const value = bytes[index];
        first = Math.imul(first ^ value, 16777619) >>> 0;
        second = Math.imul(second ^ (value + index), 0x85ebca6b) >>> 0;
    }
    return JSON.stringify([response.type, response.status, response.statusText, headers, bytes.length, first, second]);
};
const snapshotPartitionedCaches = async windowId => {
    const snapshot = new Map();
    if (!window.caches) return snapshot;
    for (const name of await caches.keys()) {
        if (transformPartitionKey(name, windowId, windowId) == null) continue;
        const cache = await caches.open(name);
        const entries = new Map();
        for (const request of await cache.keys()) {
            try {
                const response = await cache.match(request);
                if (!response) continue;
                entries.set(requestStorageKey(request), {
                    request: request.clone(),
                    fingerprint: await cacheResponseFingerprint(response),
                });
            } catch (error) {
                console.warn(`[Onix] Could not snapshot cache entry ${request.url}:`, error);
            }
        }
        snapshot.set(name, entries);
    }
    return snapshot;
};
const mergePartitionedCaches = async (sourceWindowId, targetWindowId) => {
    if (!window.caches) return;
    const sourceKey = String(sourceWindowId);
    const baseline = windowCacheBaselines.get(sourceKey) ?? new Map();
    const current = await snapshotPartitionedCaches(sourceWindowId);
    const names = new Set([...baseline.keys(), ...current.keys()]);

    for (const sourceName of names) {
        const targetName = transformPartitionKey(sourceName, sourceWindowId, targetWindowId);
        if (targetName == null) continue;
        const beforeEntries = baseline.get(sourceName) ?? new Map();
        const afterEntries = current.get(sourceName) ?? new Map();
        const sourceCache = current.has(sourceName) ? await caches.open(sourceName) : null;
        let targetCache = null;

        for (const requestKey of new Set([...beforeEntries.keys(), ...afterEntries.keys()])) {
            const before = beforeEntries.get(requestKey);
            const after = afterEntries.get(requestKey);
            if (before?.fingerprint === after?.fingerprint) continue;

            if (after && sourceCache) {
                const response = await sourceCache.match(after.request);
                if (response) {
                    targetCache ??= await caches.open(targetName);
                    await targetCache.put(after.request.clone(), response.clone());
                }
            } else if (before && await caches.has(targetName)) {
                targetCache ??= await caches.open(targetName);
                await targetCache.delete(before.request);
            }
        }

        if (targetCache && (await targetCache.keys()).length === 0) {
            await caches.delete(targetName);
        }
    }
    windowCacheBaselines.set(sourceKey, current);
};

const stableStoredValue = async (value, seen = new Map()) => {
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isNaN(value) ? { $number: "NaN" } : value;
    if (typeof value === "undefined") return { $type: "undefined" };
    if (typeof value === "bigint") return { $bigint: String(value) };
    if (typeof value === "function" || typeof value === "symbol") return { $type: typeof value };
    if (value instanceof Date) return { $date: Number.isFinite(value.getTime()) ? value.toISOString() : "invalid" };
    if (typeof Blob === "function" && value instanceof Blob) {
        const bytes = new Uint8Array(await value.arrayBuffer());
        return { $blob: value.type, size: value.size, bytes: Array.from(bytes), name: value.name ?? null, lastModified: value.lastModified ?? null };
    }
    if (value instanceof ArrayBuffer) return { $arrayBuffer: Array.from(new Uint8Array(value)) };
    if (ArrayBuffer.isView(value)) return { $view: value.constructor?.name ?? "View", bytes: Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
    if (value instanceof RegExp) return { $regexp: value.source, flags: value.flags };
    if (seen.has(value)) return { $circular: seen.get(value) };
    const id = seen.size + 1;
    seen.set(value, id);
    if (Array.isArray(value)) return { $array: await Promise.all(value.map(item => stableStoredValue(item, seen))) };
    if (value instanceof Map) {
        const entries = [];
        for (const [key, item] of value) entries.push([await stableStoredValue(key, seen), await stableStoredValue(item, seen)]);
        entries.sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])));
        return { $map: entries };
    }
    if (value instanceof Set) {
        const entries = [];
        for (const item of value) entries.push(await stableStoredValue(item, seen));
        entries.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        return { $set: entries };
    }
    const entries = [];
    for (const key of Object.keys(value).sort()) {
        try { entries.push([key, await stableStoredValue(value[key], seen)]); } catch {}
    }
    return { $object: value.constructor?.name ?? "Object", entries };
};
const storedValueFingerprint = async value => compactFingerprint(JSON.stringify(await stableStoredValue(value)));
const storedKeyFingerprint = async value => compactFingerprint(JSON.stringify(await stableStoredValue(value)));
const snapshotPartitionedDatabases = async windowId => {
    const snapshot = new Map();
    if (!window.indexedDB?.databases) return snapshot;
    const names = (await indexedDB.databases()).map(info => info.name).filter(Boolean);
    for (const name of names) {
        if (transformPartitionKey(name, windowId, windowId) == null) continue;
        let database;
        try {
            database = await openSiteDatabase(name);
            const schema = readDatabaseSchema(database);
            const stores = new Map();
            for (const definition of schema) {
                const transaction = database.transaction(definition.name, "readonly");
                const store = transaction.objectStore(definition.name);
                const [keys, values] = await Promise.all([
                    idbRequestResult(store.getAllKeys()),
                    idbRequestResult(store.getAll()),
                ]);
                const records = new Map();
                for (let index = 0; index < keys.length; index++) {
                    records.set(await storedKeyFingerprint(keys[index]), {
                        key: keys[index],
                        fingerprint: await storedValueFingerprint(values[index]),
                    });
                }
                stores.set(definition.name, records);
            }
            snapshot.set(name, { version: database.version, schema, stores });
        } catch (error) {
            console.warn(`[Onix] Could not snapshot IndexedDB ${name}:`, error);
        } finally {
            try { database?.close(); } catch {}
        }
    }
    return snapshot;
};
const ensureDatabaseSchema = async (targetName, sourceVersion, schema) => {
    const info = (await indexedDB.databases()).find(database => database.name === targetName);
    if (!info) {
        return openSiteDatabase(targetName, Math.max(1, sourceVersion), (database, _oldVersion, transaction) => createStoresFromSchema(database, schema, transaction));
    }
    let database = await openSiteDatabase(targetName);
    const missingSchema = schema.filter(definition => {
        if (!database.objectStoreNames.contains(definition.name)) return true;
        const store = database.transaction(definition.name, "readonly").objectStore(definition.name);
        return definition.indexes.some(index => !store.indexNames.contains(index.name));
    });
    if (missingSchema.length) {
        const nextVersion = Math.max(database.version + 1, sourceVersion);
        database.close();
        database = await openSiteDatabase(targetName, nextVersion, (_database, _oldVersion, transaction) => createStoresFromSchema(_database, missingSchema, transaction));
    }
    return database;
};
const mergePartitionedDatabases = async (sourceWindowId, targetWindowId) => {
    if (!window.indexedDB?.databases) return;
    const sourceKey = String(sourceWindowId);
    const baseline = windowDatabaseBaselines.get(sourceKey) ?? new Map();
    const current = await snapshotPartitionedDatabases(sourceWindowId);
    const names = new Set([...baseline.keys(), ...current.keys()]);

    for (const sourceName of names) {
        const targetName = transformPartitionKey(sourceName, sourceWindowId, targetWindowId);
        if (targetName == null) continue;
        const beforeDatabase = baseline.get(sourceName);
        const afterDatabase = current.get(sourceName);
        if (!afterDatabase) {
            if (beforeDatabase) {
                try { await deleteSiteDatabase(targetName); }
                catch (error) { console.warn(`[Onix] Could not propagate IndexedDB deletion ${targetName}:`, error); }
            }
            continue;
        }

        let sourceDatabase;
        let targetDatabase;
        try {
            sourceDatabase = await openSiteDatabase(sourceName);
            targetDatabase = await ensureDatabaseSchema(targetName, afterDatabase.version, afterDatabase.schema);
            for (const definition of afterDatabase.schema) {
                if (!targetDatabase.objectStoreNames.contains(definition.name)) continue;
                const beforeRecords = beforeDatabase?.stores.get(definition.name) ?? new Map();
                const afterRecords = afterDatabase.stores.get(definition.name) ?? new Map();
                const changed = new Set([...beforeRecords.keys(), ...afterRecords.keys()]);
                const changedKeys = [...changed].filter(recordKey =>
                    beforeRecords.get(recordKey)?.fingerprint !== afterRecords.get(recordKey)?.fingerprint
                );
                if (!changedKeys.length) continue;

                // Finish all source reads before opening the target write
                // transaction. Awaiting a source request inside a readwrite
                // transaction can let the target transaction auto-commit.
                const sourceRead = sourceDatabase.transaction(definition.name, "readonly");
                const sourceStore = sourceRead.objectStore(definition.name);
                const [sourceKeys, sourceValues] = await Promise.all([
                    idbRequestResult(sourceStore.getAllKeys()),
                    idbRequestResult(sourceStore.getAll()),
                ]);
                const valuesByFingerprint = new Map();
                for (let index = 0; index < sourceKeys.length; index++) {
                    const fingerprint = await storedKeyFingerprint(sourceKeys[index]);
                    if (changedKeys.includes(fingerprint)) valuesByFingerprint.set(fingerprint, sourceValues[index]);
                }

                const targetTransaction = targetDatabase.transaction(definition.name, "readwrite");
                const done = idbTransactionDone(targetTransaction);
                const targetStore = targetTransaction.objectStore(definition.name);
                for (const recordKey of changedKeys) {
                    const after = afterRecords.get(recordKey);
                    const before = beforeRecords.get(recordKey);
                    if (!after) {
                        if (before) targetStore.delete(before.key);
                        continue;
                    }
                    if (!valuesByFingerprint.has(recordKey)) continue;
                    const value = valuesByFingerprint.get(recordKey);
                    if (definition.keyPath == null) targetStore.put(value, after.key);
                    else targetStore.put(value);
                }
                await done;
            }
        } catch (error) {
            console.warn(`[Onix] Could not merge IndexedDB ${sourceName} into ${targetName}:`, error);
        } finally {
            try { sourceDatabase?.close(); } catch {}
            try { targetDatabase?.close(); } catch {}
        }
    }
    windowDatabaseBaselines.set(sourceKey, current);
};

const clearWindowWebsiteInfo = async (windowId, { keepCookieJar = false, keepSessionStorage = false } = {}) => {
    if (!windowId) return;
    const key = String(windowId);
    const matchesWindow = value => {
        const parts = siteKeyParts(value);
        return Boolean(parts && parts.remainder.startsWith(windowStoragePrefix(key)));
    };
    try {
        for (let index = localStorage.length - 1; index >= 0; index--) {
            const name = localStorage.key(index);
            if (matchesWindow(name)) localStorage.removeItem(name);
        }
    } catch {}
    if (!keepSessionStorage) {
        try {
            for (let index = sessionStorage.length - 1; index >= 0; index--) {
                const name = sessionStorage.key(index);
                if (matchesWindow(name)) sessionStorage.removeItem(name);
            }
        } catch {}
    }
    if (window.caches) {
        try {
            for (const name of await caches.keys()) if (matchesWindow(name)) await caches.delete(name);
        } catch {}
    }
    if (window.indexedDB?.databases) {
        try {
            for (const database of await indexedDB.databases()) {
                if (database.name && matchesWindow(database.name)) await deleteSiteDatabase(database.name);
            }
        } catch {}
    }
    if (!keepCookieJar) {
        windowCookieJars.get(key)?.clear?.();
        windowCookieJars.delete(key);
    }
};


const forkWindowWebsiteInfo = async (sourceWindowId, targetWindowId, { preserveTargetSessionStorage = false } = {}) => {
    if (!targetWindowId || sourceWindowId === targetWindowId) return;
    // A fork is a clean snapshot, not a union with whatever happened to be in
    // the destination partition before this operation.
    await clearWindowWebsiteInfo(targetWindowId, { keepSessionStorage: preserveTargetSessionStorage });
    copyPartitionedLocalStorage(sourceWindowId, targetWindowId);
    if (sourceWindowId != null) copyPartitionedSessionStorage(sourceWindowId, targetWindowId);
    await copyPartitionedCaches(sourceWindowId, targetWindowId);
    await copyPartitionedDatabases(sourceWindowId, targetWindowId);
    const sourceJar = sourceWindowId == null ? controller?.cookieJar : getPrivateCookieJar(sourceWindowId);
    const targetJar = getPrivateCookieJar(targetWindowId);
    if (sourceJar && targetJar) targetJar.load(sourceJar.dump());
    const targetKey = String(targetWindowId);
    windowLocalStorageBaselines.set(targetKey, snapshotPartitionedLocalStorage(targetKey));
    windowCookieBaselines.set(targetKey, targetJar?.dump?.() ?? "{}");
    windowCacheBaselines.set(targetKey, await snapshotPartitionedCaches(targetKey));
    windowDatabaseBaselines.set(targetKey, await snapshotPartitionedDatabases(targetKey));
    rebindWindowCookieJars([targetWindowId]);
};
const mergeWindowWebsiteInfo = async (sourceWindowId, targetWindowId = null) => {
    if (!sourceWindowId || sourceWindowId === targetWindowId) return;
    mergePartitionedLocalStorage(sourceWindowId, targetWindowId);
    await mergePartitionedCaches(sourceWindowId, targetWindowId);
    await mergePartitionedDatabases(sourceWindowId, targetWindowId);

    const key = String(sourceWindowId);
    const sourceJar = getPrivateCookieJar(key);
    const targetJar = targetWindowId == null ? controller?.cookieJar : getPrivateCookieJar(targetWindowId);
    if (sourceJar && targetJar) {
        const source = JSON.parse(sourceJar.dump() || "{}");
        const baseline = JSON.parse(windowCookieBaselines.get(key) ?? "{}");
        const target = JSON.parse(targetJar.dump() || "{}");
        for (const cookieId of new Set([...Object.keys(baseline), ...Object.keys(source)])) {
            const before = baseline[cookieId];
            const after = source[cookieId];
            if (JSON.stringify(before) === JSON.stringify(after)) continue;
            if (Object.hasOwn(source, cookieId)) target[cookieId] = after;
            else delete target[cookieId];
        }
        targetJar.load(JSON.stringify(target));
        windowCookieBaselines.set(key, sourceJar.dump());
        if (targetWindowId == null && !websiteInfoSaving) sharedCookieBaseline = targetJar.dump();
    }
    if (targetWindowId != null) rebindWindowCookieJars([targetWindowId]);
};
const registerWindowData = async (windowId) => {
    if (!windowId) return;
    const key = String(windowId);
    knownWindowIds.add(key);
    await engine.init();
    if (!websiteInfoSaving) {
        const jar = getPrivateCookieJar(key);
        if (!windowLocalStorageBaselines.has(key)) windowLocalStorageBaselines.set(key, snapshotPartitionedLocalStorage(key));
        if (!windowCookieBaselines.has(key)) windowCookieBaselines.set(key, jar.dump());
        if (!windowCacheBaselines.has(key)) windowCacheBaselines.set(key, await snapshotPartitionedCaches(key));
        if (!windowDatabaseBaselines.has(key)) windowDatabaseBaselines.set(key, await snapshotPartitionedDatabases(key));
    }
};
const unregisterWindowData = async (windowId) => {
    if (!windowId) return;
    const key = String(windowId);
    knownWindowIds.delete(key);
    stealthProfilesByWindow.delete(key);
    windowLocalStorageBaselines.delete(key);
    windowCookieBaselines.delete(key);
    windowCacheBaselines.delete(key);
    windowDatabaseBaselines.delete(key);
    const frames = framesByWindow.get(key);
    if (frames) {
        for (const frame of frames) {
            try { frameCookieSenders.delete?.(frame); } catch {}
        }
        framesByWindow.delete(key);
    }
    await clearWindowWebsiteInfo(key);
};
const startKeepAlive = () => {
    setInterval(() => {
        navigator.serviceWorker.controller?.postMessage("keepalive");
    }, keepAliveIntervalMs);
};
const boot = async () => {
    if (getSettings().stealthMode) {
        disableWebRTC(window);
        await loadEasyList();
    }
    const [serviceworker] = await Promise.all([
        registerServiceWorker(),
        loadRuntimeScripts()
    ]);
    const api = window.$scramjetController;
    controller = new api.Controller({
        serviceworker,
        transport: await buildTransport({
            ...currentTransport,
            wisp: getSettings().wispServer,
        }),
        config: {
            scramjetPath: "/scram/scramjet.js",
            wasmPath: "/scram/scramjet.wasm",
            injectPath: "/controller/controller.inject.js"
        }
    });
    await controller.wait();
    cookiePersistence = {
        persist: controller.persistCookies.bind(controller),
        propagate: typeof controller.propagateCookieSync === "function"
            ? controller.propagateCookieSync.bind(controller)
            : null,
    };
    websiteInfoSaving = getSettings().saveWebsiteInfo;
    if (!websiteInfoSaving) {
        controller.cookieJar.clear();
        await cookiePersistence.persist();
    }
    applyCookiePersistence(websiteInfoSaving);
    startKeepAlive();
    return controller;
};
const utils = () => {
    return window
        .$scramjetUtils;
};
let localPlugins = null;
const plugins = () => {
    localPlugins ??= {
        ErrorPage: class ErrorPagePlugin extends utils().ManagedPlugin {
            #onError;
            constructor(onError) {
                super("error-page", []);
                this.#onError = onError;
            }
            install(frame) {
                this.tap(frame.hooks.error.request, (context, props) => {
                    const ctx = context;
                    const out = props;
                    if (ctx.error?.name === "AbortError")
                        return;
                    if (!["document", "iframe", "frame"].includes(ctx.rawrequest?.destination ?? ""))
                        return;
                    out.suppressError = true;
                    out.setResponse = {
                        body: errorPage(ctx.error),
                        headers: [
                            ["content-type", "text/html; charset=utf-8"]
                        ],
                        status: 502,
                        statusText: "Bad Gateway"
                    };
                    this.#onError?.(ctx.error);
                });
            }
        },
        HistoryUrl: class HistoryUrlPlugin extends utils().ManagedPlugin {
            constructor() {
                super("history-url", []);
            }
            install(frame) {
                this.tap(frame.hooks.init.post, (context) => {
                    if (!context.isTopLevel)
                        return;
                    const historyConstructor = context.window.History;
                    const history = historyConstructor.prototype;
                    for (const method of [
                        "pushState",
                        "replaceState"
                    ]) {
                        const original = history[method];
                        history[method] = function (data, unused, url) {
                            return original.call(this, data, unused, url ?? context.client.url.href);
                        };
                    }
                });
            }
        },
        Stealth: class StealthPlugin extends utils().ManagedPlugin {
            constructor(profile) { super("stealth-mode", []); this.profile = profile; }
            install(frame) {
                const profile = this.profile;
                if (profile) {
                    this.tap(frame.fetchHandler.hooks.fetch.request, (_context, props) => {
                        props.init.headers = headersForProfile(props.init.headers, profile);
                    });
                    const frameInterface = frame.fetchHandler.context?.interface;

                    // Scramjet's HTML rewriter asks this frame-specific interface
                    // for the parser-blocking scripts prepended to every rewritten
                    // document. Put the fingerprint bootstrap at index 0, before
                    // Scramjet's own client/controller initialization.
                    const originalDocumentScripts = frameInterface?.getInjectScripts;
                    if (typeof originalDocumentScripts === "function") {
                        const earlyFingerprintUrl = createEarlyFingerprintUrl(profile);
                        frameInterface.getInjectScripts = function(meta, root, htmlcontext, script) {
                            const injected = originalDocumentScripts.call(this, meta, root, htmlcontext, script);
                            if (!Array.isArray(injected) || typeof script !== "function") return injected;
                            return [script(earlyFingerprintUrl), ...injected];
                        };
                    } else {
                        console.error("[Onix Stealth] Scramjet getInjectScripts hook unavailable; document-start fingerprint bootstrap was not installed.");
                    }

                    // Workers have a separate bootstrap pipeline; keep their
                    // existing per-profile injection.
                    const originalWorkerScripts = frameInterface?.getWorkerInjectScripts;
                    if (typeof originalWorkerScripts === "function") {
                        const workerStealthUrl = createWorkerStealthUrl(profile);
                        frameInterface.getWorkerInjectScripts = (meta, isModule, script) =>
                            script(workerStealthUrl) + originalWorkerScripts.call(frameInterface, meta, isModule, script);
                    }
                }
                this.tap(frame.hooks.init.post, (context) => {
                    installStealth(context.window, profile);
                });
            }
        },
        ClearSiteStorage: class ClearSiteStoragePlugin extends utils().ManagedPlugin {
            constructor(windowId) {
                super("clear-site-storage", []);
                this.windowId = windowId;
            }
            install(frame) {
                bindFrameCookieJar(frame, this.windowId);
                this.tap(frame.hooks.init.post, (context) => {
                    // Bind the exact client created for this document before
                    // page code can write cookies through document.cookie.
                    bindScramjetClientCookieJar(context.client, this.windowId, getCookieJarForWindow(this.windowId));
                    // Every scripted browsing context needs its own wrappers.
                    // The virtual site origin is context-specific, while the
                    // window ID keeps its storage in the owning Onix window.
                    try {
                        const originPrefix = siteStoragePrefix(context.client.url.origin);
                        const windowPrefix = windowStoragePrefix(this.windowId);
                        const prefix = () => originPrefix + (websiteInfoSaving ? "" : windowPrefix);
                        const storage = context.window.localStorage;
                        const keys = () => {
                            const result = [];
                            for (let index = 0; index < storage.length; index++) {
                                const key = storage.key(index);
                                if (key?.startsWith(prefix())) result.push(key);
                            }
                            return result;
                        };
                        const namespaced = new Proxy(storage, {
                            get(target, property) {
                                if (property === "length") return keys().length;
                                if (property === "key") return (index) => keys()[index]?.slice(prefix().length) ?? null;
                                if (property === "getItem") return (key) => target.getItem(prefix() + key);
                                if (property === "setItem") return (key, value) => target.setItem(prefix() + key, value);
                                if (property === "removeItem") return (key) => target.removeItem(prefix() + key);
                                if (property === "clear") return () => keys().forEach((key) => target.removeItem(key));
                                if (typeof property === "string" && !Reflect.has(target, property)) return target.getItem(prefix() + property);
                                return Reflect.get(target, property, target);
                            },
                            set(target, property, value) {
                                if (typeof property !== "string") return false;
                                target.setItem(prefix() + property, value);
                                return true;
                            },
                            deleteProperty(target, property) {
                                if (typeof property !== "string") return false;
                                target.removeItem(prefix() + property);
                                return true;
                            },
                        });
                        Object.defineProperty(context.window, "localStorage", { configurable: true, value: namespaced });

                        const session = context.window.sessionStorage;
                        const sessionPrefix = `${originPrefix}${windowPrefix}session:`;
                        const sessionKeys = () => {
                            const result = [];
                            for (let index = 0; index < session.length; index++) {
                                const key = session.key(index);
                                if (key?.startsWith(sessionPrefix)) result.push(key);
                            }
                            return result;
                        };
                        const scopedSession = new Proxy(session, {
                            get(target, property) {
                                if (property === "length") return sessionKeys().length;
                                if (property === "key") return (index) => sessionKeys()[index]?.slice(sessionPrefix.length) ?? null;
                                if (property === "getItem") return (key) => target.getItem(sessionPrefix + key);
                                if (property === "setItem") return (key, value) => target.setItem(sessionPrefix + key, value);
                                if (property === "removeItem") return (key) => target.removeItem(sessionPrefix + key);
                                if (property === "clear") return () => sessionKeys().forEach((key) => target.removeItem(key));
                                if (typeof property === "string" && !Reflect.has(target, property)) return target.getItem(sessionPrefix + property);
                                return Reflect.get(target, property, target);
                            },
                            set(target, property, value) {
                                if (typeof property !== "string") return false;
                                target.setItem(sessionPrefix + property, value);
                                return true;
                            },
                            deleteProperty(target, property) {
                                if (typeof property !== "string") return false;
                                target.removeItem(sessionPrefix + property);
                                return true;
                            },
                        });
                        Object.defineProperty(context.window, "sessionStorage", { configurable: true, value: scopedSession });

                        const databases = context.window.indexedDB;
                        const databasePrefix = () => `${prefix()}idb:`;
                        const scopedDatabases = new Proxy(databases, {
                            get(target, property) {
                                if (property === "open") return (name, version) => {
                                    const request = target.open(databasePrefix() + name, version);
                                    request.addEventListener("success", () => {
                                        const database = request.result;
                                        database.addEventListener("versionchange", () => database.close());
                                    });
                                    return request;
                                };
                                if (property === "deleteDatabase") return (name) => target.deleteDatabase(databasePrefix() + name);
                                if (property === "databases" && typeof target.databases === "function") {
                                    return async () => (await target.databases())
                                        .filter((database) => database.name?.startsWith(databasePrefix()))
                                        .map((database) => ({ name: database.name.slice(databasePrefix().length), version: database.version }));
                                }
                                const value = Reflect.get(target, property, target);
                                return typeof value === "function" ? value.bind(target) : value;
                            },
                        });
                        Object.defineProperty(context.window, "indexedDB", { configurable: true, value: scopedDatabases });

                        const cacheStorage = context.window.caches;
                        if (cacheStorage) {
                            const scopedCaches = new Proxy(cacheStorage, {
                                get(target, property) {
                                    if (property === "open") return (name) => target.open(prefix() + name);
                                    if (property === "has") return (name) => target.has(prefix() + name);
                                    if (property === "delete") return (name) => target.delete(prefix() + name);
                                    if (property === "keys") return async () => (await target.keys())
                                        .filter((name) => name.startsWith(prefix()))
                                        .map((name) => name.slice(prefix().length));
                                    if (property === "match") return async (request, options) => {
                                        for (const name of await target.keys()) {
                                            if (!name.startsWith(prefix())) continue;
                                            const match = await (await target.open(name)).match(request, options);
                                            if (match) return match;
                                        }
                                        return undefined;
                                    };
                                    const value = Reflect.get(target, property, target);
                                    return typeof value === "function" ? value.bind(target) : value;
                                },
                            });
                            Object.defineProperty(context.window, "caches", { configurable: true, value: scopedCaches });
                        }
                    }
                    catch {
                        // Some proxied documents may restrict storage access.
                    }
                });
            }
        }
    };
    return localPlugins;
};
class ScramjetSession {
    url = "";
    #frame;
    #handlers;
    #windowId;
    #destroyed = false;
    #retired = false;
    #onLoad;
    constructor(frame, handlers, windowId) {
        this.#frame = frame;
        this.#handlers = handlers;
        this.#windowId = String(windowId ?? "default-window");
        this.#onLoad = () => {
            if (this.#destroyed) return;
            bindFrameCookieJar(this.#frame, this.#windowId);
            this.#handlers.ready?.();
        };
        this.#frame.element.addEventListener("load", this.#onLoad);
    }
    get element() {
        return this.#frame.element;
    }
    go(url) {
        if (this.#destroyed)
            return;
        this.#handlers.loading?.();
        this.#frame.go(url);
    }
    back() {
        if (!this.#destroyed)
            this.#frame.back();
    }
    forward() {
        if (!this.#destroyed)
            this.#frame.forward();
    }
    reload() {
        if (!this.#destroyed) {
            this.#frame.reload();
        }
    }
    // Detaching a tab can take noticeably longer when its isolated website
    // data is being forked. Remove its iframe immediately, but keep the old
    // frame route registered while the fork is in progress so requests already
    // queued by Scramjet's service worker can still resolve their frame prefix.
    retire() {
        if (this.#destroyed)
            return;
        this.#destroyed = true;
        this.#retired = true;
        this.#frame.element.removeEventListener("load", this.#onLoad);
        const frames = framesByWindow.get(this.#windowId);
        frames?.delete(this.#frame);
        if (frames?.size === 0) framesByWindow.delete(this.#windowId);
        this.#frame.element.remove();
    }
    releaseRetiredFrame() {
        if (!this.#retired)
            return;
        this.#retired = false;
        const index = controller?.frames.indexOf(this.#frame) ?? -1;
        if (index !== -1)
            controller.frames.splice(index, 1);
    }
    destroy() {
        if (this.#destroyed) {
            this.releaseRetiredFrame();
            return;
        }
        this.#destroyed = true;
        this.#frame.element.removeEventListener("load", this.#onLoad);
        const index = controller?.frames.indexOf(this.#frame) ?? -1;
        if (index !== -1)
            controller.frames.splice(index, 1);
        const frames = framesByWindow.get(this.#windowId);
        frames?.delete(this.#frame);
        if (frames?.size === 0) framesByWindow.delete(this.#windowId);
        this.#frame.element.remove();
    }
}
export const engine = {
    id: "scramjet",
    label: "Scramjet",
    supportsTransportSwitch: false,
    async init() {
        ready ??= startupCleanup.then(boot);
        return ready;
    },
    isInitialized() {
        return ready !== null;
    },
    async setWebsiteInfoSaving(enabled) {
        const next = Boolean(enabled);
        if (next === websiteInfoSaving) return;
        await this.init();
        const windowsToRebind = [...knownWindowIds];
        storageCleanupGeneration++;
        if (!next) {
            // Snapshot the shared store into each live window before switching
            // the namespace resolver to isolated per-window partitions. The
            // shared baseline stays hidden underneath the window namespaces so
            // it can be used as the common ancestor when changes are merged back.
            sharedCookieBaseline = controller?.cookieJar?.dump?.() ?? "{}";
            for (const windowId of windowsToRebind) {
                // sessionStorage was already window-partitioned while saving
                // was enabled; keep each existing window's live session intact.
                await forkWindowWebsiteInfo(null, windowId, { preserveTargetSessionStorage: true });
            }
            websiteInfoSaving = false;
            applyCookiePersistence(false);
            try { controller?.cookieJar?.load?.(sharedCookieBaseline); } catch {}
        } else {
            // The global jar receives document.cookie RPCs even while persistence
            // is disabled. Discard that scratch copy before applying per-window
            // cookie deltas, otherwise one window could leak cookies into another.
            try { controller?.cookieJar?.load?.(sharedCookieBaseline); } catch {}
            // Merge each isolated window back into the shared store. Later
            // windows win on conflicting keys; sessionStorage remains per-window.
            for (const windowId of windowsToRebind) {
                await mergeWindowWebsiteInfo(windowId, null);
            }
            websiteInfoSaving = true;
            applyCookiePersistence(true);
            for (const windowId of windowsToRebind) {
                await clearWindowWebsiteInfo(windowId, { keepCookieJar: true, keepSessionStorage: true });
                windowCookieJars.delete(String(windowId));
                windowLocalStorageBaselines.delete(String(windowId));
                windowCookieBaselines.delete(String(windowId));
                windowCacheBaselines.delete(String(windowId));
                windowDatabaseBaselines.delete(String(windowId));
            }
            sharedCookieBaseline = controller?.cookieJar?.dump?.() ?? "{}";
            try { await cookiePersistence?.persist?.(); } catch {}
        }
        rebindWindowCookieJars(windowsToRebind);
    },
    async registerWindow(windowId) {
        await registerWindowData(windowId);
    },
    async createSession(element, windowId, handlers = {}) {
        if (getSettings().stealthMode) disableWebRTC(window);
        await this.init();
        const u = utils();
        const { ErrorPage, HistoryUrl, ClearSiteStorage, Stealth } = plugins();
        const owningWindowId = String(windowId ?? "default-window");
        const stealthProfile = getSettings().stealthMode ? getStealthProfile(owningWindowId) : null;
        const frame = controller.createFrame(element, {
            plugins: [
                new HistoryUrl(),
                new ClearSiteStorage(owningWindowId),
                ...(stealthProfile ? [new Stealth(stealthProfile)] : []),
                new u.UrlWatcherPlugin((url) => {
                    session.url = url;
                    handlers.url?.(url);
                    handlers.ready?.();
                }),
                new u.CatchEscapedLinksPlugin((url) => {
                    handlers.escape?.(url.href);
                    return new URL("/close-popup.html", location.origin);
                }),
                new ErrorPage(handlers.error)
            ]
        });
        bindFrameCookieJar(frame, owningWindowId);
        if (stealthProfile && frame.fetchHandler?.client) {
            frame.fetchHandler.client.transport = transportForProfile(controller.transport, stealthProfile);
        }
        const frameSet = framesByWindow.get(owningWindowId) ?? new Set();
        frameSet.add(frame);
        framesByWindow.set(owningWindowId, frameSet);
        const session = new ScramjetSession(frame, handlers, owningWindowId);
        return session;
    },
    async clearWindowData(windowId) {
        return unregisterWindowData(windowId);
    },
    clearTabData() {
        // Fingerprint profiles are scoped to the Onix window, never individual tabs.
    },
    async forkWindowData(sourceWindowId, targetWindowId) {
        await this.init();
        if (websiteInfoSaving) return;
        return forkWindowWebsiteInfo(sourceWindowId ?? null, targetWindowId);
    },
    async mergeWindowData(sourceWindowId, targetWindowId = null) {
        await this.init();
        if (websiteInfoSaving) return;
        return mergeWindowWebsiteInfo(sourceWindowId, targetWindowId);
    },
};
const errorPage = (error) => {
    const message = String(error?.message ?? error ?? "Unknown error").replace(/[<&]/g, c => (c === "<" ? "&lt;" : "&amp;"));
    return `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page unavailable</title>
<style>
	html { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
	body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
	main { width: min(32rem, calc(100% - 3rem)); }
	h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
	p { margin: 0 0 .75rem; color: GrayText; }
	code { font-size: .875rem; }
</style>
<main>
	<h1>This page could not be loaded</h1>
	<p>The proxy reached the network but the request failed.</p>
	<p><code>${message}</code></p>
</main>`;
};
export default engine;
