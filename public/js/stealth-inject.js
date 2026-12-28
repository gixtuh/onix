// Parser-blocking bootstrap wrapper. Fingerprint patches are installed by the
// per-frame Stealth plugin before the proxied page's scripts execute.
(() => {
    const denied = function RTCPeerConnection() {
        throw new DOMException("WebRTC is disabled by Stealth mode", "NotAllowedError");
    };
    for (const key of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
        try { Object.defineProperty(globalThis, key, { configurable: false, writable: false, value: denied }); }
        catch { try { globalThis[key] = denied; } catch {} }
    }
    try {
        if (navigator.mediaDevices?.getUserMedia) {
            Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
                configurable: false,
                value: () => Promise.reject(new DOMException("Media capture is disabled by Stealth mode", "NotAllowedError"))
            });
        }
    } catch {}

    // Keep Scramjet's bootstrap parser-blocking and in its expected order.
    document.write('<script src="/controller/controller.inject.js"><\/scr' + 'ipt>');
})();
