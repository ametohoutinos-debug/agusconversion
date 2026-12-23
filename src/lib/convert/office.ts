import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConversionError } from "../formats";

/* ------------------------------------------------------------------
   Moteur LibreOffice en mode headless (Word / PowerPoint / Excel → PDF)
------------------------------------------------------------------ */

export function run(
  cmd: string,
  args: string[],
  opts: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv } = {}
): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...(opts.env ?? process.env), HOME: opts.cwd ?? os.tmpdir() },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new ConversionError("La conversion a dépassé le délai autorisé (2 minutes).", 408));
    }, opts.timeoutMs ?? 120000);
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out, err });
    });
  });
}

const LOCK = { concurrency: 0 } as { concurrency: number };
const MAX_SO = 2;

/** Sérialise les appels LibreOffice (un seul profil à la fois). */
async function withOffice<T>(fn: () => Promise<T>): Promise<T> {
  while (LOCK.concurrency >= MAX_SO) await new Promise((r) => setTimeout(r, 120));
  LOCK.concurrency++;
  try {
    return await fn();
  } finally {
    LOCK.concurrency--;
  }
}

export async function officeToPdf(buffer: Buffer, inExt: string): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "atelier-lo-"));
  try {
    const profile = path.join(dir, "profile");
    const src = path.join(dir, `source.${inExt}`);
    await fs.writeFile(src, buffer);

    const res = await withOffice(() =>
      run(
        "soffice",
        [
          "--headless",
          "--norestore",
          "--nolockcheck",
          "--nodefault",
          "--nologo",
          `-env:UserInstallation=file://${profile}`,
          "--convert-to",
          "pdf",
          "--outdir",
          dir,
          src,
        ],
        { timeoutMs: 90000, cwd: dir }
      )
    );

    const outFile = path.join(dir, "source.pdf");
    try {
      const pdf = await fs.readFile(outFile);
      if (pdf.length > 0) return pdf;
    } catch {
      /* pas de fichier produit */
    }
    throw new ConversionError(
      `LibreOffice n'a pas pu lire ce fichier (${inExt.toUpperCase()}). Vérifiez qu'il n'est pas protégé ou corrompu.${
        res.err ? "" : ""
      }`,
      422
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** PDF → PowerPoint modifiable : LibreOffice recrée les zones de texte et les images. */
export async function pdfToPptxEditable(pdf: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "atelier-pptx-"));
  try {
    const src = path.join(dir, "source.pdf");
    await fs.writeFile(src, pdf);
    await withOffice(() =>
      run(
        "soffice",
        [
          "--headless", "--norestore", "--nolockcheck", "--nodefault", "--nologo",
          `-env:UserInstallation=file://${path.join(dir, "profile")}`,
          "--infilter=impress_pdf_import",
          "--convert-to", "pptx",
          "--outdir", dir,
          src,
        ],
        { timeoutMs: 90000, cwd: dir }
      )
    );
    return await fs.readFile(path.join(dir, "source.pptx")).catch(() => {
      throw new ConversionError("La création du PowerPoint a échoué pour ce fichier.", 422);
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
