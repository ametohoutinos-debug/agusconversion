import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConversionError } from "../formats";
import { run } from "./office";

/* ------------------------------------------------------------------
   Audio et vidéo — FFmpeg en ligne de commande.
------------------------------------------------------------------ */

const AUDIO_ARGS: Record<string, string[]> = {
  mp3: ["-c:a", "libmp3lame", "-q:a", "4"],
  wav: ["-c:a", "pcm_s16le"],
  ogg: ["-c:a", "libvorbis", "-q:a", "5"],
  m4a: ["-c:a", "aac", "-b:a", "192k"],
};

export async function convertMedia(
  buffer: Buffer,
  inExt: string,
  target: string
): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "atelier-ff-"));
  try {
    const src = path.join(dir, `source.${inExt}`);
    const out = path.join(dir, `sortie.${target}`);
    await fs.writeFile(src, buffer);

    let args: string[];
    if (target === "mp4") {
      args = [
        "-y", "-i", src,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart",
        out,
      ];
    } else if (target === "webm") {
      args = [
        "-y", "-i", src,
        "-c:v", "libvpx-vp9", "-crf", "34", "-b:v", "0",
        "-pix_fmt", "yuv420p",
        "-c:a", "libopus", "-b:a", "128k",
        out,
      ];
    } else {
      // cible audio : on jette la piste image
      args = ["-y", "-i", src, "-vn", ...(AUDIO_ARGS[target] ?? AUDIO_ARGS.mp3), out];
    }

    const res = await run("ffmpeg", args, { timeoutMs: 180000, cwd: dir });
    try {
      const data = await fs.readFile(out);
      if (data.length > 0) return data;
    } catch {
      /* rien produit */
    }
    throw new ConversionError(
      `FFmpeg n'a pas pu convertir ce fichier ${inExt.toUpperCase()} vers ${target.toUpperCase()}.${
        res.err ? " (voir le journal du serveur)" : ""
      }`,
      422
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Durée approximative d'un média, en secondes (ffprobe absent : lecture des en-têtes). */
export function describeMedia(inExt: string, target: string): string {
  const isVideo = ["mp4", "webm", "mov", "mkv", "avi"].includes(target);
  return isVideo ? "Vidéo" : "Audio";
}
