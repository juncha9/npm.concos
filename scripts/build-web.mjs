import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");

// node scripts/build-web.mjs [folder]: dist/web, as the config says, unless a folder is given; the folder is emptied first
const outputDirectory = process.argv[2];

await build({
    configFile: path.resolve(rootDirectory, "vite.web.config.ts"),
    build: outputDirectory == null ? {} : { outDir: path.resolve(outputDirectory) },
});
