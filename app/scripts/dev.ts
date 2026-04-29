import * as esbuild from "esbuild";
import { denoPlugins } from "@luca/esbuild-deno-loader";
import * as path from "node:path";

const cssImagePlugin: esbuild.Plugin = {
  name: "css-image-resolver",
  setup(build) {
    build.onResolve({ filter: /\.(png|gif|jpg|jpeg|svg)$/ }, (args) => {
      if (args.kind === "url-token" && args.importer) {
        return { path: path.resolve(path.dirname(args.importer), args.path) };
      }
    });
  },
};

async function copyAssets() {
  await Deno.mkdir("dist", { recursive: true });
  await Deno.copyFile("index.html", "dist/index.html");
  await Deno.copyFile("src/style.css", "dist/style.css");
  await Deno.copyFile("sw.js", "dist/sw.js");
}

const ctx = await esbuild.context({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  outdir: "dist",
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "react",
  sourcemap: true,
  loader: { ".png": "dataurl", ".gif": "dataurl" },
  plugins: [cssImagePlugin, ...denoPlugins()],
});

let rebuilding = false;
let rebuildQueued = false;

async function rebuild(reason: string) {
  if (rebuilding) {
    rebuildQueued = true;
    return;
  }

  rebuilding = true;

  try {
    await copyAssets();
    await ctx.rebuild();
    console.log(`Rebuilt (${reason})`);
  } catch (error) {
    console.error(`Rebuild failed (${reason})`);
    console.error(error);
  } finally {
    rebuilding = false;
  }

  if (rebuildQueued) {
    rebuildQueued = false;
    await rebuild("queued changes");
  }
}

await rebuild("startup");
await ctx.serve({ servedir: "dist", port: 5173, host: "0.0.0.0" });

console.log("Dev server running at http://0.0.0.0:5173");

const watchedPaths = ["src", "index.html", "sw.js", "deno.json"];

async function* walkFiles(path: string): AsyncGenerator<string> {
  const stat = await Deno.stat(path);

  if (stat.isFile) {
    yield path;
    return;
  }

  for await (const entry of Deno.readDir(path)) {
    const childPath = `${path}/${entry.name}`;

    if (entry.isDirectory) {
      yield* walkFiles(childPath);
    } else if (entry.isFile) {
      yield childPath;
    }
  }
}

async function snapshotFiles() {
  const snapshot = new Map<string, string>();

  for (const path of watchedPaths) {
    try {
      for await (const filePath of walkFiles(path)) {
        const stat = await Deno.stat(filePath);
        snapshot.set(filePath, `${stat.mtime?.getTime() ?? 0}:${stat.size}`);
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) {
        throw error;
      }
    }
  }

  return snapshot;
}

function snapshotsMatch(
  previous: Map<string, string>,
  next: Map<string, string>,
) {
  if (previous.size !== next.size) {
    return false;
  }

  for (const [path, fingerprint] of previous) {
    if (next.get(path) !== fingerprint) {
      return false;
    }
  }

  return true;
}

let previousSnapshot = await snapshotFiles();
let scanning = false;

setInterval(async () => {
  if (scanning) {
    return;
  }

  scanning = true;

  try {
    const nextSnapshot = await snapshotFiles();

    if (!snapshotsMatch(previousSnapshot, nextSnapshot)) {
      previousSnapshot = nextSnapshot;
      await rebuild("file changes");
    }
  } catch (error) {
    console.error("Failed to scan for file changes");
    console.error(error);
  } finally {
    scanning = false;
  }
}, 500);
