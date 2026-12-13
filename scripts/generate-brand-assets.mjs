// Rebuild derived icons from the approved, untouched SVG. No network access.
// sharp is already supplied by Next.js; no additional dependency is required.
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, copyFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");
const root = fileURLToPath(new URL("../", import.meta.url));
const source = await readFile(path.join(root, "public/logo/hegon-symbol.svg"));
const graphite = "#0E0E11";

// Preserve the two replaced assets once, so regeneration cannot erase rollback copies.
const legacy = path.join(root, "public/logo/legacy");
await mkdir(legacy, { recursive: true });
for (const [from, to] of [["src/app/favicon.ico", "app-favicon.ico"], ["src/app/icon.png", "app-icon.png"]]) {
  const destination = path.join(legacy, to);
  try { await access(destination); }
  catch { await copyFile(path.join(root, from), destination); }
}

// PNG frames in a multi-resolution ICO: preserve transparency at tab sizes.
const sizes = [16, 32, 48];
const frames = await Promise.all(sizes.map(size => sharp(source, { density: 384 }).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + frames.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach((frame, i) => {
  const entry = 6 + i * 16;
  header[entry] = sizes[i];
  header[entry + 1] = sizes[i];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(frame.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += frame.length;
});
await writeFile(path.join(root, "src/app/favicon.ico"), Buffer.concat([header, ...frames]));

// Optically centre the complete master viewBox; keep safe space for OS icon masks.
for (const [size, file] of [[512, "icon.png"], [180, "apple-icon.png"]]) {
  const markSize = Math.round(size * 0.8);
  const mark = await sharp(source, { density: 384 }).resize(markSize, markSize).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: graphite } })
    .composite([{ input: mark, gravity: "centre" }])
    .removeAlpha().png()
    .toFile(path.join(root, "src/app", file));
}
console.log("Generated favicon (16/32/48), application icon (512), Apple icon (180) from the master SVG.");
