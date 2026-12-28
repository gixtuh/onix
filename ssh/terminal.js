
import { WebSocketServer, WebSocket } from "ws";
import { Client } from "ssh2";
import { createHash } from "node:crypto";

const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024
});

const expectedFingerprint = process.env.SSH_HOST_KEY_SHA256;

function send(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
    }
}

wss.on("connection", (ws) => {
    const ssh = new Client();

    let stream = null;
    let connecting = false;
    let authenticated = false;

    const cleanup = () => {
        stream?.close();
        ssh.end();
    };

    ws.on("message", (raw) => {
        let message;

        try {
            message = JSON.parse(raw.toString());
        } catch {
            return;
        }

        if (!authenticated) {
            if (message.type !== "connect" || connecting) return;

            if (
                typeof message.username !== "string" ||
                typeof message.password !== "string" ||
                !message.username ||
                message.username.length > 128 ||
                message.password.length > 1024
            ) {
                send(ws, {
                    type: "error",
                    message: "Invalid credentials."
                });
                return;
            }

            if (!expectedFingerprint) {
                send(ws, {
                    type: "error",
                    message: "SSH host fingerprint is not configured."
                });
                ws.close();
                return;
            }

            connecting = true;

            ssh.on("ready", () => {
                authenticated = true;

                ssh.shell({
                    term: "xterm-256color",
                    cols: Math.max(2, Math.min(500, message.cols || 80)),
                    rows: Math.max(1, Math.min(300, message.rows || 24))
                }, (err, channel) => {
                    if (err) {
                        send(ws, {
                            type: "error",
                            message: err.message
                        });
                        cleanup();
                        return;
                    }

                    stream = channel;

                    send(ws, { type: "connected" });

                    channel.on("data", (data) => {
                        send(ws, {
                            type: "output",
                            data: data.toString("base64")
                        });
                    });

                    channel.stderr.on("data", (data) => {
                        send(ws, {
                            type: "output",
                            data: data.toString("base64")
                        });
                    });

                    channel.on("close", () => {
                        if (ws.readyState === WebSocket.OPEN) {
                            ws.close();
                        }
                    });
                });
            });

            ssh.on("error", (err) => {
                send(ws, {
                    type: "error",
                    message: err.message
                });

                ws.close();
            });

            ssh.connect({
                host: "127.0.0.1",
                port: 22,
                username: message.username,
                password: message.password,
                readyTimeout: 15000,

                hostVerifier: (key) => {
                    const fingerprint = "SHA256:" +
                        createHash("sha256")
                            .update(key)
                            .digest("base64")
                            .replace(/=+$/, "");

                    return fingerprint === expectedFingerprint;
                }
            });

            return;
        }

        if (!stream) return;

        if (message.type === "input") {
            if (typeof message.data !== "string") return;

            stream.write(Buffer.from(message.data, "base64"));
        }

        if (message.type === "resize") {
            const cols = Math.max(2, Math.min(500, Number(message.cols) || 80));
            const rows = Math.max(1, Math.min(300, Number(message.rows) || 24));

            stream.setWindow(rows, cols, 0, 0);
        }
    });

    ws.on("close", cleanup);
    ws.on("error", cleanup);
});

export function handleSSHUpgrade(req, socket, head) {
    wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
    });
}
