// Outils exécutés dans le navigateur : aucun envoi au serveur, utilisables hors connexion.
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import JSZip from "jszip";

export const LOCAUX = ["fusionner", "diviser", "pivoter", "numeroter", "filigrane", "texte", "signer", "extraire", "supprimer", "organiser", "recadrer", "images"];

type Options = { texte: string; image: File | null; page: string; position: string };

function lirePages(texte: string, total: number) {
  const liste: number[] = [];
  for (const bloc of texte.split(",")) {
    const m = bloc.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    const a = Number(m?.[1]);
    const b = Number(m?.[2] ?? m?.[1]);
    if (!m || a < 1 || b < a || b > total) throw new Error(`Pages invalides. Exemple : 1,3,5-7 (ce PDF a ${total} pages).`);
    for (let i = a; i <= b; i++) liste.push(i - 1);
  }
  return liste;
}

async function integrer(doc: PDFDocument, file: File) {
  const octets = new Uint8Array(await file.arrayBuffer());
  if (octets[0] === 0x89 && octets[1] === 0x50) return doc.embedPng(octets);
  if (octets[0] === 0xff && octets[1] === 0xd8) return doc.embedJpg(octets);
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  const png = await new Promise<Blob>((ok) => canvas.toBlob((b) => ok(b!), "image/png"));
  return doc.embedPng(await png.arrayBuffer());
}

const sortie = async (doc: PDFDocument) => ({ blob: new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" }), ext: "pdf" });

export async function traiter(outil: string, files: File[], o: Options) {
  const texte = o.texte.trim();
  if (outil === "images") {
    const doc = await PDFDocument.create();
    for (const f of files) {
      const img = await integrer(doc, f);
      doc.addPage([img.width, img.height]).drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
    return sortie(doc);
  }
  const charger = async (f: File) => PDFDocument.load(await f.arrayBuffer());
  const copier = async (docs: PDFDocument[], choix?: number[]) => {
    const out = await PDFDocument.create();
    for (const d of docs) (await out.copyPages(d, choix ?? d.getPageIndices())).forEach((p) => out.addPage(p));
    return out;
  };
  if (outil === "fusionner") {
    if (files.length < 2) throw new Error("Choisissez au moins deux PDF.");
    return sortie(await copier(await Promise.all(files.map(charger))));
  }
  const doc = await charger(files[0]);
  if (outil === "diviser") {
    const zip = new JSZip();
    for (const i of doc.getPageIndices()) zip.file(`page-${i + 1}.pdf`, await (await copier([doc], [i])).save());
    return { blob: await zip.generateAsync({ type: "blob" }), ext: "zip" };
  }
  if (["extraire", "supprimer", "organiser"].includes(outil)) {
    const choix = lirePages(texte, doc.getPageCount());
    const garder = outil === "supprimer" ? doc.getPageIndices().filter((i) => !choix.includes(i)) : choix;
    if (!garder.length || garder.length > 1000) throw new Error("Sélection de pages impossible.");
    return sortie(await copier([doc], garder));
  }
  if (outil === "signer" || outil === "texte") {
    const page = doc.getPages()[Number(o.page || 1) - 1];
    if (!page) throw new Error(`Page invalide : ce PDF a ${doc.getPageCount()} pages.`);
    const [v, h] = o.position.split("-");
    const box = page.getCropBox();
    const placer = (w: number, ht: number) => ({
      x: box.x + (h === "gauche" ? 36 : h === "centre" ? (box.width - w) / 2 : box.width - w - 36),
      y: box.y + (v === "bas" ? 36 : v === "milieu" ? (box.height - ht) / 2 : box.height - ht - 36),
    });
    if (outil === "signer") {
      if (!o.image) throw new Error("Ajoutez une image de signature.");
      const img = await integrer(doc, o.image);
      const { width, height } = img.scaleToFit(160, 90);
      page.drawImage(img, { ...placer(width, height), width, height });
    } else {
      if (!texte) throw new Error("Écrivez le texte à ajouter.");
      const police = await doc.embedFont(StandardFonts.Helvetica);
      page.drawText(texte, { ...placer(police.widthOfTextAtSize(texte, 14), 14), size: 14, font: police });
    }
    return sortie(doc);
  }
  const marge = Number(texte.replace(",", ".")) / 100;
  if (outil === "recadrer" && !(marge > 0 && marge < 0.4)) throw new Error("Indiquez une marge entre 1 et 39 (en %).");
  if (outil === "filigrane" && !texte) throw new Error("Écrivez le texte du filigrane.");
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.getPages().forEach((page, i) => {
    const { x, y, width, height } = page.getCropBox();
    if (outil === "recadrer") page.setCropBox(x + width * marge, y + height * marge, width * (1 - 2 * marge), height * (1 - 2 * marge));
    else if (outil === "pivoter") page.setRotation(degrees((page.getRotation().angle + 90) % 360));
    else if (outil === "numeroter") page.drawText(String(i + 1), { x: x + width / 2, y: y + 20, size: 11, font });
    else {
      const size = Math.min(60, (width * 0.9) / font.widthOfTextAtSize(texte, 1));
      const demi = (font.widthOfTextAtSize(texte, size) / 2) * Math.SQRT1_2;
      page.drawText(texte, { x: x + width / 2 - demi, y: y + height / 2 - demi, size, font, rotate: degrees(45), color: rgb(0.5, 0.5, 0.5), opacity: 0.35 });
    }
  });
  return sortie(doc);
}
