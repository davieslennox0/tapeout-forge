import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";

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

// DeWEB build (VITE_BASE=./) leaves out Guess the circuit and the Private page, and the files only they use
// (CRS, the guess puzzle, the circuit). Storing about 8 MB of CRS onchain would cost gas, so the DeWEB
// build links to forgeout.xyz for those pages instead. The ordinary build is unchanged.
const DEWEB = process.env.VITE_BASE === "./";
const DEWEB_LEFT_OUT_PAGES = ["guess", "private"];
const DEWEB_LEFT_OUT_FILES = ["crs", "guess", "circuits"];
const FORGEOUT_SITE = "https://forgeout.xyz";
const DEWEB_NOTICE = `<aside class="deweb-notice" style="max-width:1040px;margin:24px auto;padding:16px 24px;border:1px solid #3A4149;border-radius:12px;font:15px/1.5 system-ui,sans-serif;color:#B7BEC4">Guess the circuit and the Private page are not in this onchain copy. They run on <a href="${FORGEOUT_SITE}" style="color:#E0904F">forgeout.xyz</a>.</aside>`;
let outDir = "dist";
const dewebExclusions = {
  name: "forgeout-deweb-exclusions",
  configResolved(config: { build: { outDir: string }; root: string }) {
    outDir = config.build.outDir.startsWith("/") ? config.build.outDir : fileURLToPath(new URL(config.build.outDir, `file://${config.root}/`));
  },
  transformIndexHtml(html: string) {
    if (!DEWEB) return html;
    const links = html.replace(/href="(guess|private)\.html"/g, (_m, page: string) => `href="${FORGEOUT_SITE}/${page}.html"`);
    return links.replace("</body>", `${DEWEB_NOTICE}</body>`);
  },
  closeBundle() {
    if (!DEWEB) return;
    for (const d of DEWEB_LEFT_OUT_FILES) rmSync(`${outDir}/${d}`, { recursive: true, force: true });
    for (const p of DEWEB_LEFT_OUT_PAGES) rmSync(`${outDir}/${p}.html`, { force: true });
  },
};

export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [threadsStub, dewebExclusions],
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
      input: Object.fromEntries(
        Object.entries({
          main: "./index.html",
          benchmarks: "./benchmarks.html",
          verify: "./verify.html",
          guess: "./guess.html",
          private: "./private.html",
        }).filter(([name]) => !(DEWEB && DEWEB_LEFT_OUT_PAGES.includes(name)))
          .map(([name, file]) => [name, fileURLToPath(new URL(file, import.meta.url))]),
      ),
    },
  },
});
