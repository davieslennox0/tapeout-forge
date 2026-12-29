// Builds the npm package: one ESM file bundling packages/cli (with @forgeout/core, @forgeout/chain,
// @forgeout/silicon and js-sha3 inlined), plus the data files the CLI reads at runtime.
// Runs on `pnpm build` and before `npm pack` / `npm publish` (prepack). No install-time scripts.
import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(pkg, "..", "..");
const dist = join(pkg, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "data"), { recursive: true });

await build({
  entryPoints: [join(repo, "packages/cli/src/index.ts")],
  outfile: join(dist, "forgeout.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  packages: "bundle", // inline every dependency, including js-sha3
  sourcemap: false,
  minify: false,
  legalComments: "none",
  logLevel: "warning",
});

// Data the CLI reads at runtime (see dataFile() in packages/cli/src/index.ts).
copyFileSync(join(repo, "docs/FABX-REPLAY.md"), join(dist, "data/FABX-REPLAY.md"));
copyFileSync(join(repo, "packages/core/scripts/tasks.json"), join(dist, "data/tasks.json"));
// The optional ABC step (used only when yosys-abc is on PATH): the helper and its genlib, which must sit together.
copyFileSync(join(repo, "packages/core/scripts/abc_map.py"), join(dist, "data/abc_map.py"));
copyFileSync(join(repo, "packages/core/scripts/nand.genlib"), join(dist, "data/nand.genlib"));

// Licence files that npm ships at the package root.
copyFileSync(join(repo, "LICENSE"), join(pkg, "LICENSE"));
copyFileSync(join(repo, "NOTICE"), join(pkg, "NOTICE"));

console.log("built dist/forgeout.mjs and dist/data/");
