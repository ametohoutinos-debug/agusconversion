import * as XLSX from "xlsx";
import { ConversionError } from "../formats";
import { toBuffer } from "../tobuffer";
import { tableToPdf } from "./docs";
import { officeToPdf } from "./office";

/* ------------------------------------------------------------------
   Classeurs : Excel / ODS / CSV  →  CSV, XLSX, PDF
------------------------------------------------------------------ */

function readWorkbook(buffer: Buffer, ext: string): XLSX.WorkBook {
  try {
    if (ext === "csv" || ext === "txt") {
      const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
      return XLSX.read(text, { type: "string", raw: false, codepage: 65001 });
    }
    return XLSX.read(buffer, { type: "buffer", cellDates: false, dense: false });
  } catch {
    throw new ConversionError(
      "Impossible de lire ce classeur : fichier corrompu, protégé par un mot de passe ou format non supporté.",
      422
    );
  }
}

function firstSheet(wb: XLSX.WorkBook): XLSX.WorkSheet {
  const name = wb.SheetNames[0];
  if (!name) throw new ConversionError("Ce classeur ne contient aucune feuille.", 422);
  const ws = wb.Sheets[name];
  if (!ws) throw new ConversionError("Feuille illisible.", 422);
  return ws;
}

export function sheetToCsv(buffer: Buffer, ext: string): Buffer {
  const csv = XLSX.utils.sheet_to_csv(firstSheet(readWorkbook(buffer, ext)), { FS: "," });
  return Buffer.from("\uFEFF" + csv, "utf8");
}

export function sheetToXlsx(buffer: Buffer, ext: string): Buffer {
  const wb = readWorkbook(buffer, ext);
  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
  return toBuffer(out);
}

export async function sheetToPdf(buffer: Buffer, ext: string, title: string): Promise<Buffer> {
  if (ext === "csv" || ext === "txt") {
    const rows = XLSX.utils.sheet_to_json<string[]>(firstSheet(readWorkbook(buffer, ext)), {
      header: 1,
      blankrows: false,
      defval: "",
      raw: false,
    });
    const clean = rows.map((r) => r.map((c) => String(c ?? "")));
    return tableToPdf(clean, title);
  }
  return officeToPdf(buffer, ext);
}
