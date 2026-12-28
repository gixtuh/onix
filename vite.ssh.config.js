
import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
    root: path.resolve("ssh-ui"),
    base: "/ssh/",
    publicDir: false,

    build: {
        outDir: path.resolve("public/ssh"),
        emptyOutDir: true
    }
});
