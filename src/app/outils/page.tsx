"use client";

import { useEffect, useState } from "react";
import { LOCAUX, traiter } from "@/lib/local";

const OUTILS = [
  ["images", "Images en PDF"],
  ["fusionner", "Fusionner des PDF"],
  ["diviser", "Diviser un PDF (une page par fichier)"],
  ["filigrane", "Ajouter un filigrane"],
  ["pivoter", "Pivoter d’un quart de tour"],
  ["numeroter", "Numéroter les pages"],
  ["compresser", "Compresser un PDF"],
  ["extraire", "Extraire des pages"],
  ["supprimer", "Supprimer des pages"],
  ["organiser", "Réorganiser les pages"],
  ["proteger", "Protéger par mot de passe"],
  ["deverrouiller", "Retirer un mot de passe connu"],
  ["ocr", "OCR : lire le texte d’un scan"],
  ["signer", "Signer avec une image"],
  ["texte", "Ajouter du texte"],
  ["recadrer", "Recadrer les marges"],
  ["comparer", "Comparer deux PDF"],
];

export default function Outils() {
  const [outil, setOutil] = useState("fusionner");
  const [files, setFiles] = useState<File[]>([]);
  const [texte, setTexte] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [page, setPage] = useState("1");
  const [position, setPosition] = useState("bas-droite");
  const [etat, setEtat] = useState("");
  const [busy, setBusy] = useState(false);

  // outil choisi depuis la page d'accueil (/outils?o=...)
  useEffect(() => {
    const o = new URLSearchParams(window.location.search).get("o");
    if (o && OUTILS.some(([v]) => v === o)) setOutil(o);
    navigator.serviceWorker?.register("/sw.js").catch(() => {});
  }, []);

  const lancer = async () => {
    setBusy(true);
    setEtat("Traitement en cours…");
    const form = new FormData();
    form.append("outil", outil);
    form.append("texte", texte);
    files.forEach((f) => form.append("file", f));
    if (image) form.append("image", image);
    form.append("page", page);
    form.append("position", position);
    try {
      let blob: Blob;
      let ext: string;
      if (LOCAUX.includes(outil)) {
        ({ blob, ext } = await traiter(outil, files, { texte, image, page, position }));
      } else {
        if (!navigator.onLine) throw new Error("Cet outil a besoin d’une connexion Internet.");
        const res = await fetch("/api/outils", { method: "POST", body: form });
        if (!res.ok) throw new Error((await res.json()).error);
        blob = await res.blob();
        ext = res.headers.get("X-Output-Ext") ?? "pdf";
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `augusconversion-${outil}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setEtat("Terminé : le fichier est téléchargé.");
    } catch (e) {
      setEtat((e as Error).message || "Le traitement a échoué.");
    }
    setBusy(false);
  };

  const saisie: Record<string, string> = {
    filigrane: "Texte du filigrane",
    extraire: "Pages à garder (ex. 1,3,5-7)",
    supprimer: "Pages à supprimer (ex. 2,4)",
    organiser: "Nouvel ordre (ex. 3,1,2)",
    proteger: "Mot de passe",
    deverrouiller: "Mot de passe actuel",
    texte: "Texte à ajouter",
    recadrer: "Marge à couper de chaque côté (en %)",
  };
  const champ = "w-full border border-ink/30 bg-white p-3";

  return (
    <>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <a href="/" className="underline">← Retour à AugusConversion</a>
        <h1 className="text-3xl font-bold">Outils PDF</h1>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {OUTILS.map(([v, l]) => (
            <button key={v} aria-pressed={outil === v} onClick={() => { setOutil(v); setEtat(""); setTexte(""); setFiles([]); }} className={`border p-4 text-left font-bold ${outil === v ? "border-fluo bg-fluo text-white" : "border-ink/20 bg-white shadow-sm"}`}>
              {l}
              <span className="mt-1 block text-xs font-normal opacity-70">{LOCAUX.includes(v) ? "Sans connexion" : "En ligne"}</span>
            </button>
          ))}
        </div>
        <div className="space-y-4 rounded-2xl border border-ink/10 bg-white shadow-sm p-5">
          <label className="block font-bold">
            Fichiers
            <input type="file" accept={outil === "images" ? "image/*" : ".pdf"} multiple onChange={(e) => setFiles((f) => [...f, ...Array.from(e.target.files ?? [])])} className={champ} />
          </label>
          {files.length > 0 && (
            <div className="text-sm">
              <ol className="list-decimal pl-5">{files.map((f, i) => <li key={i}>{f.name}</li>)}</ol>
              <button onClick={() => setFiles([])} className="underline">Vider la liste</button>
            </div>
          )}
          {saisie[outil] && (
            <label className="block font-bold">
              {saisie[outil]}
              <input type={outil === "proteger" || outil === "deverrouiller" ? "password" : "text"} value={texte} maxLength={80} onChange={(e) => setTexte(e.target.value)} className={champ} />
            </label>
          )}
          {outil === "signer" && (
            <label className="block font-bold">
              Image de votre signature (PNG ou JPG)
              <input type="file" accept="image/png,image/jpeg" onChange={(e) => setImage(e.target.files?.[0] ?? null)} className={champ} />
            </label>
          )}
          {(outil === "signer" || outil === "texte") && (
            <div className="grid grid-cols-2 gap-3">
              <label className="font-bold">
                Page
                <input type="number" min={1} value={page} onChange={(e) => setPage(e.target.value)} className={champ} />
              </label>
              <label className="font-bold">
                Position
                <select value={position} onChange={(e) => setPosition(e.target.value)} className={champ}>
                  {["haut", "milieu", "bas"].flatMap((v) => ["gauche", "centre", "droite"].map((h) => <option key={v + h} value={`${v}-${h}`}>{v} {h}</option>))}
                </select>
              </label>
            </div>
          )}
          <button onClick={lancer} disabled={busy || !files.length} className="bg-ink px-6 py-3 font-bold text-paper disabled:opacity-40">
            Lancer
          </button>
          <p role="status">{etat}</p>
        </div>
      </main>
    </>
  );
}
