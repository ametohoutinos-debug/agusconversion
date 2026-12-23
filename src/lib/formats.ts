import path from "node:path";

/* ------------------------------------------------------------------
   Catalogue des formats + détection réelle du type (octets magiques).
   On ne fait jamais confiance au seul nom de fichier.
------------------------------------------------------------------ */

export type Kind =
  | "word"
  | "slides"
  | "sheet"
  | "image"
  | "pdf"
  | "text"
  | "audio"
  | "video";

export interface Detection {
  kind: Kind;
  ext: string;
  mime: string;
  /** Nom français du type, affiché dans le bordereau */
  label: string;
}

export interface OutputOption {
  ext: string;
  /** Nom complet affiché dans le tableau des sorties */
  label: string;
  /** Moteur de conversion, affiché en petite capitale */
  via: string;
}

export const MAX_BYTES = 50 * 1024 * 1024; // 50 Mo

export class ConversionError extends Error {
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ConversionError";
    this.status = status;
  }
  status: number;
}

const ext = (name: string) => path.extname(name).slice(1).toLowerCase();

function startsWith(buf: Buffer, bytes: number[], offset = 0) {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

function ascii(buf: Buffer, from: number, len: number) {
  return buf.subarray(from, from + len).toString("latin1");
}

function includes(buf: Buffer, s: string) {
  return buf.includes(s, 0, "latin1");
}

function includesUtf16(buf: Buffer, s: string) {
  return buf.includes(Buffer.from(s, "utf16le"));
}

/** Contenu textuel raisonnable ? (pas de NUL, peu de octets de contrôle) */
function looksTextual(buf: Buffer) {
  const probe = buf.subarray(0, Math.min(buf.length, 8000));
  if (probe.includes(0)) return false;
  let weird = 0;
  for (const b of probe) {
    if (b < 9 || (b > 13 && b < 32)) weird++;
  }
  return weird / probe.length < 0.05;
}

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const AUDIO_EXT = new Set(["mp3", "wav", "m4a", "aac", "ogg", "oga", "flac", "opus", "wma"]);
const VIDEO_EXT = new Set(["mp4", "mov", "webm", "mkv", "avi", "m4v", "mpg", "mpeg", "wmv", "flv"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp", "tif", "tiff"]);
const WORD_EXT = new Set(["doc", "docx", "odt", "rtf"]);
const SLIDES_EXT = new Set(["ppt", "pptx", "odp"]);
const SHEET_EXT = new Set(["xls", "xlsx", "ods", "csv"]);
const TEXT_EXT = new Set(["txt", "html", "htm", "md", "csv", "log", "json", "xml"]);

/** Détection du type réel à partir des octets, avec repli sur l'extension. */
export function detect(buffer: Buffer, filename: string): Detection {
  const e = ext(filename) || "inconnu";

  const fail = (): never => {
    throw new ConversionError(
      `Format d'entrée non reconnu pour « ${filename} ». Formats acceptés : documents Word, PowerPoint, Excel, images, PDF, texte, audio et vidéo.`
    );
  };

  // --- PDF ---
  if (startsWith(buffer, [0x25, 0x50, 0x44, 0x46])) {
    return { kind: "pdf", ext: "pdf", mime: "application/pdf", label: "Document PDF" };
  }

  // --- Images ---
  if (startsWith(buffer, PNG))
    return { kind: "image", ext: "png", mime: "image/png", label: "Image PNG" };
  if (startsWith(buffer, [0xff, 0xd8, 0xff]))
    return { kind: "image", ext: "jpg", mime: "image/jpeg", label: "Image JPEG" };
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 4) === "WEBP")
    return { kind: "image", ext: "webp", mime: "image/webp", label: "Image WebP" };
  if (ascii(buffer, 0, 3) === "GIF")
    return { kind: "image", ext: "gif", mime: "image/gif", label: "Image GIF" };
  if (ascii(buffer, 4, 4) === "ftyp" && ascii(buffer, 8, 4) === "avif")
    return { kind: "image", ext: "avif", mime: "image/avif", label: "Image AVIF" };

  // --- Fichiers Office / OpenDocument (conteneurs ZIP) ---
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04])) {
    if (includes(buffer, "word/document.xml"))
      return { kind: "word", ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Document Word (DOCX)" };
    if (includes(buffer, "ppt/presentation.xml"))
      return { kind: "slides", ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "Présentation PowerPoint (PPTX)" };
    if (includes(buffer, "xl/workbook.xml"))
      return { kind: "sheet", ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Classeur Excel (XLSX)" };
    if (includes(buffer, "opendocument.text"))
      return { kind: "word", ext: "odt", mime: "application/vnd.oasis.opendocument.text", label: "Document OpenDocument (ODT)" };
    if (includes(buffer, "opendocument.presentation"))
      return { kind: "slides", ext: "odp", mime: "application/vnd.oasis.opendocument.presentation", label: "Présentation OpenDocument (ODP)" };
    if (includes(buffer, "opendocument.spreadsheet"))
      return { kind: "sheet", ext: "ods", mime: "application/vnd.oasis.opendocument.spreadsheet", label: "Classeur OpenDocument (ODS)" };
    // ZIP générique : on retient l'extension déclarée si elle est connue
    if (WORD_EXT.has(e)) return { kind: "word", ext: e, mime: "application/zip", label: "Document Word" };
    if (SLIDES_EXT.has(e)) return { kind: "slides", ext: e, mime: "application/zip", label: "Présentation PowerPoint" };
    if (SHEET_EXT.has(e)) return { kind: "sheet", ext: e, mime: "application/zip", label: "Classeur Excel" };
    return fail();
  }

  // --- Anciens formats OLE2 (DOC, XLS, PPT) ---
  if (startsWith(buffer, OLE)) {
    if (includesUtf16(buffer, "WordDocument") || includes(buffer, "WordDocument"))
      return { kind: "word", ext: e === "doc" ? "doc" : "doc", mime: "application/msword", label: "Document Word (DOC)" };
    if (includesUtf16(buffer, "PowerPoint Document") || includes(buffer, "PowerPoint Document"))
      return { kind: "slides", ext: "ppt", mime: "application/vnd.ms-powerpoint", label: "Présentation PowerPoint (PPT)" };
    if (includesUtf16(buffer, "Workbook") || includesUtf16(buffer, "Book") || includes(buffer, "Workbook"))
      return { kind: "sheet", ext: e === "xls" ? "xls" : "xls", mime: "application/vnd.ms-excel", label: "Classeur Excel (XLS)" };
    if (SHEET_EXT.has(e)) return { kind: "sheet", ext: "xls", mime: "application/vnd.ms-excel", label: "Classeur Excel (XLS)" };
    if (SLIDES_EXT.has(e)) return { kind: "slides", ext: "ppt", mime: "application/vnd.ms-powerpoint", label: "Présentation PowerPoint (PPT)" };
    return { kind: "word", ext: "doc", mime: "application/msword", label: "Document Word (DOC)" };
  }

  // --- Audio / vidéo ---
  if (ascii(buffer, 0, 3) === "ID3" || startsWith(buffer, [0xff, 0xfb]) || startsWith(buffer, [0xff, 0xf3]) || startsWith(buffer, [0xff, 0xf2]))
    return { kind: "audio", ext: "mp3", mime: "audio/mpeg", label: "Audio MP3" };
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 4) === "WAVE")
    return { kind: "audio", ext: "wav", mime: "audio/wav", label: "Audio WAV" };
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 3) === "AVI")
    return { kind: "video", ext: "avi", mime: "video/x-msvideo", label: "Vidéo AVI" };
  if (ascii(buffer, 0, 4) === "OggS")
    return { kind: "audio", ext: "ogg", mime: "audio/ogg", label: "Audio OGG" };
  if (ascii(buffer, 0, 4) === "fLaC")
    return { kind: "audio", ext: "flac", mime: "audio/flac", label: "Audio FLAC" };
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
    if (e === "webm") return { kind: "video", ext: "webm", mime: "video/webm", label: "Vidéo WebM" };
    if (AUDIO_EXT.has(e)) return { kind: "audio", ext: e, mime: "audio/ogg", label: "Audio OGG" };
    return { kind: "video", ext: e === "mkv" ? "mkv" : "webm", mime: "video/x-matroska", label: "Vidéo MKV" };
  }
  if (ascii(buffer, 4, 4) === "ftyp") {
    const brand = ascii(buffer, 8, 4).trim().toLowerCase();
    if (brand === "m4a" || brand === "m4b" || brand === "mp4a")
      return { kind: "audio", ext: "m4a", mime: "audio/mp4", label: "Audio M4A" };
    if (brand === "qt") return { kind: "video", ext: "mov", mime: "video/quicktime", label: "Vidéo MOV" };
    if (AUDIO_EXT.has(e)) return { kind: "audio", ext: e, mime: "audio/mp4", label: "Audio" };
    if (e === "mp4" || e === "m4v" || e === "dash" || ["isom", "mp42", "avc1", "iso2", "mp41", "iso5", "iso6"].includes(brand))
      return { kind: "video", ext: e === "m4v" ? "m4v" : "mp4", mime: "video/mp4", label: "Vidéo MP4" };
    return { kind: "video", ext: e || "mp4", mime: "video/mp4", label: "Vidéo" };
  }

  // --- Texte / HTML / CSV ---
  if (looksTextual(buffer)) {
    const head = buffer.subarray(0, 4096).toString("utf8").toLowerCase();
    if (e === "html" || e === "htm" || head.includes("<!doctype html") || head.includes("<html")) {
      return { kind: "text", ext: "html", mime: "text/html", label: "Page HTML" };
    }
    if (e === "csv") {
      return {
        kind: "sheet",
        ext: "csv",
        mime: "text/csv",
        label: "Fichier CSV (texte séparé)",
      };
    }
    if (TEXT_EXT.has(e) || buffer.length > 0)
      return { kind: "text", ext: e === "md" || e === "json" || e === "xml" ? "txt" : e === "csv" ? "csv" : "txt", mime: "text/plain", label: e === "csv" ? "Fichier CSV" : "Fichier texte" };
  }

  // --- Repli sur l'extension déclarée ---
  if (WORD_EXT.has(e)) return { kind: "word", ext: e, mime: "application/msword", label: "Document Word" };
  if (SLIDES_EXT.has(e)) return { kind: "slides", ext: e, mime: "application/vnd.ms-powerpoint", label: "Présentation PowerPoint" };
  if (SHEET_EXT.has(e)) return { kind: "sheet", ext: e, mime: "application/vnd.ms-excel", label: "Classeur Excel" };
  if (IMAGE_EXT.has(e)) return { kind: "image", ext: e, mime: "image/" + e, label: "Image" };
  if (AUDIO_EXT.has(e)) return { kind: "audio", ext: e, mime: "audio/" + e, label: "Audio" };
  if (VIDEO_EXT.has(e)) return { kind: "video", ext: e, mime: "video/" + e, label: "Vidéo" };
  return fail();
}

/** Formats de sortie réellement proposés pour un type d'entrée donné. */
export function outputsFor(kind: Kind): OutputOption[] {
  switch (kind) {
    case "word":
      return [
        { ext: "pdf", label: "PDF — document imprimable", via: "LibreOffice" },
        { ext: "pptx", label: "PowerPoint — une page = une diapositive (image)", via: "LibreOffice + PptxGenJS" },
        { ext: "xlsx", label: "Excel — tableau reconstruit", via: "LibreOffice + Poppler" },
      ];
    case "slides":
      return [
        { ext: "pdf", label: "PDF — diapositives mises en page", via: "LibreOffice" },
        { ext: "docx", label: "Word — texte des diapositives", via: "LibreOffice + Poppler" },
        { ext: "xlsx", label: "Excel — tableau reconstruit", via: "LibreOffice + Poppler" },
      ];
    case "sheet":
      return [
        { ext: "pdf", label: "PDF — tableau imprimable", via: "LibreOffice / pdf-lib" },
        { ext: "docx", label: "Word — texte du tableau", via: "LibreOffice + Poppler" },
        { ext: "pptx", label: "PowerPoint — une page = une diapositive (image)", via: "LibreOffice + Poppler" },
        { ext: "csv", label: "CSV — valeurs séparées par des virgules", via: "SheetJS" },
        { ext: "xlsx", label: "XLSX — classeur Excel", via: "SheetJS" },
      ];
    case "image":
      return [
        { ext: "pdf", label: "PDF — image encrée sur la page", via: "sharp + pdf-lib" },
        { ext: "jpg", label: "JPEG — photo compressée", via: "sharp" },
        { ext: "png", label: "PNG — sans perte, fond transparent", via: "sharp" },
        { ext: "webp", label: "WebP — léger pour le web", via: "sharp" },
      ];
    case "pdf":
      return [
        { ext: "docx", label: "DOCX — texte rétabli en Word", via: "Poppler + docx" },
        { ext: "pptx", label: "PPTX — une image par diapositive", via: "Poppler + PptxGenJS" },
        { ext: "xlsx", label: "XLSX — tableau reconstruit", via: "Poppler + SheetJS" },
        { ext: "jpg", label: "JPEG — une page = une image", via: "Poppler" },
        { ext: "png", label: "PNG — une page = une image", via: "Poppler" },
      ];
    case "text":
      return [{ ext: "pdf", label: "PDF — texte composé et paginé", via: "pdf-lib" }];
    case "audio":
      return [
        { ext: "mp3", label: "MP3 — partout, léger", via: "FFmpeg" },
        { ext: "wav", label: "WAV — sans compression", via: "FFmpeg" },
        { ext: "ogg", label: "OGG — open source", via: "FFmpeg" },
        { ext: "m4a", label: "M4A — compatible Apple", via: "FFmpeg" },
      ];
    case "video":
      return [
        { ext: "mp4", label: "MP4 — universel (H.264)", via: "FFmpeg" },
        { ext: "webm", label: "WebM — léger pour le web", via: "FFmpeg" },
        { ext: "mp3", label: "MP3 — extraire la piste sonore", via: "FFmpeg" },
        { ext: "wav", label: "WAV — extraire le son brut", via: "FFmpeg" },
      ];
  }
}

export const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  txt: "text/plain",
};

export function kindLabel(kind: Kind): string {
  return (
    {
      word: "Document texte",
      slides: "Présentation",
      sheet: "Classeur",
      image: "Image",
      pdf: "Document PDF",
      text: "Texte / HTML",
      audio: "Audio",
      video: "Vidéo",
    }[kind] ?? "Fichier"
  );
}
