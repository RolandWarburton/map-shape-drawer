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

await esbuild.build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  outdir: "dist",
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "react",
  minify: true,
  loader: { ".png": "dataurl", ".gif": "dataurl" },
  plugins: [cssImagePlugin, ...denoPlugins()],
});

esbuild.stop();

await Deno.copyFile("sw.js", "dist/sw.js");
await Deno.copyFile("src/style.css", "dist/style.css");
await Deno.copyFile("index.html", "dist/index.html");
