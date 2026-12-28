import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./style.css";

const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: "monospace",
    fontSize: 14,
    scrollback: 5000,
    theme: {
        background: "#000000",
        foreground: "#ffffff",
        cursor: "#ffffff"
    }
});

const fit = new FitAddon();

terminal.loadAddon(fit);
terminal.open(document.getElementById("terminal"));
fit.fit();

const socket = new WebSocket(
    `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ssh`
);

let state = "username";
let username = "";
let password = "";
let connected = false;
let redirecting = false;

function redirectHome() {
    if (redirecting) return;

    redirecting = true;
    window.location.href = "/";
}

function encodeBase64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";

    for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }

    return btoa(binary);
}

function send(message) {
    if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
    }
}

socket.addEventListener("open", () => {
    terminal.write("login as: ");
});

function submitCredentials() {
    state = "connecting";

    terminal.write("\r\nConnecting...\r\n");

    send({
        type: "connect",
        username,
        password,
        cols: terminal.cols,
        rows: terminal.rows
    });

    password = "";
}

terminal.onData((data) => {
    if (connected) {
        send({
            type: "input",
            data: encodeBase64(data)
        });

        return;
    }

    if (state !== "username" && state !== "password") return;

    for (const char of data) {
        if (char === "\r") {
            terminal.write("\r\n");

            if (state === "username") {
                if (!username.trim()) {
                    terminal.write("login as: ");
                    continue;
                }

                state = "password";
                terminal.write(`${username}@gixtuh's password: `);
            } else {
                submitCredentials();
            }

            continue;
        }

        if (char === "\u007f" || char === "\b") {
            if (state === "username" && username.length) {
                username = username.slice(0, -1);
                terminal.write("\b \b");
            } else if (state === "password" && password.length) {
                password = password.slice(0, -1);
            }

            continue;
        }

        if (char === "\u0003") {
            username = "";
            password = "";
            state = "username";
            terminal.write("^C\r\nlogin as: ");
            continue;
        }

        if (char >= " " && char !== "\u007f") {
            if (state === "username") {
                username += char;
                terminal.write(char);
            } else {
                password += char;
            }
        }
    }
});

socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);

    if (message.type === "connected") {
        connected = true;
        state = "connected";
        password = "";

        send({
            type: "resize",
            cols: terminal.cols,
            rows: terminal.rows
        });
    }

    if (message.type === "output") {
        const binary = atob(message.data);

        const bytes = Uint8Array.from(
            binary,
            char => char.charCodeAt(0)
        );

        terminal.write(bytes);
    }

    if (message.type === "error") {
        terminal.write(
            `\r\n\x1b[31m${message.message}\x1b[0m\r\n`
        );

        password = "";
        redirectHome();
    }
});

socket.addEventListener("close", () => {
    connected = false;
    terminal.write("\r\n\x1b[90mConnection closed.\x1b[0m\r\n");
    redirectHome();
});

socket.addEventListener("error", () => {
    terminal.write("\r\n\x1b[31mWebSocket connection failed.\x1b[0m\r\n");
    redirectHome();
});

terminal.onResize(({ cols, rows }) => {
    if (connected) {
        send({ type: "resize", cols, rows });
    }
});

window.addEventListener("resize", () => fit.fit());