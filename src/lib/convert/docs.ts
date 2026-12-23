import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { ConversionError } from "../formats";
import { safeText } from "./images";

const A4 = { w: 595.28, h: 841.89 };
const PAPER = rgb(0.957, 0.937, 0.898);
const INK = rgb(0.086, 0.075, 0.059);
const FLUO = rgb(1, 0.302, 0.11);
const MUTE = rgb(0.55, 0.51, 0.47);

/* ---------------------- TEXTE / HTML → PDF --------------------------- */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  eacute: "é", egrave: "è", ecirc: "ê", agrave: "à", ccedil: "ç",
  ugrave: "ù", ucirc: "û", ocirc: "ô", acirc: "â", icirc: "î",
  euro: "€", hellip: "…", mdash: "—", ndash: "–", rsquo: "'", lsquo: "'",
  ldquo: "«", rdquo: "»", copy: "©", deg: "°", trade: "™",
};

function decodeEntities(s: string) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

/** HTML → texte lisible (on garde la structure de paragraphe). */
export function htmlToText(html: string): string {
  let s = html.replace(/<\s*(script|style|noscript|svg)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ");
  s = s.replace(/<\s*br\s*\/?\s*>/gi, "\n");
  s = s.replace(/<\s*\/\s*(p|div|section|article|header|footer|li|h[1-6]|tr|blockquote)\s*>/gi, "\n");
  s = s.replace(/<\s*li[^>]*>/gi, "  • ");
  s = s.replace(/<\s*tr[^>]*>/gi, "\n");
  s = s.replace(/<\s*t[dh][^>]*>/gi, "   ");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/\r/g, "");
  s = s.replace(/[ \t]+/g, " ");
  s = s.replace(/ *\n */g, "\n");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of raw.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(safeText(candidate), size) <= maxW) {
        line = candidate;
      } else {
        if (line) out.push(line);
        // mot trop long : on le coupe caractère par caractère
        let chunk = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(safeText(chunk + ch), size) > maxW) {
            out.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        line = chunk;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

export async function textToPdf(text: string, title: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const size = 10.5;
  const leading = 15;
  const margin = 56;
  const maxW = A4.w - margin * 2;
  const lines = wrap(text, font, size, maxW);

  let page = doc.addPage([A4.w, A4.h]);
  let y = A4.h - margin;

  const drawChrome = (p: PDFPage, n: number) => {
    p.drawRectangle({ x: 0, y: 0, width: A4.w, height: A4.h, color: PAPER });
    p.drawLine({
      start: { x: margin, y: A4.h - 40 },
      end: { x: A4.w - margin, y: A4.h - 40 },
      thickness: 1.4,
      color: INK,
    });
    const foot = `Atelier de Conversion  ·  page ${n}`;
    p.drawText(safeText(foot), {
      x: margin,
      y: 30,
      size: 7.5,
      font,
      color: MUTE,
    });
    const dot = "•";
    p.drawText(dot, { x: A4.w / 2 - 2, y: A4.h - 34, size: 9, font: bold, color: FLUO });
  };

  // première page : bandeau titre
  drawChrome(page, 1);
  page.drawText(safeText(title.slice(0, 64)), {
    x: margin,
    y: A4.h - 74,
    size: 15,
    font: bold,
    color: INK,
  });
  y = A4.h - 100;

  let pageNo = 1;
  for (const line of lines) {
    if (y < margin + 20) {
      pageNo++;
      page = doc.addPage([A4.w, A4.h]);
      drawChrome(page, pageNo);
      y = A4.h - 64;
    }
    if (line) {
      page.drawText(safeText(line), { x: margin, y, size, font, color: INK, lineHeight: leading });
      y -= leading;
    } else {
      y -= leading / 2;
    }
  }

  return Buffer.from(await doc.save());
}

/* ------------------- TABLEAU (CSV) → PDF ----------------------------- */

function colWidths(rows: string[][], cols: number, avail: number, font: PDFFont, size: number) {
  const max: number[] = [];
  for (let c = 0; c < cols; c++) {
    let m = 0;
    for (const r of rows.slice(0, 400)) m = Math.max(m, font.widthOfTextAtSize(safeText(r[c] ?? ""), size));
    max.push(Math.max(m, 24));
  }
  const total = max.reduce((a, b) => a + b, 0) || 1;
  return max.map((m) => (m / total) * avail);
}

export async function tableToPdf(rows: string[][], title: string): Promise<Buffer> {
  if (rows.length === 0) throw new ConversionError("Ce fichier ne contient aucune ligne exploitable.", 422);
  const cols = Math.max(...rows.map((r) => r.length));
  const norm = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ""));

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const size = 8;
  const rowH = 15;
  const landscape = cols > 5;
  const W = landscape ? A4.h : A4.w;
  const H = landscape ? A4.w : A4.h;
  const margin = 40;
  const avail = W - margin * 2;
  const widths = colWidths(norm, cols, avail, font, size);

  let page = doc.addPage([W, H]);
  let y = H - margin;
  let pageNo = 1;

  const chrome = (p: PDFPage, n: number) => {
    p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: PAPER });
    p.drawText(safeText(title.slice(0, 70)), { x: margin, y: H - 34, size: 12, font: bold, color: INK });
    p.drawLine({ start: { x: margin, y: H - 44 }, end: { x: W - margin, y: H - 44 }, thickness: 1.2, color: INK });
    p.drawText(safeText(`Atelier de Conversion · page ${n}`), { x: margin, y: 24, size: 7, font, color: MUTE });
    return H - 64;
  };

  const drawRow = (cells: string[], header: boolean) => {
    let x = margin;
    const h = header ? rowH + 3 : rowH;
    if (header) {
      page.drawRectangle({ x: margin - 4, y: y - h + 4, width: avail + 8, height: h, color: INK });
    }
    for (let c = 0; c < cols; c++) {
      const w = widths[c];
      let txt = safeText(cells[c] ?? "");
      const f = header ? bold : font;
      while (f.widthOfTextAtSize(txt, size) > w - 6 && txt.length > 1) txt = txt.slice(0, -2);
      if (txt !== safeText(cells[c] ?? "")) txt = txt.slice(0, -1) + "…";
      page.drawText(txt, {
        x: x + 2,
        y: y - 9,
        size,
        font: f,
        color: header ? PAPER : INK,
      });
      x += w;
    }
    if (!header) {
      page.drawLine({
        start: { x: margin, y: y - rowH + 4 },
        end: { x: W - margin, y: y - rowH + 4 },
        thickness: 0.4,
        color: rgb(0.78, 0.74, 0.68),
      });
    }
    y -= h;
  };

  y = chrome(page, pageNo);
  drawRow(norm[0], true);
  for (let i = 1; i < norm.length; i++) {
    if (y < margin + 30) {
      pageNo++;
      page = doc.addPage([W, H]);
      y = chrome(page, pageNo);
      drawRow(norm[0], true);
    }
    drawRow(norm[i], false);
  }

  return Buffer.from(await doc.save());
}
