import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");
const sourceDirectory = path.join(rootDirectory, "src", "web");
const outputDirectory = path.join(rootDirectory, "dist", "web");
const assetsDirectory = path.join(outputDirectory, "assets");

const REQUIRED_FILES = [
    { from: "index.html", to: "index.html" },
    { from: "styles.css", to: path.join("assets", "styles.css") },
    { from: "app.js", to: path.join("assets", "app.js") },
];

fs.rmSync(outputDirectory, { recursive: true, force: true });
fs.mkdirSync(assetsDirectory, { recursive: true });

for(const entry of REQUIRED_FILES) {
    const sourcePath = path.join(sourceDirectory, entry.from);
    const targetPath = path.join(outputDirectory, entry.to);
    if(fs.existsSync(sourcePath) == false) {
        throw new Error(`Missing web source asset: ${sourcePath}`);
    }
    fs.copyFileSync(sourcePath, targetPath);
}

process.stdout.write(`Built concos web assets into ${outputDirectory}\n`);
