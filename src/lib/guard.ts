import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/* ------------------------------------------------------------------
   Garde-fous : renommage des reçus, purge après 1 heure, limitation
   du nombre de conversions par utilisateur.
------------------------------------------------------------------ */

export const MAX_BYTES = 50 * 1024 * 1024; // 50 Mo
const MAX_AGE_MS = 60 * 60 * 1000; // 1 heure
const WINDOW_MS = 10 * 60 * 1000; // fenêtre glissante
const MAX_PER_WINDOW = 30; // conversions par IP et par fenêtre
const MAX_IN_FLIGHT = 4; // conversions simultanées sur le serveur

export const UPLOAD_DIR = path.join(process.cwd(), ".atelier", "uploads");

/** Supprime les fichiers reçus plus vieux qu'une heure. */
export async function purgeStale(): Promise<number> {
  let removed = 0;
  try {
    const now = Date.now();
    const names = await fs.readdir(UPLOAD_DIR);
    await Promise.all(
      names.map(async (n) => {
        const p = path.join(UPLOAD_DIR, n);
        try {
          const st = await fs.stat(p);
          if (now - st.mtimeMs > MAX_AGE_MS) {
            await fs.rm(p, { force: true });
            removed++;
          }
        } catch {
          /* fichier déjà parti */
        }
      })
    );
  } catch {
    /* dossier inexistant */
  }
  return removed;
}

/**
 * Écrit le fichier reçu sous un nom aléatoire (jamais le nom d'origine,
 * pour éviter les chemins et les collisions), puis renvoie son chemin.
 */
export async function storeUpload(buffer: Buffer, ext: string): Promise<string> {
  await purgeStale();
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const id = crypto.randomUUID();
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
  const p = path.join(UPLOAD_DIR, `${id}.${safeExt}`);
  await fs.writeFile(p, buffer, { mode: 0o600 });
  return p;
}

export async function forget(p: string): Promise<void> {
  await fs.rm(p, { force: true }).catch(() => undefined);
}

/* ---------------------- limitation par utilisateur ------------------- */

const hits = new Map<string, number[]>();
let inFlight = 0;

export function clientKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

export function checkLimits(key: string): void {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) {
    const retryIn = Math.ceil((WINDOW_MS - (now - list[0])) / 1000);
    hits.set(key, list);
    throw Object.assign(
      new Error(
        `Trop de conversions sur une courte période. Réessayez dans ${Math.max(retryIn, 1)} secondes (limite : ${MAX_PER_WINDOW} conversions / 10 minutes).`
      ),
      { status: 429 }
    );
  }
  list.push(now);
  hits.set(key, list);
}

export async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (inFlight >= MAX_IN_FLIGHT) await new Promise((r) => setTimeout(r, 150));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
  }
}
