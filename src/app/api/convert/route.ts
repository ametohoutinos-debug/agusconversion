import { NextResponse } from "next/server";
import { ConversionError, MAX_BYTES, detect, outputsFor, kindLabel } from "@/lib/formats";
import { convert } from "@/lib/convert";
import { checkLimits, clientKey, forget, storeUpload, withSlot } from "@/lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * POST /api/convert
 *  - sans « target » : inspection (type réel détecté + formats proposés)
 *  - avec « target » : conversion, renvoie le fichier produit
 */
export async function POST(req: Request) {
  const key = clientKey(req);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return errorResponse("Requête invalide : envoyez un fichier au format multipart/form-data.", 400);
  }

  const file = form.get("file");
  const target = form.get("target");
  const requestedName =
    (typeof form.get("nom") === "string" && (form.get("nom") as string)) ||
    (file instanceof File ? file.name : "fichier");

  if (!(file instanceof File)) {
    return errorResponse("Aucun fichier reçu. Glissez un fichier ou cliquez sur « Choisir un fichier ».", 400);
  }
  if (file.size === 0) {
    return errorResponse("Le fichier déposé est vide.", 400);
  }
  if (file.size > MAX_BYTES) {
    return errorResponse(
      `Fichier trop volumineux : ${(file.size / 1048576).toFixed(1)} Mo pour un maximum de 50 Mo.`,
      413
    );
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return errorResponse("Impossible de lire le fichier déposé.", 400);
  }

  // --- Mode inspection : on ne convertit pas, on renvoie le bordereau ---
  if (!target || typeof target !== "string") {
    try {
      const detection = detect(buffer, requestedName);
      return NextResponse.json({
        nom: requestedName,
        octets: file.size,
        kind: detection.kind,
        entree: detection.ext,
        label: detection.label,
        type: kindLabel(detection.kind),
        formats: outputsFor(detection.kind),
      });
    } catch (e) {
      const msg = e instanceof ConversionError ? e.message : "Format d'entrée non reconnu.";
      return errorResponse(msg, e instanceof ConversionError ? e.status : 400);
    }
  }

  // --- Mode conversion ---
  try {
    checkLimits(key);
    const stored = await storeUpload(buffer, requestedName.split(".").pop() ?? "bin");
    let output;
    let detection;
    try {
      const bytes = await import("node:fs/promises").then((fs) => fs.readFile(stored));
      const res = await withSlot(() => convert(bytes, requestedName, target));
      output = res.output;
      detection = res.detection;
    } finally {
      await forget(stored);
    }

    const base = requestedName.replace(/\.[^.]+$/, "").slice(0, 60) || "document";
    const outName = `${base}.${output.ext}`;
    const asciiName = outName.replace(/[^\x20-\x7e]/g, "_");

    return new NextResponse(new Uint8Array(output.buffer), {
      status: 200,
      headers: {
        "Content-Type": output.mime,
        "Content-Length": String(output.buffer.length),
        "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(outName)}`,
        "X-Output-Ext": output.ext,
        "X-Input-Kind": detection.kind,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const isKnown = e instanceof ConversionError;
    const message = isKnown
      ? e.message
      : `La conversion a échoué : ${(e as Error).message || "erreur interne"}.`;
    const status =
      (e as { status?: number }).status ?? (isKnown ? (e as ConversionError).status : 500);
    return errorResponse(message, status);
  }
}
