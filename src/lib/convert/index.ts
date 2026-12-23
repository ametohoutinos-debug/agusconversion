import {
  ConversionError,
  MIME_BY_EXT,
  detect,
  outputsFor,
  type Detection,
} from "../formats";
import { htmlToText, textToPdf, tableToPdf } from "./docs";
import { imageConvert, imageToPdf } from "./images";
import { pdfToDocx, pdfToImageZip, pdfToText, pdfToXlsx } from "./frompdf";
import { convertMedia } from "./media";
import { officeToPdf, pdfToPptxEditable } from "./office";
import { sheetToCsv, sheetToPdf, sheetToXlsx } from "./sheets";

export interface ConvertOutput {
  buffer: Buffer;
  ext: string;
  mime: string;
}

/** Décode un fichier texte en tenant compte de l'encodage réel. */
export function decodeText(buffer: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return buffer.toString("latin1");
  }
}

function baseName(filename: string): string {
  const clean = filename.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}\-_ ]/gu, "").trim();
  return (clean || "document").slice(0, 60);
}

/** Vérifie que la conversion demandée existe bien dans le catalogue. */
export function assertTarget(detection: Detection, target: string) {
  const opts = outputsFor(detection.kind);
  if (!opts.some((o) => o.ext === target)) {
    throw new ConversionError(
      `Conversion ${detection.ext.toUpperCase()} → ${target.toUpperCase()} indisponible. Formats proposés : ${opts
        .map((o) => o.ext.toUpperCase())
        .join(", ")}.`,
      400
    );
  }
}

/** Cœur du moteur : un tampon + une cible → le fichier converti. */
export async function convert(
  buffer: Buffer,
  filename: string,
  target: string
): Promise<{ output: ConvertOutput; detection: Detection }> {
  const detection = detect(buffer, filename);
  assertTarget(detection, target);
  const base = baseName(filename);
  const out = (b: Buffer | Promise<Buffer>, ext: string): ConvertOutput => ({
    buffer: b as Buffer,
    ext,
    mime: MIME_BY_EXT[ext] ?? "application/octet-stream",
  });

  switch (detection.kind) {
    case "word":
    case "slides": {
      // Word et PowerPoint passent d'abord par un PDF, puis vers le format demandé.
      const pdf = (await officeToPdf(buffer, detection.ext)) as Buffer;
      if (target === "docx") return { output: out(await pdfToDocx(pdf), "docx"), detection };
      if (target === "pptx") return { output: out(await pdfToPptxEditable(pdf), "pptx"), detection };
      if (target === "xlsx") return { output: out(await pdfToXlsx(pdf), "xlsx"), detection };
      return { output: out(pdf, "pdf"), detection };
    }

    case "sheet": {
      if (target === "csv") return { output: out(sheetToCsv(buffer, detection.ext), "csv"), detection };
      if (target === "xlsx") return { output: out(sheetToXlsx(buffer, detection.ext), "xlsx"), detection };
      const pdf = (await sheetToPdf(buffer, detection.ext, base)) as Buffer;
      if (target === "docx") return { output: out(await pdfToDocx(pdf), "docx"), detection };
      if (target === "pptx") return { output: out(await pdfToPptxEditable(pdf), "pptx"), detection };
      return { output: out(pdf, "pdf"), detection };
    }

    case "image": {
      if (target === "pdf") return { output: out(await imageToPdf(buffer, base), "pdf"), detection };
      return { output: out(await imageConvert(buffer, target), target), detection };
    }

    case "pdf": {
      if (target === "docx") return { output: out(await pdfToDocx(buffer), "docx"), detection };
      if (target === "pptx") return { output: out(await pdfToPptxEditable(buffer), "pptx"), detection };
      if (target === "xlsx") return { output: out(await pdfToXlsx(buffer), "xlsx"), detection };
      const res = await pdfToImageZip(buffer, target as "jpg" | "png" | "webp", base);
      return { output: { buffer: res.buffer, ext: res.ext, mime: res.ext === "zip" ? "application/zip" : MIME_BY_EXT[res.ext] }, detection };
    }

    case "text": {
      const raw = decodeText(buffer);
      const content = detection.ext === "html" ? htmlToText(raw) : raw;
      if (target === "pdf") return { output: out(await textToPdf(content, base), "pdf"), detection };
      // CSV déclaré en entrée : on compose un tableau
      const rows = raw.split(/\r?\n/).filter(Boolean).map((l) => l.split(/\s*;\s*|\t|,(?=\s*[^"])/));
      return { output: out(await tableToPdf(rows, base), "pdf"), detection };
    }

    case "audio":
    case "video":
      return { output: out(await convertMedia(buffer, detection.ext, target), target), detection };

    default:
      throw new ConversionError("Type de fichier non pris en charge.", 400);
  }
}
