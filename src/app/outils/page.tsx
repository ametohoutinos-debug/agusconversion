"use client";

import { useState } from "react";

const OUTILS = [
  ["fusionner", "Fusionner des PDF"],
  ["diviser", "Diviser un PDF (une page par fichier)"],
  ["filigrane", "Ajouter un filigrane"],
  ["pivoter", "Pivoter d’un quart de tour"],
  ["numeroter", "Numéroter les pages"],
];

export default function Outils() {
  const [outil, setOutil] = useState("fusionner");
  const [files, setFiles] = useState<File[]>([]);
  const [texte, setTexte] = useState("");
  const [etat, setEtat] = useState("");
  const [busy, setBusy] = useState(false);

  const lancer = async () => {
    setBusy(true);
    setEtat("Traitement en cours…");
    const form = new FormData();
    form.append("outil", outil);
    form.append("texte", texte);
    files.forEach((f) => form.append("file", f));
    try {
      const res = await fetch("/api/outils", { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.json()).error);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `augusconversion-${outil}.${res.headers.get("X-Output-Ext")}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setEtat("Terminé : le fichier est téléchargé.");
    } catch (e) {
      setEtat((e as Error).message || "Le traitement a échoué.");
    }
    setBusy(false);
  };

  const champ = "w-full border border-ink/30 bg-white p-3";

  return (
    <>
      <div aria-hidden className="fond" />
      <main className="mx-auto max-w-xl space-y-4 px-4 py-10">
        <a href="/" className="underline">← Retour à AugusConversion</a>
        <h1 className="text-3xl font-bold">Outils PDF</h1>
        <div className="space-y-4 border-2 border-ink bg-paper/95 p-5">
          <label className="block font-bold">
            Outil
            <select value={outil} onChange={(e) => { setOutil(e.target.value); setEtat(""); }} className={champ}>
              {OUTILS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="block font-bold">
            Fichiers PDF
            <input type="file" accept=".pdf" multiple onChange={(e) => setFiles((f) => [...f, ...Array.from(e.target.files ?? [])])} className={champ} />
          </label>
          {files.length > 0 && (
            <div className="text-sm">
              <ol className="list-decimal pl-5">{files.map((f, i) => <li key={i}>{f.name}</li>)}</ol>
              <button onClick={() => setFiles([])} className="underline">Vider la liste</button>
            </div>
          )}
          {outil === "filigrane" && (
            <label className="block font-bold">
              Texte du filigrane
              <input value={texte} maxLength={40} onChange={(e) => setTexte(e.target.value)} className={champ} />
            </label>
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
