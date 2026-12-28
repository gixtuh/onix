// ./public/js/stealth-diagnostics.js
// Live parent-page diagnostics for the active Scramjet iframe.
// The panel stays open during navigation and tests each new Document as soon
// as Onix's document-start bootstrap marker appears. It never waits for load.
import { getSandboxCanvasInstallStatus, getStealthInstallStatus } from "./stealth.js";

const PANEL_ID = "onix-stealth-diagnostics";
const POLL_INTERVAL_MS = 50;

const makeElement = (tag, text = "") => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
};

const bytesEqual = (left, right) => {
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
        if (left[index] !== right[index]) return false;
    }
    return true;
};

const blobBytes = async blob => new Uint8Array(await blob.arrayBuffer());

function drawPattern(canvas) {
    canvas.width = 160;
    canvas.height = 112;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("2D canvas context is unavailable");

    const gradient = context.createLinearGradient(0, 0, 160, 112);
    gradient.addColorStop(0, "#123456");
    gradient.addColorStop(0.5, "#d4a45c");
    gradient.addColorStop(1, "#654321");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 160, 112);

    for (let index = 0; index < 28; index++) {
        const x = (index * 37) % 151;
        const y = (index * 19) % 103;
        const red = (index * 47 + 31) % 256;
        const green = (index * 83 + 17) % 256;
        const blue = (index * 29 + 101) % 256;
        context.fillStyle = `rgb(${red}, ${green}, ${blue})`;
        context.fillRect(x, y, 9, 7);
    }

    context.globalAlpha = 0.73;
    context.fillStyle = "#f1f5f9";
    context.beginPath();
    context.arc(80, 56, 31, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
    context.fillStyle = "#202938";
    context.fillRect(67, 43, 26, 26);
    return context;
}


function drawBrowserLeaksCanvas(doc) {
    const canvas = doc.createElement("canvas");
    canvas.width = 220;
    canvas.height = 30;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("BrowserLeaks-style 2D context is unavailable.");
    const txt = "BrowserLeaks,com <canvas> 1.0";
    context.textBaseline = "top";
    context.font = "14px 'Arial'";
    context.textBaseline = "alphabetic";
    context.fillStyle = "#f60";
    context.fillRect(125, 1, 62, 20);
    context.fillStyle = "#069";
    context.fillText(txt, 2, 15);
    context.fillStyle = "rgba(102, 204, 0, 0.7)";
    context.fillText(txt, 4, 17);
    return canvas;
}

function drawWebGLPattern(canvas, realm) {
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("webgl", {
        preserveDrawingBuffer: true,
        antialias: false,
        depth: false,
        stencil: false,
    });
    if (!context) return null;

    context.disable(context.DITHER);
    context.viewport(0, 0, 64, 64);
    context.clearColor(0.19, 0.43, 0.71, 1);
    context.clear(context.COLOR_BUFFER_BIT);
    context.finish();
    const pixels = new realm.Uint8Array(64 * 64 * 4);
    context.readPixels(0, 0, 64, 64, context.RGBA, context.UNSIGNED_BYTE, pixels);
    return { context, pixels };
}

function makePanel() {
    document.getElementById(PANEL_ID)?.remove();

    const overlay = makeElement("div");
    overlay.id = PANEL_ID;
    overlay.style.cssText = [
        "position:fixed", "inset:0", "z-index:2147483647", "display:flex",
        "align-items:center", "justify-content:center", "padding:20px",
        "background:rgba(4,8,14,.62)", "backdrop-filter:blur(12px)",
        "font:13px/1.5 system-ui,sans-serif", "color:#edf2f7",
    ].join(";");

    const panel = makeElement("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", `${PANEL_ID}-title`);
    panel.style.cssText = [
        "width:min(700px,100%)", "max-height:min(820px,100%)", "overflow:auto",
        "box-sizing:border-box", "padding:22px",
        "border:1px solid rgba(255,255,255,.16)", "border-radius:18px",
        "background:rgba(22,27,37,.98)", "box-shadow:0 24px 90px rgba(0,0,0,.5)",
    ].join(";");

    const header = makeElement("div");
    header.style.cssText = "display:flex;align-items:flex-start;justify-content:space-between;gap:16px;";
    const headingGroup = makeElement("div");
    const title = makeElement("h2", "Stealth diagnostics");
    title.id = `${PANEL_ID}-title`;
    title.style.cssText = "margin:0 0 4px;font-size:18px;font-weight:650;";
    const subtitle = makeElement("p", "Live view of the active Scramjet document. Tests verify the assigned profile, BrowserLeaks-style canvas output, indexed sandboxed child frames, and WebRTC constructor exposure.");
    subtitle.style.cssText = "margin:0;color:#aab6c7;font-size:12px;";
    headingGroup.append(title, subtitle);

    const close = makeElement("button", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close diagnostics");
    close.style.cssText = "flex:0 0 auto;width:32px;height:32px;border:0;border-radius:9px;background:rgba(255,255,255,.09);color:inherit;font:22px/1 system-ui;cursor:pointer;";
    header.append(headingGroup, close);

    const pageLabel = makeElement("p", "Waiting for a proxied document…");
    pageLabel.style.cssText = "margin:16px 0 8px;color:#cbd5e1;overflow-wrap:anywhere;";
    const liveState = makeElement("p", "Navigation: waiting · Parser: no document yet · Bootstrap: waiting");
    liveState.style.cssText = "margin:0 0 14px;padding:9px 11px;border-radius:9px;background:rgba(255,255,255,.05);color:#aab6c7;font-size:11px;overflow-wrap:anywhere;";

    const results = makeElement("div");
    results.style.cssText = "display:grid;gap:8px;";

    const footer = makeElement("div");
    footer.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:18px;flex-wrap:wrap;";
    const summary = makeElement("p", "Monitoring navigation…");
    summary.style.cssText = "margin:0;color:#aab6c7;";
    const run = makeElement("button", "Run tests now");
    run.type = "button";
    run.style.cssText = "border:0;border-radius:10px;padding:9px 14px;background:#d8e2f0;color:#18202c;font:600 13px system-ui;cursor:pointer;";
    footer.append(summary, run);

    const note = makeElement("p", "The browser must create a Document before any script can execute. Scramjet prepends parser-blocking scripts to rewritten HTML; Onix puts its bootstrap first. The sandbox test exercises both iframe.contentDocument and window.frames[index]. JavaScript constructor checks do NOT prove that Chromium's native ICE traffic is blocked. The WebRtcIPHandling policy restricts non-proxied UDP, but it is not a full WebRTC shutdown and does not guarantee that a public-facing IP can never appear.");
    note.style.cssText = "margin:14px 0 0;color:#8f9bad;font-size:11px;";

    panel.append(header, pageLabel, liveState, results, footer, note);
    overlay.append(panel);
    document.body.append(overlay);

    let onKeyDown;
    const closePanel = () => {
        overlay.remove();
        if (onKeyDown) document.removeEventListener("keydown", onKeyDown, true);
    };
    close.addEventListener("click", closePanel);
    overlay.addEventListener("click", event => {
        if (event.target === overlay) closePanel();
    });
    onKeyDown = event => {
        if (event.key === "Escape") closePanel();
    };
    document.addEventListener("keydown", onKeyDown, true);

    return { overlay, pageLabel, liveState, results, summary, run, closePanel };
}

export function openStealthDiagnostics(tab) {
    const ui = makePanel();
    const rows = new Map();
    let currentDocument = null;
    let testDocument = null;
    let testRunId = 0;
    let monitorHandle = 0;
    let stopped = false;
    let lastReadyState = "unavailable";

    const colors = {
        PASS: "#8de0ad", FAIL: "#ff9c9c", WAIT: "#e8c989",
        RUN: "#a9c7ef", SKIP: "#e8c989", INFO: "#a9c7ef",
    };

    const setResult = (key, label, status, detail = "") => {
        let row = rows.get(key);
        if (!row) {
            row = makeElement("div");
            row.style.cssText = "display:grid;grid-template-columns:76px minmax(0,1fr);gap:10px;padding:10px 12px;border:1px solid rgba(255,255,255,.09);border-radius:10px;background:rgba(255,255,255,.035);";
            const state = makeElement("strong");
            state.style.cssText = "font-size:11px;letter-spacing:.04em;";
            const content = makeElement("div");
            const name = makeElement("div");
            name.style.cssText = "font-weight:600;color:#edf2f7;";
            const description = makeElement("div");
            description.style.cssText = "margin-top:2px;color:#aab6c7;font-size:11px;overflow-wrap:anywhere;white-space:pre-wrap;";
            content.append(name, description);
            row.append(state, content);
            ui.results.append(row);
            rows.set(key, row);
            row.parts = { state, name, description };
        }
        row.parts.state.textContent = status;
        row.parts.state.style.color = colors[status] ?? "#cbd5e1";
        row.parts.name.textContent = label;
        row.parts.description.textContent = detail;
    };

    const getFrame = () => {
        if (!tab?.element) throw new Error("There is no active tab iframe.");
        const frameWindow = tab.element.contentWindow;
        const frameDocument = frameWindow?.document;
        if (!frameWindow || !frameDocument) throw new Error("The iframe document is not available yet.");
        // Force a same-origin access check.
        void frameDocument.documentElement;
        return { frameWindow, frameDocument };
    };

    const isStillCurrent = (frameWindow, frameDocument, runId) => {
        if (stopped || runId !== testRunId) return false;
        try { return frameWindow.document === frameDocument; }
        catch { return false; }
    };

    setResult(
        "webrtc-native-network",
        "Native WebRTC / ICE network routing",
        "INFO",
        "Not measurable from JavaScript. Verify BrowserLeaks → Your WebRTC IP → Public IP Address. The Remote IP / top My IP Address rows are HTTP egress, not ICE candidates. Onix's Wisp transport does not carry native ICE/STUN traffic."
    );

    const clearTestRows = () => {
        for (const key of [...rows.keys()]) {
            if (key.startsWith("test:")) {
                rows.get(key)?.remove();
                rows.delete(key);
            }
        }
    };

    const runTestsForDocument = async (frameWindow, frameDocument, automatic = true) => {
        if (!frameWindow || !frameDocument || testDocument === frameDocument) return;
        testDocument = frameDocument;
        const runId = ++testRunId;
        clearTestRows();

        const test = async (key, label, callback) => {
            if (!isStillCurrent(frameWindow, frameDocument, runId)) return null;
            setResult(`test:${key}`, label, "RUN", `Running now; document.readyState=${frameDocument.readyState}.`);
            try {
                const result = await callback();
                if (!isStillCurrent(frameWindow, frameDocument, runId)) return null;
                setResult(`test:${key}`, label, result.pass ? "PASS" : "FAIL", result.detail ?? "");
                return result.pass;
            } catch (error) {
                if (!isStillCurrent(frameWindow, frameDocument, runId)) return null;
                setResult(`test:${key}`, label, "SKIP", error?.message ?? String(error));
                return null;
            }
        };

        let passed = 0;
        let failed = 0;
        let skipped = 0;
        const record = result => {
            if (result === true) passed++;
            else if (result === false) failed++;
            else skipped++;
            ui.summary.textContent = `${passed} passed · ${failed} failed · ${skipped} skipped · testing current document`;
        };

        try {
            const installStatus = getStealthInstallStatus(frameWindow);
            const expected = installStatus?.profile;
            record(await test("full-profile", "Complete fingerprint profile installed at document-start", () => ({
                pass: installStatus?.complete === true,
                detail: installStatus
                    ? `Document-start completion=${installStatus.complete}; features=${Object.entries(installStatus.features ?? {}).map(([name, enabled]) => `${name}:${enabled ? "on" : "off"}`).join(", ")}${installStatus.postInitAt != null ? `; Scramjet init.post ran at ${installStatus.postInitAt.toFixed?.(2) ?? installStatus.postInitAt} ms` : ""}.`
                    : "No document-start status record exists for this Document.",
            })));

            record(await test("navigator-profile", "Navigator values match the assigned profile", () => {
                if (!expected) throw new Error("The bootstrap did not publish its profile record.");
                const nav = frameWindow.navigator;
                const checks = {
                    userAgent: nav.userAgent === expected.userAgent,
                    platform: nav.platform === expected.platform,
                    hardwareConcurrency: nav.hardwareConcurrency === expected.hardwareConcurrency,
                    deviceMemory: nav.deviceMemory === expected.deviceMemory,
                    language: nav.language === expected.language,
                };
                return {
                    pass: Object.values(checks).every(Boolean),
                    detail: `${Object.entries(checks).filter(([, ok]) => ok).length}/${Object.keys(checks).length} checks matched the profile; actual UA=${nav.userAgent}; platform=${nav.platform}; cores=${nav.hardwareConcurrency}; memory=${nav.deviceMemory}; language=${nav.language}.`,
                };
            }));

            record(await test("ua-data", "User-Agent Client Hints match the assigned profile", async () => {
                if (!expected) throw new Error("The bootstrap did not publish its profile record.");
                const data = frameWindow.navigator.userAgentData;
                if (!data?.getHighEntropyValues) throw new Error("navigator.userAgentData is unavailable.");
                const high = await data.getHighEntropyValues(["architecture", "bitness", "platform", "uaFullVersion"]);
                const pass = data.platform === "Windows"
                    && high.architecture === "x86"
                    && high.bitness === "64"
                    && high.uaFullVersion === `${String(expected.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? "159")}.0.0.0`;
                return {
                    pass,
                    detail: `platform=${data.platform}; architecture=${high.architecture}; bitness=${high.bitness}; fullVersion=${high.uaFullVersion}.`,
                };
            }));

            record(await test("screen-profile", "Screen metrics match the assigned profile", () => {
                if (!expected?.screen) throw new Error("The bootstrap did not publish screen metrics.");
                const screen = frameWindow.screen;
                const checks = ["width", "height", "availWidth", "availHeight", "colorDepth", "pixelDepth"]
                    .map(key => [key, screen[key] === expected.screen[key]]);
                const dprOk = frameWindow.devicePixelRatio === (Number(expected.screen.devicePixelRatio) || 1);
                return {
                    pass: checks.every(([, ok]) => ok) && dprOk,
                    detail: `${checks.filter(([, ok]) => ok).length}/${checks.length} screen values matched; DPR ${dprOk ? "matched" : "did not match"}. Actual=${screen.width}x${screen.height}, avail=${screen.availWidth}x${screen.availHeight}, DPR=${frameWindow.devicePixelRatio}.`,
                };
            }));

            record(await test("timezone-profile", "Timezone matches the assigned profile", () => {
                if (!expected?.timeZone) throw new Error("The bootstrap did not publish a timezone.");
                const actual = new frameWindow.Intl.DateTimeFormat().resolvedOptions().timeZone;
                return {
                    pass: actual === expected.timeZone,
                    detail: `Expected=${expected.timeZone}; reported=${actual}; Date.getTimezoneOffset()=${new frameWindow.Date().getTimezoneOffset()}.`,
                };
            }));

            const parentCanvas = document.createElement("canvas");
            const frameCanvas = frameDocument.createElement("canvas");
            const parentContext = drawPattern(parentCanvas);
            const frameContext = drawPattern(frameCanvas);
            const width = frameCanvas.width;
            const height = frameCanvas.height;
            const parentPixels = parentContext.getImageData(0, 0, width, height).data;
            const firstFrameRead = frameContext.getImageData(0, 0, width, height).data;
            const secondFrameRead = frameContext.getImageData(0, 0, width, height).data;

            record(await test("2d", "2D readback differs", () => ({
                pass: !bytesEqual(parentPixels, firstFrameRead),
                detail: "Synthetic getImageData() output differs from the parent baseline.",
            })));

            record(await test("repeat", "Repeated reads are stable", () => ({
                pass: bytesEqual(firstFrameRead, secondFrameRead),
                detail: "Identical reads of the same canvas return identical bytes.",
            })));

            record(await test("crop", "Cropped reads align", () => {
                const cropX = 13, cropY = 9, cropWidth = 41, cropHeight = 27;
                const crop = frameContext.getImageData(cropX, cropY, cropWidth, cropHeight).data;
                let aligned = true;
                for (let y = 0; y < cropHeight && aligned; y++) {
                    for (let x = 0; x < cropWidth; x++) {
                        const cropOffset = (y * cropWidth + x) * 4;
                        const fullOffset = ((cropY + y) * width + cropX + x) * 4;
                        for (let channel = 0; channel < 4; channel++) {
                            if (crop[cropOffset + channel] !== firstFrameRead[fullOffset + channel]) {
                                aligned = false;
                                break;
                            }
                        }
                        if (!aligned) break;
                    }
                }
                return { pass: aligned, detail: "Crop bytes agree with the corresponding pixels in the full read." };
            }));

            record(await test("dataurl", "toDataURL output differs", () => ({
                pass: parentCanvas.toDataURL("image/png") !== frameCanvas.toDataURL("image/png"),
                detail: "Synthetic PNG export differs from the parent baseline.",
            })));

            record(await test("browserleaks-canvas", "BrowserLeaks canvas signature is randomized", () => {
                const parentLeakCanvas = drawBrowserLeaksCanvas(document);
                const frameLeakCanvas = drawBrowserLeaksCanvas(frameDocument);
                const parentSignature = parentLeakCanvas.toDataURL("image/png");
                const frameSignature = frameLeakCanvas.toDataURL("image/png");
                const parentPixels = parentLeakCanvas.getContext("2d").getImageData(0, 0, 220, 30).data;
                const framePixels = frameLeakCanvas.getContext("2d").getImageData(0, 0, 220, 30).data;
                return {
                    pass: parentSignature !== frameSignature && !bytesEqual(parentPixels, framePixels),
                    detail: `Exact BrowserLeaks drawing; signatureDiffers=${parentSignature !== frameSignature}; readbackDiffers=${!bytesEqual(parentPixels, framePixels)}; PNG lengths=${parentSignature.length}/${frameSignature.length}.`,
                };
            }));

            record(await test("blob", "toBlob output differs", async () => {
                const toBlob = canvas => new Promise((resolve, reject) => {
                    try { canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("toBlob returned null")), "image/png"); }
                    catch (error) { reject(error); }
                });
                const [parentBlob, frameBlob] = await Promise.all([toBlob(parentCanvas), toBlob(frameCanvas)]);
                const [parentBytes, frameBytes] = await Promise.all([blobBytes(parentBlob), blobBytes(frameBlob)]);
                return { pass: !bytesEqual(parentBytes, frameBytes), detail: "Synthetic Blob export differs from the parent baseline." };
            }));

            record(await test("offscreen", "OffscreenCanvas export differs", async () => {
                if (typeof window.OffscreenCanvas !== "function" || typeof frameWindow.OffscreenCanvas !== "function") {
                    throw new Error("OffscreenCanvas is unavailable in one of the realms.");
                }
                const parentOffscreen = new window.OffscreenCanvas(160, 112);
                const frameOffscreen = new frameWindow.OffscreenCanvas(160, 112);
                drawPattern(parentOffscreen);
                drawPattern(frameOffscreen);
                const [parentBlob, frameBlob] = await Promise.all([
                    parentOffscreen.convertToBlob({ type: "image/png" }),
                    frameOffscreen.convertToBlob({ type: "image/png" }),
                ]);
                const [parentBytes, frameBytes] = await Promise.all([blobBytes(parentBlob), blobBytes(frameBlob)]);
                return { pass: !bytesEqual(parentBytes, frameBytes), detail: "OffscreenCanvas.convertToBlob() differs from the parent baseline." };
            }));

            record(await test("webgl", "WebGL readPixels differs", () => {
                const parentResult = drawWebGLPattern(document.createElement("canvas"), window);
                const frameResult = drawWebGLPattern(frameDocument.createElement("canvas"), frameWindow);
                if (!parentResult || !frameResult) throw new Error("WebGL is unavailable in one of the realms.");
                const differs = !bytesEqual(parentResult.pixels, frameResult.pixels);
                parentResult.context.getExtension("WEBGL_lose_context")?.loseContext();
                frameResult.context.getExtension("WEBGL_lose_context")?.loseContext();
                return { pass: differs, detail: "Synthetic WebGL readPixels() differs from the parent baseline." };
            }));

            record(await test("webgl-extension", "WebGL debug renderer extension hidden", () => {
                const parentGL = document.createElement("canvas").getContext("webgl");
                const frameGL = frameDocument.createElement("canvas").getContext("webgl");
                if (!parentGL || !frameGL) throw new Error("WebGL is unavailable in one of the realms.");
                const exposes = gl => Boolean(
                    gl.getSupportedExtensions()?.some(name => String(name).toLowerCase() === "webgl_debug_renderer_info")
                    || gl.getExtension("WEBGL_debug_renderer_info")
                );
                const parentHas = exposes(parentGL);
                const frameHas = exposes(frameGL);
                parentGL.getExtension("WEBGL_lose_context")?.loseContext();
                frameGL.getExtension("WEBGL_lose_context")?.loseContext();
                if (!parentHas) throw new Error("The parent baseline does not expose the extension; comparison is inconclusive.");
                return {
                    pass: !frameHas,
                    detail: frameHas ? "The proxied frame still exposes WEBGL_debug_renderer_info." : "The extension is hidden in the proxied frame.",
                };
            }));

            record(await test("webrtc-current-realm", "WebRTC constructors blocked in proxied realm", () => {
                const standard = frameWindow.RTCPeerConnection;
                const prefixed = frameWindow.webkitRTCPeerConnection;
                const dataChannel = frameWindow.RTCDataChannel;
                const prototype = frameWindow.Window?.prototype ?? Object.getPrototypeOf(frameWindow);
                const prototypeStandard = prototype?.RTCPeerConnection;
                const prototypePrefixed = prototype?.webkitRTCPeerConnection;
                const prototypeDataChannel = prototype?.RTCDataChannel;
                return {
                    pass: standard === undefined && prefixed === undefined && dataChannel === undefined
                        && prototypeStandard === undefined && prototypePrefixed === undefined && prototypeDataChannel === undefined,
                    detail: `Window values: RTCPeerConnection=${typeof standard}, webkit=${typeof prefixed}, RTCDataChannel=${typeof dataChannel}; Window.prototype values: RTCPeerConnection=${typeof prototypeStandard}, webkit=${typeof prototypePrefixed}, RTCDataChannel=${typeof prototypeDataChannel}. This tests JS exposure only; it does not observe native ICE traffic.`,
                };
            }));

            record(await test("webrtc-parent-realm", "WebRTC constructors blocked in parent realm", () => {
                let parentStandard;
                let parentPrefixed;
                let parentDataChannel;
                try {
                    const parentWindow = frameWindow.parent;
                    parentStandard = parentWindow.RTCPeerConnection;
                    parentPrefixed = parentWindow.webkitRTCPeerConnection;
                    parentDataChannel = parentWindow.RTCDataChannel;
                    const parentPrototype = parentWindow.Window?.prototype ?? Object.getPrototypeOf(parentWindow);
                    parentStandard = parentPrototype?.RTCPeerConnection ?? parentStandard;
                    parentPrefixed = parentPrototype?.webkitRTCPeerConnection ?? parentPrefixed;
                    parentDataChannel = parentPrototype?.RTCDataChannel ?? parentDataChannel;
                } catch (error) {
                    throw new Error(`The proxied frame cannot inspect its parent realm: ${error?.message ?? error}`);
                }
                return {
                    pass: parentStandard === undefined && parentPrefixed === undefined && parentDataChannel === undefined,
                    detail: `Parent RTCPeerConnection=${typeof parentStandard}; webkitRTCPeerConnection=${typeof parentPrefixed}; RTCDataChannel=${typeof parentDataChannel}.`,
                };
            }));

            record(await test("sandboxed-iframe", "Sandboxed same-origin iframe is protected through window.frames[index]", async () => {
                const childIndex = frameWindow.frames.length;
                const nested = frameDocument.createElement("iframe");
                nested.setAttribute("sandbox", "allow-same-origin");
                nested.srcdoc = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>";
                const loaded = new Promise(resolve => {
                    let settled = false;
                    const finish = () => { if (!settled) { settled = true; resolve(); } };
                    nested.addEventListener("load", finish, { once: true });
                    frameWindow.setTimeout(finish, 1200);
                });
                (frameDocument.body || frameDocument.documentElement).append(nested);
                await loaded;

                try {
                    // Exercise the exact indexed route first. Do not touch
                    // iframe.contentWindow/contentDocument until after this check:
                    // those getters are separate paths and must not make this test
                    // pass on behalf of window.frames[index].
                    const nestedWindow = frameWindow.frames[childIndex];
                    if (!nestedWindow) throw new Error(`window.frames[${childIndex}] returned no child WindowProxy.`);
                    const nestedDocument = nestedWindow.document;
                    if (!nestedDocument) throw new Error("window.frames[index] returned a WindowProxy without a readable Document.");
                    const nestedStatus = getSandboxCanvasInstallStatus(nestedDocument);
                    const framesGetterProtected = frameWindow[Symbol.for("onix.frame-insertion-guards.v1")]?.framesGetterReady === true;

                    // Only now inspect the element getters as an independent alias
                    // check; they are not involved in the protection assertion.
                    const directDocument = nested.contentDocument;
                    if (!directDocument) throw new Error("iframe.contentDocument returned null for the same-origin sandbox.");
                    if (directDocument !== nestedDocument) throw new Error("contentDocument and window.frames[index].document refer to different child Documents.");
                    const proxiedLeakCanvas = drawBrowserLeaksCanvas(frameDocument);
                    const baselineLeakCanvas = drawBrowserLeaksCanvas(document);
                    const childLeakCanvas = drawBrowserLeaksCanvas(nestedDocument);
                    const proxiedSignature = proxiedLeakCanvas.toDataURL("image/png");
                    const baselineSignature = baselineLeakCanvas.toDataURL("image/png");
                    const childSignature = childLeakCanvas.toDataURL("image/png");
                    const proxiedPixels = proxiedLeakCanvas.getContext("2d").getImageData(0, 0, 220, 30).data;
                    const baselinePixels = baselineLeakCanvas.getContext("2d").getImageData(0, 0, 220, 30).data;
                    const childPixels = childLeakCanvas.getContext("2d").getImageData(0, 0, 220, 30).data;

                    const childWindowPrototype = nestedWindow.Window?.prototype ?? Object.getPrototypeOf(nestedWindow);
                    const childWebRTCBlocked = nestedWindow.RTCPeerConnection === undefined
                        && nestedWindow.webkitRTCPeerConnection === undefined
                        && nestedWindow.RTCDataChannel === undefined
                        && childWindowPrototype?.RTCPeerConnection === undefined
                        && childWindowPrototype?.webkitRTCPeerConnection === undefined
                        && childWindowPrototype?.RTCDataChannel === undefined;
                    const indexedAliasMatches = frameWindow.frames[childIndex] === nestedWindow;
                    const proxiedDiffersFromNative = proxiedSignature !== baselineSignature
                        && !bytesEqual(proxiedPixels, baselinePixels);
                    const childMatchesProxiedProfile = childSignature === proxiedSignature
                        && bytesEqual(childPixels, proxiedPixels);

                    return {
                        pass: nestedStatus?.complete === true
                            && nestedStatus.features?.getImageData === true
                            && nestedStatus.features?.toDataURL === true
                            && proxiedDiffersFromNative
                            && childMatchesProxiedProfile
                            && childWebRTCBlocked
                            && framesGetterProtected,
                        detail: `Indexed route was tested first: window.frames[${childIndex}] returned the child WindowProxy=${Boolean(nestedWindow)}; frames getter scan hook installed=${framesGetterProtected}; repeated indexed lookup is stable=${indexedAliasMatches}; later contentDocument alias identifies the same Document=${directDocument === nestedDocument}; child readyState=${nestedDocument.readyState}; child-document canvas patch=${Boolean(nestedStatus)}; patchComplete=${nestedStatus?.complete}; proxied signature differs from native baseline=${proxiedDiffersFromNative}; sandbox child matches proxied profile=${childMatchesProxiedProfile}; child WebRTC constructor blocked=${childWebRTCBlocked}; install reason=${nestedStatus?.reason ?? "none"}.`,
                    };
                } finally {
                    nested.remove();
                }
            }));

            if (isStillCurrent(frameWindow, frameDocument, runId)) {
                ui.summary.textContent = `${passed} passed · ${failed} failed · ${skipped} skipped · ${frameDocument.readyState}`;
            }
        } catch (error) {
            if (isStillCurrent(frameWindow, frameDocument, runId)) {
                ui.summary.textContent = `Test setup failed: ${error?.message ?? String(error)}`;
            }
        }
    };

    const updateMonitor = () => {
        if (stopped || !ui.overlay.isConnected) return;
        if (!tab?.element?.isConnected) {
            ui.liveState.textContent = "Navigation: tab closed · monitoring stopped";
            ui.summary.textContent = "The inspected tab is no longer available.";
            return;
        }

        let frameWindow;
        let frameDocument;
        try {
            ({ frameWindow, frameDocument } = getFrame());
        } catch (error) {
            ui.pageLabel.textContent = `Active tab: ${tab.title || tab.url || "New tab"}`;
            ui.liveState.textContent = `Navigation: ${tab.loading ? "loading" : "idle"} · Parser: document not accessible · Bootstrap: waiting\n${error.message}`;
            setResult("bootstrap", "Early fingerprint bootstrap", "WAIT", "Waiting for the new iframe Document to become accessible.");
            return;
        }

        const changed = frameDocument !== currentDocument;
        if (changed) {
            currentDocument = frameDocument;
            testDocument = null;
            ++testRunId; // invalidate any asynchronous tests for the previous Document
            clearTestRows();
            setResult("bootstrap", "Early fingerprint bootstrap", "WAIT", "New iframe Document detected. Waiting for Onix parser-blocking bootstrap to execute.");
            setResult("document", "Current document", "INFO", `${frameDocument.URL || "(URL unavailable)"}\nreadyState=${frameDocument.readyState}`);
        }

        const readyState = frameDocument.readyState || "unknown";
        const previousReadyState = lastReadyState;
        lastReadyState = readyState;
        const navState = tab.loading ? "loading" : "not loading";
        const installStatus = getStealthInstallStatus(frameWindow);
        ui.pageLabel.textContent = `Active tab: ${tab.title || tab.url || "New tab"}`;
        ui.liveState.textContent = `Navigation: ${navState} · Parser: ${readyState} · Bootstrap: ${installStatus ? "executed" : "waiting"}\n${frameDocument.URL || ""}`;
        setResult("document", "Current document", "INFO", `Parser state=${readyState}; tab.loading=${Boolean(tab.loading)}\n${frameDocument.URL || "(URL unavailable)"}`);

        if (installStatus) {
            const parserWasActive = installStatus.readyStateAtInstall === "loading";
            setResult(
                "bootstrap",
                "Early fingerprint bootstrap",
                parserWasActive ? "PASS" : "FAIL",
                `Executed at readyState=${installStatus.readyStateAtInstall}; current readyState=${installStatus.currentReadyState}; installedAt=${installStatus.installedAt ?? "unknown"}. Scramjet's rewriter prepends the injection list to the head; Onix inserts this bootstrap at index 0, ahead of Scramjet's own injected scripts and the page's original scripts.`
            );
            const featureText = Object.entries(installStatus.features ?? {})
                .map(([name, enabled]) => `${name}=${enabled ? "installed" : "not verified"}`).join(" · ");
            setResult(
                "profile",
                "Full fingerprint profile",
                installStatus.complete ? "PASS" : "FAIL",
                `${featureText}${installStatus.postInitAt != null ? `\nScramjet init.post callback ran at ${installStatus.postInitAt.toFixed?.(2) ?? installStatus.postInitAt} ms. The profile status above still describes only the document-start installation.` : ""}`
            );
            if (testDocument !== frameDocument) void runTestsForDocument(frameWindow, frameDocument, true);
        } else if ((readyState === "complete" || readyState === "interactive") && frameDocument.URL !== "about:blank") {
            setResult("bootstrap", "Early fingerprint bootstrap", "FAIL", `No marker found by readyState=${readyState}. The bootstrap did not mark this Document before parsing advanced.`);
        } else {
            setResult("bootstrap", "Early fingerprint bootstrap", "WAIT", `Parser state=${readyState}; waiting for the parser-blocking bootstrap. This is not waiting for the page load event.`);
        }

        if (changed || (readyState !== previousReadyState && testDocument === frameDocument)) {
            // The panel stays live as the same document advances loading -> interactive -> complete.
            if (!installStatus) ui.summary.textContent = `Monitoring document parser (${readyState})…`;
        } else if (!testDocument && !installStatus) {
            ui.summary.textContent = `Monitoring document parser (${readyState}) for the bootstrap marker…`;
        }
    };

    ui.run.addEventListener("click", () => {
        try {
            const { frameWindow, frameDocument } = getFrame();
            testDocument = null;
            void runTestsForDocument(frameWindow, frameDocument, false);
        } catch (error) {
            setResult("manual", "Manual test", "WAIT", error?.message ?? String(error));
        }
    });

    const onFrameLoad = () => updateMonitor();
    // The polling monitor is authoritative while loading; this event only
    // provides an extra refresh when the iframe eventually fires load.
    tab?.element?.addEventListener("load", onFrameLoad);
    const originalClose = ui.closePanel;
    ui.closePanel = () => {
        stopped = true;
        if (monitorHandle) clearInterval(monitorHandle);
        tab?.element?.removeEventListener("load", onFrameLoad);
        originalClose();
    };

    updateMonitor();
    monitorHandle = setInterval(updateMonitor, POLL_INTERVAL_MS);
    ui.summary.textContent = `Monitoring live parser state (${lastReadyState})…`;
}
