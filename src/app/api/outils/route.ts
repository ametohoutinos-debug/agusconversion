import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import JSZip from "jszip";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { run } from "@/lib/convert/office";
import { checkLimits, clientKey, withSlot, MAX_BYTES } from "@/lib/guard";

export const runtime = "nodejs";

/** Compression (Ghostscript) et mot de passe (qpdf), via des fichiers temporaires. */
async function externe(outil: string, pdf: Buffer, mdp: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "outil-"));
  try {
    const src = path.join(dir, "in.pdf");
    const out = path.join(dir, "out.pdf");
    await fs.writeFile(src, pdf);
    const res =
      outil === "compresser"
        ? await run("gs", ["-sDEVICE=pdfwrite", "-dPDFSETTINGS=/ebook", "-dNOPAUSE", "-dBATCH", "-dQUIET", "-dSAFER", `-sOutputFile=${out}`, src], { cwd: dir })
        : await run("qpdf", outil === "proteger" ? ["--encrypt", mdp, mdp, "256", "--", src, out] : [`--password=${mdp}`, "--decrypt", src, out], { cwd: dir });
    // qpdf renvoie 3 pour de simples avertissements
    if (res.code !== 0 && res.code !== 3) {
      throw Object.assign(new Error("Échec : vérifiez le fichier et le mot de passe."), { status: 422 });
    }
    const data = await fs.readFile(out);
    return outil === "compresser" && data.length >= pdf.length ? pdf : data;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const erreur = (message: string, status = 400) => Object.assign(new Error(message), { status });

async function dossier<T>(fn: (dir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "outil-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** OCR : chaque page devient une image, lue par Tesseract, puis réassemblée en PDF cherchable. */
async function ocr(pdf: Buffer) {
  const pages = (await PDFDocument.load(pdf)).getPageCount();
  if (pages > 10) throw erreur("OCR limité à 10 pages par fichier.");
  return dossier(async (dir) => {
    await fs.writeFile(path.join(dir, "in.pdf"), pdf);
    await run("pdftoppm", ["-r", "200", "-png", "in.pdf", "p"], { cwd: dir });
    const out = await PDFDocument.create();
    for (const img of (await fs.readdir(dir)).filter((n) => n.endsWith(".png")).sort()) {
      const res = await run("tesseract", [img, "page", "-l", "fra+eng", "--dpi", "200", "pdf"], { cwd: dir });
      if (res.code !== 0) throw erreur("La reconnaissance de texte a échoué.", 422);
      const doc = await PDFDocument.load(await fs.readFile(path.join(dir, "page.pdf")));
      (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
    }
    return out.save();
  });
}

/** Comparaison du texte de deux PDF (lignes retirées « - », ajoutées « + »). */
async function comparer(a: Buffer, b: Buffer) {
  return dossier(async (dir) => {
    for (const [nom, data] of [["a", a], ["b", b]] as const) {
      await fs.writeFile(path.join(dir, `${nom}.pdf`), data);
      const res = await run("pdftotext", ["-layout", `${nom}.pdf`, `${nom}.txt`], { cwd: dir });
      if (res.code !== 0) throw erreur("Impossible de lire un des PDF.", 422);
    }
    const res = await run("diff", ["-u", "--label", "premier PDF", "--label", "second PDF", "a.txt", "b.txt"], { cwd: dir });
    if (res.code > 1) throw erreur("La comparaison a échoué.", 422);
    return Buffer.from(res.out || "Aucune différence de texte trouvée. Les images et la mise en forme ne sont pas comparées.\n", "utf8");
  });
}

/** « 1,3,5-7 » → index de pages, dans l'ordre demandé. */
function lirePages(texte: string, total: number) {
  const liste: number[] = [];
  for (const bloc of texte.split(",")) {
    const m = bloc.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    const a = Number(m?.[1]);
    const b = Number(m?.[2] ?? m?.[1]);
    if (!m || a < 1 || b < a || b > total) {
      throw Object.assign(new Error(`Pages invalides. Exemple : 1,3,5-7 (ce PDF a ${total} pages).`), { status: 400 });
    }
    for (let i = a; i <= b; i++) liste.push(i - 1);
  }
  return liste;
}

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const outil = String(form.get("outil"));
    const texte = String(form.get("texte") ?? "").trim().slice(0, 80);
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    if (!files.length) return fail("Choisissez un fichier PDF.");
    if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return fail("50 Mo maximum au total.", 413);
    if (outil === "fusionner" && files.length < 2) return fail("Choisissez au moins deux PDF.");
    if (outil === "comparer" && files.length !== 2) return fail("Choisissez exactement deux PDF.");
    if (outil === "filigrane" && !texte) return fail("Écrivez le texte du filigrane.");
    checkLimits(clientKey(req));

    const { data, ext } = await withSlot(async () => {
      if (["compresser", "proteger", "deverrouiller"].includes(outil)) {
        if (outil !== "compresser" && !texte) throw Object.assign(new Error("Écrivez le mot de passe."), { status: 400 });
        return { data: await externe(outil, Buffer.from(await files[0].arrayBuffer()), texte), ext: "pdf" };
      }
      if (outil === "ocr") return { data: await ocr(Buffer.from(await files[0].arrayBuffer())), ext: "pdf" };
      if (outil === "comparer") {
        const [a, b] = await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer())));
        return { data: await comparer(a, b), ext: "txt" };
      }
      const load = async (f: File) => PDFDocument.load(await f.arrayBuffer());
      if (outil === "fusionner") {
        const out = await PDFDocument.create();
        for (const f of files) {
          const doc = await load(f);
          (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
        }
        return { data: await out.save(), ext: "pdf" };
      }
      const doc = await load(files[0]);
      if (outil === "diviser") {
        const zip = new JSZip();
        for (const i of doc.getPageIndices()) {
          const one = await PDFDocument.create();
          const [page] = await one.copyPages(doc, [i]);
          one.addPage(page);
          zip.file(`page-${i + 1}.pdf`, await one.save());
        }
        return { data: await zip.generateAsync({ type: "uint8array" }), ext: "zip" };
      }
      if (["extraire", "supprimer", "organiser"].includes(outil)) {
        const choix = lirePages(texte, doc.getPageCount());
        const garder = outil === "supprimer" ? doc.getPageIndices().filter((i) => !choix.includes(i)) : choix;
        if (!garder.length || garder.length > 1000) throw Object.assign(new Error("Sélection de pages impossible."), { status: 400 });
        const out = await PDFDocument.create();
        (await out.copyPages(doc, garder)).forEach((p) => out.addPage(p));
        return { data: await out.save(), ext: "pdf" };
      }
      if (outil === "signer" || outil === "texte") {
        const n = Number(form.get("page") || 1);
        const page = doc.getPages()[n - 1];
        if (!page) throw erreur(`Page invalide : ce PDF a ${doc.getPageCount()} pages.`);
        const [v, h] = String(form.get("position") || "bas-droite").split("-");
        const box = page.getCropBox();
        const placer = (w: number, ht: number) => ({
          x: box.x + (h === "gauche" ? 36 : h === "centre" ? (box.width - w) / 2 : box.width - w - 36),
          y: box.y + (v === "bas" ? 36 : v === "milieu" ? (box.height - ht) / 2 : box.height - ht - 36),
        });
        if (outil === "signer") {
          const image = form.get("image");
          if (!(image instanceof File) || image.size > 5 * 1048576) throw erreur("Ajoutez une image de signature (PNG ou JPG, 5 Mo maximum).");
          const octets = new Uint8Array(await image.arrayBuffer());
          const img = octets[0] === 0x89 ? await doc.embedPng(octets) : await doc.embedJpg(octets);
          const { width, height } = img.scaleToFit(160, 90);
          page.drawImage(img, { ...placer(width, height), width, height });
        } else {
          if (!texte) throw erreur("Écrivez le texte à ajouter.");
          const police = await doc.embedFont(StandardFonts.Helvetica);
          page.drawText(texte, { ...placer(police.widthOfTextAtSize(texte, 14), 14), size: 14, font: police });
        }
        return { data: await doc.save(), ext: "pdf" };
      }
      if (outil === "recadrer") {
        const marge = Number(texte.replace(",", ".")) / 100;
        if (!(marge > 0 && marge < 0.4)) throw erreur("Indiquez une marge entre 1 et 39 (en %).");
        doc.getPages().forEach((p) => {
          const { x, y, width, height } = p.getCropBox();
          p.setCropBox(x + width * marge, y + height * marge, width * (1 - 2 * marge), height * (1 - 2 * marge));
        });
        return { data: await doc.save(), ext: "pdf" };
      }
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      doc.getPages().forEach((page, i) => {
        const { x, y, width, height } = page.getCropBox();
        if (outil === "pivoter") {
          page.setRotation(degrees((page.getRotation().angle + 90) % 360));
        } else if (outil === "numeroter") {
          page.drawText(String(i + 1), { x: x + width / 2, y: y + 20, size: 11, font });
        } else if (outil === "filigrane") {
          const size = Math.min(60, (width * 0.9) / font.widthOfTextAtSize(texte, 1));
          const half = font.widthOfTextAtSize(texte, size) / 2;
          page.drawText(texte, {
            x: x + width / 2 - half * Math.SQRT1_2,
            y: y + height / 2 - half * Math.SQRT1_2,
            size, font, rotate: degrees(45), color: rgb(0.5, 0.5, 0.5), opacity: 0.35,
          });
        } else throw new Error("Outil inconnu.");
      });
      return { data: await doc.save(), ext: "pdf" };
    });

    return new NextResponse(new Uint8Array(data), {
      headers: { "Content-Type": ext === "zip" ? "application/zip" : ext === "txt" ? "text/plain; charset=utf-8" : "application/pdf", "X-Output-Ext": ext },
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    return fail(
      status ? (e as Error).message : "Impossible de traiter ce PDF (protégé, abîmé ou caractères non pris en charge).",
      status ?? 422
    );
  }
}
