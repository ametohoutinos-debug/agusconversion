import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import JSZip from "jszip";
import { checkLimits, clientKey, withSlot, MAX_BYTES } from "@/lib/guard";

export const runtime = "nodejs";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const outil = String(form.get("outil"));
    const texte = String(form.get("texte") ?? "").trim().slice(0, 40);
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    if (!files.length) return fail("Choisissez un fichier PDF.");
    if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return fail("50 Mo maximum au total.", 413);
    if (outil === "fusionner" && files.length < 2) return fail("Choisissez au moins deux PDF.");
    if (outil === "filigrane" && !texte) return fail("Écrivez le texte du filigrane.");
    checkLimits(clientKey(req));

    const { data, ext } = await withSlot(async () => {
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
      headers: { "Content-Type": ext === "zip" ? "application/zip" : "application/pdf", "X-Output-Ext": ext },
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    return fail(
      status ? (e as Error).message : "Impossible de traiter ce PDF (protégé, abîmé ou caractères non pris en charge).",
      status ?? 422
    );
  }
}
