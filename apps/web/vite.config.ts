import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// equivalence.ts's execSync(`which <bin>`) and optimize.ts's ABC integration (execFileSync,
// plus fs/os/path/url for its temp-file round-trip) are Node-only availability probes for
// optional external tools (SAT binary / yosys-abc, BUILD.md 1.5/1b.1 "never required") -
// genuinely dead code in-browser, already gated behind try/catch that falls back gracefully
// when the tool is simply missing from PATH (exactly what happens here). Aliased to tiny
// throw-stubs so Vite/Rollup can statically bundle the named imports rather than failing.
// VITE_BASE=./ for a DeWEB build (relative asset paths; the gateway doesn't serve from a real
// root), matching the convention used by sibling TapeOut Accelerate projects (e.g. proofdrop's
// `VITE_BASE=./ pnpm build`). Defaults to "/" for the ordinary forgeout.xyz build, unchanged.
// bb.js's threaded wasm bundle (4 MB) is never used: the page is single-threaded. Resolve its import to
// a stub so the bundle is not built or downloaded (see src/stubs/barretenberg-threads.ts).
const threadsStub = {
  name: "forgeout-no-threads-bundle",
  enforce: "pre" as const,
  resolveId(source: string) {
    if (/barretenberg-threads\.js$/.test(source)) return fileURLToPath(new URL("./src/stubs/barretenberg-threads.ts", import.meta.url));
    return null;
  },
};

export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [threadsStub],
  // Workers are ES modules: bb.js uses dynamic imports, which IIFE workers cannot code-split.
  worker: { format: "es", plugins: () => [threadsStub] },
  resolve: {
    alias: [
      { find: "node:child_process", replacement: fileURLToPath(new URL("./src/stubs/child_process.ts", import.meta.url)) },
      { find: "node:fs", replacement: fileURLToPath(new URL("./src/stubs/fs.ts", import.meta.url)) },
      { find: "node:os", replacement: fileURLToPath(new URL("./src/stubs/os.ts", import.meta.url)) },
      { find: "node:path", replacement: fileURLToPath(new URL("./src/stubs/path.ts", import.meta.url)) },
      { find: "node:url", replacement: fileURLToPath(new URL("./src/stubs/url.ts", import.meta.url)) },
    ],
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        benchmarks: fileURLToPath(new URL("./benchmarks.html", import.meta.url)),
        verify: fileURLToPath(new URL("./verify.html", import.meta.url)),
        guess: fileURLToPath(new URL("./guess.html", import.meta.url)),
        private: fileURLToPath(new URL("./private.html", import.meta.url)),
      },
    },
  },
});
