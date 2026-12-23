import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Document, Packer, PageBreak, Paragraph, TextRun } from "docx";
import JSZip from "jszip";
import PptxGenJS from "pptxgenjs";
import * as XLSX from "xlsx";
import { toBuffer } from "../tobuffer";
import { ConversionError } from "../formats";
import { run } from "./office";

/* ------------------------------------------------------------------
   PDF → DOCX / PPTX / XLSX
   Texte : pdftotext (poppler) en mise en page.  Diapos : pdftoppm,
   une image par page, comme « une image par diapo ».
------------------------------------------------------------------ */

async function withTmp<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function pdfToText(buffer: Buffer): Promise<string> {
  return withTmp("atelier-txt-", async (dir) => {
    const src = path.join(dir, "in.pdf");
    await fs.writeFile(src, buffer);
    const res = await run("pdftotext", ["-layout", "-enc", "UTF-8", src, "-"], {
      timeoutMs: 60000,
      cwd: dir,
    });
    if (res.code !== 0 && !res.out) {
      throw new ConversionError("Impossible d'extraire le texte de ce PDF (image scannée ?).", 422);
    }
    if (!res.out.trim()) {
      throw new ConversionError(
        "Ce PDF ne contient pas de texte sélectionnable (il s'agit probablement d'un scan). Ajoutez une reconnaissance de caractères avant conversion.",
        422
      );
    }
    return res.out;
  });
}

/* ------------------------------ DOCX ------------------------------- */

export async function pdfToDocx(buffer: Buffer): Promise<Buffer> {
  const text = await pdfToText(buffer);
  const pages = text.split("\f");
  const children: Paragraph[] = [];

  pages.forEach((page, pi) => {
    const lines = page.replace(/\r/g, "").split("\n");
    for (const line of lines) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: line || " ", font: "Calibri", size: 22 })],
          spacing: { after: line ? 40 : 120 },
        })
      );
    }
    if (pi < pages.length - 1) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
  });

  const doc = new Document({
    creator: "Atelier de Conversion",
    title: "Document converti depuis PDF",
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [{ properties: {}, children }],
  });

  const out = await Packer.toBuffer(doc);
  return toBuffer(out);
}

/* ------------------------------ XLSX ------------------------------- */

function layoutToRows(text: string): string[][] {
  const rows: string[][] = [];
  for (const raw of text.split("\f").join("\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) continue;
    const cells = line
      .split(/\s{2,}|\t/)
      .map((c) => c.trim())
      .filter((c, i, arr) => !(c === "" && (i === 0 || i === arr.length - 1)));
    if (cells.length === 0) continue;
    rows.push(cells);
  }
  return rows;
}

export async function pdfToXlsx(buffer: Buffer): Promise<Buffer> {
  const text = await pdfToText(buffer);
  const rows = layoutToRows(text);
  if (rows.length === 0) throw new ConversionError("Aucune donnée tabulaire trouvée dans ce PDF.", 422);

  const cols = Math.max(...rows.map((r) => r.length));
  const norm = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));
  const ws = XLSX.utils.aoa_to_sheet(norm);
  ws["!cols"] = Array.from({ length: cols }, (_, c) => ({
    wch: Math.min(46, Math.max(8, ...norm.slice(0, 200).map((r) => (r[c] ?? "").length + 2))),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Données");
  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
  return toBuffer(out);
}

/* ------------------------------ PPTX ------------------------------- */

async function renderPages(buffer: Buffer, dir: string, dpi = 120) {
  const src = path.join(dir, "in.pdf");
  await fs.writeFile(src, buffer);

  const info = await run("pdfinfo", [src], { timeoutMs: 30000, cwd: dir });
  const sizeMatch = info.out.match(/Page size:\s*([\d.]+) x ([\d.]+) pts/);
  const pageW = sizeMatch ? parseFloat(sizeMatch[1]) : 595.28;
  const pageH = sizeMatch ? parseFloat(sizeMatch[2]) : 841.89;

  const res = await run("pdftoppm", ["-r", String(dpi), "-png", src, path.join(dir, "page")], {
    timeoutMs: 120000,
    cwd: dir,
  });
  if (res.code !== 0) throw new ConversionError("Impossible de mettre en page les diapositives de ce PDF.", 422);

  const files = (await fs.readdir(dir))
    .filter((f) => f.startsWith("page-") && f.endsWith(".png"))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (files.length === 0) throw new ConversionError("Ce PDF ne contient aucune page affichable.", 422);

  return { files, dir, pageW, pageH };
}

export async function pdfToPptx(buffer: Buffer, name: string): Promise<Buffer> {
  return withTmp("atelier-ppt-", async (dir) => {
    const { files, pageW, pageH } = await renderPages(buffer, dir, 120);
    const pres = new PptxGenJS();
    const wIn = pageW / 72;
    const hIn = pageH / 72;
    pres.defineLayout({ name: "PAGE", width: Number(wIn.toFixed(2)), height: Number(hIn.toFixed(2)) });
    pres.layout = "PAGE";
    pres.author = "Atelier de Conversion";
    pres.title = name;

    for (const f of files) {
      const data = await fs.readFile(path.join(dir, f));
      const slide = pres.addSlide();
      slide.addImage({
        data: `image/png;base64,${data.toString("base64")}`,
        x: 0,
        y: 0,
        w: wIn,
        h: hIn,
      });
    }

    const out = await pres.write({ outputType: "nodebuffer" });
    return toBuffer(out);
  });
}

export async function pdfToImageZip(
  buffer: Buffer,
  target: "jpg" | "png" | "webp",
  baseName: string
): Promise<{ buffer: Buffer; ext: string }> {
  const sharp = (await import("sharp")).default;
  return withTmp("atelier-img-", async (dir) => {
    const { files } = await renderPages(buffer, dir, 144);
    const zip = new JSZip();
    for (let i = 0; i < files.length; i++) {
      const png = await fs.readFile(path.join(dir, files[i]));
      let data: Buffer = png;
      if (target === "jpg") data = await sharp(png).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
      if (target === "webp") data = await sharp(png).webp({ quality: 88 }).toBuffer();
      zip.file(`${baseName}-page-${String(i + 1).padStart(2, "0")}.${target}`, data);
    }
    if (files.length === 1) {
      const only = await fs.readFile(path.join(dir, files[0]));
      let data: Buffer = only;
      if (target === "jpg") data = await sharp(only).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
      if (target === "webp") data = await sharp(only).webp({ quality: 88 }).toBuffer();
      return { buffer: data, ext: target };
    }
    const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    return { buffer: Buffer.from(out), ext: "zip" };
  });
}
