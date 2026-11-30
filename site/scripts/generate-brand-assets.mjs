import sharp from "sharp";
import { writeFile } from "node:fs/promises";

const source = new URL("../assets/strivon-owl.png", import.meta.url);
const root = new URL("../", import.meta.url);
const mark = await sharp(source.pathname).trim().toBuffer();
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

function resize(size, inset = 0) {
  return sharp(mark)
    .resize(size - inset * 2, size - inset * 2, { fit: "contain", background: transparent })
    .extend({ top: inset, bottom: inset, left: inset, right: inset, background: transparent });
}

await Promise.all([
  resize(512, 8).webp({ quality: 95 }).toFile(new URL("public/logo-owl.webp", root).pathname),
  resize(512, 16).png().toFile(new URL("src/app/icon.png", root).pathname),
  // Home-screen icons require an opaque canvas and more breathing room.
  resize(180, 18).flatten({ background: "#f8f6f1" }).png().toFile(new URL("src/app/apple-icon.png", root).pathname),
  resize(192, 6).png().toFile(new URL("public/icon-192.png", root).pathname),
]);

const sizes = [16, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(size => resize(size, Math.max(1, Math.round(size / 32))).ensureAlpha().png().toBuffer()));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => {
  const start = 6 + index * 16;
  header[start] = size === 256 ? 0 : size;
  header[start + 1] = size === 256 ? 0 : size;
  header.writeUInt16LE(1, start + 4);
  header.writeUInt16LE(32, start + 6);
  header.writeUInt32LE(images[index].length, start + 8);
  header.writeUInt32LE(offset, start + 12);
  offset += images[index].length;
});
await writeFile(new URL("src/app/favicon.ico", root), Buffer.concat([header, ...images]));
