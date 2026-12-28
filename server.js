import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createRequire } from "node:module";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
/* wisp.options.hostname_blacklist = [
/\.onion\.?$/i,
];
*/

wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.allow_udp_streams = false;
import { handleSSHUpgrade } from "./ssh/terminal.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.join(__dirname, "public");
const app = express();
const sourceArchiveName = "onix-source.zip";
const EASYLIST_URL = "https://easylist.to/easylist/easylist.txt";
let easylistText = "";
let easylistFetchedAt = 0;
const refreshEasyList = async () => {
    try {
        const response = await fetch(EASYLIST_URL, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`EasyList returned ${response.status}`);
        const text = await response.text();
        if (!/^(?:!|\[Adblock)/.test(text)) throw new Error("EasyList response was invalid");
        easylistText = text;
        easylistFetchedAt = Date.now();
    } catch (error) {
        console.warn(`Could not refresh EasyList: ${error.message}`);
    }
};
void refreshEasyList();
setInterval(() => void refreshEasyList(), 6 * 60 * 60 * 1000).unref();
app.get("/api/easylist.txt", async (_req, res) => {
    if (!easylistText || Date.now() - easylistFetchedAt > 12 * 60 * 60 * 1000) await refreshEasyList();
    if (!easylistText) return res.status(503).type("text/plain").send("EasyList is unavailable");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type("text/plain").send(easylistText);
});

const createSourceArchive = (archivePath) => new Promise((resolve, reject) => {
    const zip = spawn("zip", [
        "-r",
        "-q",
        archivePath,
        ".",
        "-x",
        "node_modules/*",
        "*/node_modules/*",
        "package-lock.json",
        "*/package-lock.json",
        "bun.lock",
        "*/bun.lock",
        "start.sh",
        "*/start.sh",
    ], {
        cwd: __dirname,
        stdio: ["ignore", "ignore", "pipe"],
    });
    let errorOutput = "";
    zip.stderr.setEncoding("utf8");
    zip.stderr.on("data", chunk => {
        errorOutput += chunk;
    });
    zip.once("error", reject);
    zip.once("close", code => {
        if (code === 0) {
            resolve();
            return;
        }
        reject(new Error("Could not create source archive" + (errorOutput ? ": " + errorOutput.trim() : "")));
    });
});

// This endpoint is intentionally public. The excluded files remain on the server unchanged.
app.get("/api/download-source", async (_req, res) => {
    let temporaryDirectory;
    try {
        temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "onix-source-"));
        const archivePath = path.join(temporaryDirectory, sourceArchiveName);
        await createSourceArchive(archivePath);
        res.download(archivePath, sourceArchiveName, async error => {
            await rm(temporaryDirectory, { recursive: true, force: true });
            if (error && !res.headersSent) {
                res.status(500).type("text/plain").send("Could not download the source archive");
            }
        });
    } catch (error) {
        if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
        console.error("Could not prepare source archive: " + error.message);
        res.status(500).type("text/plain").send("Could not prepare the source archive");
    }
});

// COOP is required for Onix's normal cross-origin-isolated application.
// The popup cleanup page is different: it is opened by a sandboxed proxied
// iframe and must not enforce COOP, or Chromium blocks its navigation with
// CoopSandboxedIFrameCannotNavigateToCoopPage before its close script runs.
// Keep this exception limited to the tiny, self-closing helper page.
app.use((req, res, next) => {
    const isPopupCleanupPage = req.path === "/close-popup.html";
    res.setHeader(
        "Cross-Origin-Opener-Policy",
        isPopupCleanupPage ? "unsafe-none" : "same-origin"
    );
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    next();
});

const require = createRequire(import.meta.url);
const dirOf = (specifier) => path.dirname(require.resolve(specifier));
app.use("/scram/", express.static(scramjetPath));
app.use("/utils/", express.static(dirOf("@mercuryworkshop/scramjet-utils")));
app.use("/controller/", express.static(dirOf("@mercuryworkshop/scramjet-controller")));
app.use("/libcurl/", express.static(dirOf("@mercuryworkshop/libcurl-transport")));
app.use(express.static(staticRoot, {
    setHeaders(res) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
    }
}));
const handleRequest = (req, res) => {
    app(req, res);
};
const server = http.createServer(handleRequest);
server.on("upgrade", (req, socket, head) => {
    const requestPath = new URL(
        req.url ?? "/",
        "http://localhost"
    ).pathname;

    if (requestPath === "/ssh") {
        // Only accept connections from the same website.
        const origin = req.headers.origin;

        if (
            !origin ||
            new URL(origin).host !== req.headers.host
        ) {
            socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
            socket.destroy();
            return;
        }

        handleSSHUpgrade(req, socket, head);
        return;
    }

    if (requestPath === "/wisp/" || requestPath === "/stealth/") {
        req.url = "/wisp/";
        wisp.routeRequest(req, socket, head);
        return;
    }

    socket.end();
});
const listenWithFallback = (target, startPort, attempts = 20) => {
    let port = startPort;
    let left = attempts;
    const onError = (error) => {
        if (error.code !== "EADDRINUSE" || left-- <= 0) {
            console.error(`Could not listen on port ${port}: ${error.message}`);
            process.exit(1);
        }
        console.warn(`Port ${port} is in use, trying ${port + 1}...`);
        port += 1;
        target.listen(port);
    };
    target.on("error", onError);
    target.listen(port, () => {
        target.off("error", onError);
        process.send?.({ type: "listening", port });
        console.log(process.env.BACKEND_ONLY
            ? `Backend listening on http://localhost:${port}`
            : `My Minimal Proxy listening on http://localhost:${port}`);
    });
};
const port = Number(process.env.PORT) || Number("8080");
listenWithFallback(server, port);
for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
}
