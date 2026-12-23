import JSZip from "jszip";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import sharp from "sharp";
import { ConversionError } from "../formats";
import { run } from "./office";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const A4 = { w: 595.28, h: 841.89 };
const PAPER = rgb(0.957, 0.937, 0.898);
const INK = rgb(0.086, 0.075, 0.059);
const FLUO = rgb(1, 0.302, 0.11);
const MUTE = rgb(0.55, 0.51, 0.47);

/** Helvetica n'aime pas les caractères hors WinAnsi : on assainit. */
export function safeText(input: string): string {
  const map: Record<string, string> = {
    "\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"',
    "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u20ac": "EUR",
    "\u00a0": " ", "\u2122": "(tm)", "\u00ae": "(r)", "\u00e9": "é",
  };
  return input
    .replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u20ac\u00a0\u2122\u00ae]/g, (c) => map[c] ?? c)
    .replace(/[^\x09\x0a\x0d\x20-\x7e\xc0-\xff]/g, "?");
}

/* ---------------------------- IMAGES → PDF ---------------------------- */

export async function imageToPdf(buffer: Buffer, label: string): Promise<Buffer> {
  let png: Buffer;
  let width: number;
  let height: number;
  try {
    const base = sharp(buffer).rotate();
    const meta = await base.metadata();
    png = await base
      .flatten({ background: "#ffffff" })
      .png({ compressionLevel: 9 })
      .toBuffer();
    width = meta.width ?? 800;
    height = meta.height ?? 600;
    // rotation EXIF éventuelle déjà appliquée par .rotate()
    if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
  } catch {
    throw new ConversionError("Impossible de lire cette image (fichier corrompu ou format non supporté).", 422);
  }

  const landscape = width > height;
  const pageW = landscape ? A4.h : A4.w;
  const pageH = landscape ? A4.w : A4.h;
  const margin = 44;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2 - 26;
  const scale = Math.min(availW / width, availH / height);
  const w = width * scale;
  const h = height * scale;

  const doc = await PDFDocument.create();
  const img = await doc.embedPng(png);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([pageW, pageH]);
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: PAPER });
  page.drawImage(img, {
    x: (pageW - w) / 2,
    y: (pageH - h) / 2 + 8,
    width: w,
    height: h,
  });
  page.drawLine({
    start: { x: margin, y: 34 },
    end: { x: pageW - margin, y: 34 },
    thickness: 0.6,
    color: MUTE,
  });
  const footer = safeText(`${label}  —  Atelier de Conversion`);
  page.drawText(footer, { x: margin, y: 22, size: 7.5, font, color: MUTE });
  const num = "1 / 1";
  page.drawText(num, {
    x: pageW - margin - font.widthOfTextAtSize(num, 7.5),
    y: 22,
    size: 7.5,
    font,
    color: MUTE,
  });

  return Buffer.from(await doc.save());
}

/* ------------------------- IMAGES → IMAGES --------------------------- */

export async function imageConvert(buffer: Buffer, target: string): Promise<Buffer> {
  try {
    const img = sharp(buffer).rotate();
    if (target === "jpg" || target === "jpeg")
      return await img.flatten({ background: "#ffffff" }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    if (target === "png")
      return await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
    if (target === "webp") return await img.webp({ quality: 88, effort: 4 }).toBuffer();
    throw new ConversionError(`Format d'image non pris en charge : ${target}.`, 400);
  } catch (e) {
    if (e instanceof ConversionError) throw e;
    throw new ConversionError(
      "Impossible de convertir cette image : le fichier est peut-être corrompu.",
      422
    );
  }
}

/* --------------------------- PDF → IMAGES ---------------------------- */

export async function pdfToImages(buffer: Buffer, target: "jpg" | "png" | "webp") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "atelier-ppm-"));
  try {
    const src = path.join(dir, "page.pdf");
    await fs.writeFile(src, buffer);
    const fmt = target === "jpg" ? "jpeg" : "png";
    const args = ["-r", "144", `-${fmt}`];
    if (target === "jpg") args.push("-jpegopt", "quality=90");
    args.push(src, path.join(dir, "p"));
    const res = await run("pdftoppm", args, { timeoutMs: 90000, cwd: dir });
    if (res.code !== 0) throw new ConversionError("Impossible de rendre les pages de ce PDF.", 422);

    const files = (await fs.readdir(dir))
      .filter((f) => f.startsWith("p-"))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (files.length === 0) throw new ConversionError("Ce PDF ne contient aucune page affichable.", 422);

    const outputs: { name: string; data: Buffer }[] = [];
    for (const f of files) {
      let data = await fs.readFile(path.join(dir, f));
      if (target === "webp") data = await sharp(data).webp({ quality: 88 }).toBuffer();
      outputs.push({ name: `page-${String(outputs.length + 1).padStart(2, "0")}.${target}`, data });
    }

    if (outputs.length === 1) return { buffer: outputs[0].data, ext: target };
    const zip = new JSZip();
    outputs.forEach((o) => zip.file(o.name, o.data));
    return {
      buffer: (await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })) as Buffer,
      ext: "zip",
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
