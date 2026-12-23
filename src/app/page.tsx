"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* ------------------------------------------------------------------
   AUGUSCONVERSION — comptoir de reprographie numérique.
   Glisser-déposer → détection réelle → formats proposés → conversion.
------------------------------------------------------------------ */

type Status = "inspection" | "pret" | "conversion" | "fait" | "erreur";

interface FormatOption {
  ext: string;
  label: string;
  via: string;
}

interface Item {
  id: string;
  file: File;
  name: string;
  size: number;
  status: Status;
  progress: number;
  entree?: string;
  typeLabel?: string;
  formats?: FormatOption[];
  target?: string;
  error?: string;
  voulu?: string;
  result?: { blob: Blob; ext: string; name: string };
}

const MAX_BYTES = 50 * 1024 * 1024;

const prettySize = (n: number) =>
  n < 1024
    ? `${n} o`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} Ko`
      : `${(n / 1048576).toFixed(2)} Mo`;

const NOMS: Record<string, string> = {
  doc: "Word", docx: "Word", odt: "Word", rtf: "Word",
  ppt: "PowerPoint", pptx: "PowerPoint", odp: "PowerPoint",
  xls: "Excel", xlsx: "Excel", ods: "Excel",
  pdf: "PDF",
};
const nom = (e = "") => NOMS[e.toLowerCase()] ?? e.toUpperCase();

const OUTILS = [
  { de: "Word", vers: "PDF", ext: "pdf", accept: ".doc,.docx,.odt,.rtf" },
  { de: "PDF", vers: "Word", ext: "docx", accept: ".pdf" },
  { de: "Word", vers: "PowerPoint", ext: "pptx", accept: ".doc,.docx,.odt,.rtf" },
  { de: "PowerPoint", vers: "PDF", ext: "pdf", accept: ".ppt,.pptx,.odp" },
  { de: "PDF", vers: "PowerPoint", ext: "pptx", accept: ".pdf" },
  { de: "Excel", vers: "PDF", ext: "pdf", accept: ".xls,.xlsx,.ods,.csv" },
  { de: "PDF", vers: "Excel", ext: "xlsx", accept: ".pdf" },
  { de: "Image", vers: "PDF", ext: "pdf", accept: "image/*" },
  { de: "PDF", vers: "JPG", ext: "jpg", accept: ".pdf" },
];

const stampFor = (s: Status) =>
  ({
    inspection: "Analyse…",
    pret: "Prêt",
    conversion: "En cours",
    fait: "Terminé",
    erreur: "Refusé",
  })[s];

export default function HomePage() {
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [installEvt, setInstallEvt] = useState<Event | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const voulu = useRef<string | undefined>(undefined);

  const ouvrir = (ext?: string, accept = "") => {
    voulu.current = ext;
    if (!inputRef.current) return;
    inputRef.current.accept = accept;
    inputRef.current.click();
  };


  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const update = useCallback((id: string, patch: Partial<Item>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  /** Étape 1 : on envoie le fichier pour connaître son type réel et ses sorties. */
  const inspect = useCallback(
    async (item: Item) => {
      const form = new FormData();
      form.append("file", item.file, item.name);
      try {
        const res = await fetch("/api/convert", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Analyse impossible.");
        update(item.id, {
          status: "pret",
          entree: data.entree,
          typeLabel: `${data.type} · ${data.label}`,
          formats: data.formats,
          target:
            data.formats?.find((f: FormatOption) => f.ext === item.voulu)?.ext ??
            data.formats?.[0]?.ext,
        });
      } catch (e) {
        update(item.id, { status: "erreur", error: (e as Error).message });
      }
    },
    [update]
  );

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      setGlobalError(null);
      const fresh: Item[] = [];
      for (const file of Array.from(list)) {
        if (file.size > MAX_BYTES) {
          setGlobalError(
            `« ${file.name} » pèse ${prettySize(file.size)} : la limite est de 50 Mo par fichier.`
          );
          continue;
        }
        if (file.size === 0) {
          setGlobalError(`« ${file.name} » est vide.`);
          continue;
        }
        const item: Item = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name,
          size: file.size,
          status: "inspection",
          progress: 0,
          voulu: voulu.current,
        };
        fresh.push(item);
      }
      voulu.current = undefined;
      if (fresh.length === 0) return;
      setItems((prev) => [...prev, ...fresh]);
      setSelected((s) => s ?? fresh[0].id);
      fresh.forEach((it) => void inspect(it));
    },
    [inspect]
  );

  /** Étape 2 : la conversion elle-même, avec progression réelle de l'envoi. */
  const convertItem = useCallback(
    (item: Item) => {
      if (!item.target || item.status === "conversion") return;
      update(item.id, { status: "conversion", progress: 0, error: undefined });
      const form = new FormData();
      form.append("file", item.file, item.name);
      form.append("target", item.target);

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/convert");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) update(item.id, { progress: Math.round((e.loaded / e.total) * 92) });
      };
      xhr.onload = () => {
        const type = xhr.getResponseHeader("Content-Type") || "application/octet-stream";
        if (xhr.status >= 200 && xhr.status < 300) {
          const blob = new Blob([xhr.response], { type });
          const ext = xhr.getResponseHeader("X-Output-Ext") || item.target || "bin";
          const base = item.name.replace(/\.[^.]+$/, "");
          update(item.id, {
            status: "fait",
            progress: 100,
            result: { blob, ext, name: `${base}.${ext}` },
          });
          return;
        }
        // responseType = "blob" : on relit le corps via Blob.text()
        const body = xhr.response as Blob | null;
        const fallback = "La conversion a échoué. Réessayez ou changez de format.";
        if (body && typeof body.text === "function") {
          body
            .text()
            .then((raw) => {
              let msg = fallback;
              try {
                msg = JSON.parse(raw).error || fallback;
              } catch {
                /* réponse non JSON */
              }
              update(item.id, { status: "erreur", progress: 0, error: msg });
            })
            .catch(() => update(item.id, { status: "erreur", progress: 0, error: fallback }));
        } else {
          update(item.id, { status: "erreur", progress: 0, error: fallback });
        }
      };
      xhr.onerror = () => {
        update(item.id, {
          status: "erreur",
          progress: 0,
          error: "Connexion interrompue pendant la conversion. Réessayez.",
        });
      };
      xhr.responseType = "blob";
      xhr.send(form);
    },
    [update]
  );

  const convertAll = useCallback(() => {
    items.filter((i) => i.status === "pret").forEach((i) => convertItem(i));
  }, [items, convertItem]);

  const download = (res: NonNullable<Item["result"]>) => {
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  /** Plusieurs fichiers convertis → un seul ZIP. */
  const downloadZip = async () => {
    const done = items.filter((i) => i.result);
    if (done.length === 0) return;
    setZipBusy(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      done.forEach((i) => zip.file(i.result!.name, i.result!.blob));
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `augusconversion-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "")}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setZipBusy(false);
    }
  };

  const active = useMemo(
    () => items.find((i) => i.id === selected) ?? items.find((i) => i.status !== "fait") ?? items[0],
    [items, selected]
  );
  const doneCount = items.filter((i) => i.status === "fait").length;
  const pendingCount = items.filter((i) => i.status === "pret").length;

  return (
    <div className="min-h-dvh">
      <div aria-hidden className="fond" />
      {/* ---------------------------- BANDEAU --------------------------- */}
      <header className="sticky top-0 z-40 border-b-2 border-ink bg-ink text-paper">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
          <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-paper">
            AugusConversion
          </span>
          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[11px] uppercase tracking-[0.18em] text-paper/60 sm:inline">
              Reprographie numérique
            </span>
            {installEvt && (
              <button
                onClick={() => {
                  (installEvt as unknown as { prompt: () => void }).prompt();
                  setInstallEvt(null);
                }}
                className="border border-fluo px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-fluo transition hover:bg-fluo hover:text-ink"
              >
                Installer
              </button>
            )}
          </div>
        </div>
        <div className="overflow-hidden border-t border-paper/20 bg-fluo py-1 text-ink">
          <div className="marquee-track flex w-max whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.2em]">
            {[0, 1].map((k) => (
              <span key={k} className="flex">
                {[
                  "Word ⇄ PDF",
                  "PowerPoint ⇄ PDF",
                  "Excel ⇄ PDF",
                  "Images ⇄ PDF",
                  "JPG ⇄ PNG ⇄ WebP",
                  "Texte et HTML → PDF",
                  "PDF → DOCX / PPTX / XLSX",
                  "MP3 ⇄ WAV ⇄ OGG",
                  "MP4 → WebM / MP3",
                ].map((t) => (
                  <span key={t} className="px-5">
                    {t} <span className="text-ink/45">◆</span>
                  </span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* ----------------------------- HÉRO ----------------------------- */}
      <section className="relative overflow-hidden border-b-2 border-ink">
        <div className="relative mx-auto max-w-[1400px] px-4 pb-10 pt-14 sm:px-6 sm:pt-20">
          <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-2">
            Comptoir ouvert · 50&nbsp;Mo maximum · purge après 1&nbsp;heure
          </p>
          <h1 className="mt-5 font-sans text-[clamp(2.9rem,11vw,8.5rem)] font-extrabold uppercase leading-[0.86] tracking-[-0.035em]">
            <span className="block">Déposez.</span>
            <span className="block">Choisissez.</span>
            <span className="misreg block">Récupérez.</span>
          </h1>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 sm:items-end">
            <p className="max-w-[46ch] text-[15px] leading-relaxed text-ink-2 sm:text-base">
              Le fichier entre, le format demandé sort. Les formats proposés dépendent du{" "}
              <em className="not-italic underline decoration-fluo decoration-2 underline-offset-4">
                type réellement détecté
              </em>{" "}
              dans vos octets — pas du nom que vous lui avez donné.
            </p>
            <dl className="grid grid-cols-3 gap-3 border-t-2 border-ink pt-3 font-mono text-ink">
              {[
                ["50 Mo", "par fichier"],
                ["30", "conv. / 10 min"],
                ["60 min", "conservation"],
              ].map(([n, l]) => (
                <div key={l}>
                  <dt className="text-[clamp(1.1rem,3.2vw,1.6rem)] font-semibold tabular-nums">{n}</dt>
                  <dd className="text-[10px] uppercase tracking-[0.14em] text-mute">{l}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* --------------------------- BORDEREAU -------------------------- */}
      <main id="comptoir" className="mx-auto max-w-[1400px] px-4 py-10 sm:px-6">
        {globalError && (
          <p
            role="alert"
            className="mb-5 border-l-4 border-fluo bg-fluo/10 px-4 py-3 font-mono text-[12px] text-ink"
          >
            {globalError}
          </p>
        )}

        <h2 className="mb-4 text-2xl font-bold">Choisissez un outil</h2>
        <div className="mb-10 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {OUTILS.map((o) => (
            <button
              key={`${o.de}-${o.vers}`}
              onClick={() => ouvrir(o.ext, o.accept)}
              className="border border-ink/20 bg-white/95 p-4 text-left transition hover:border-fluo hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-fluo"
            >
              <span className="block text-base font-bold sm:text-lg">{o.de} → {o.vers}</span>
              <span className="mt-1 block text-xs text-mute">Choisir un fichier</span>
            </button>
          ))}
        </div>

        <a href="/outils" className="mb-10 block border-2 border-ink bg-ink p-4 text-lg font-bold text-paper">
          Tous les outils PDF : fusionner, compresser, diviser, protéger…
        </a>

        <div className="grid border-2 border-ink bg-paper/95 lg:grid-cols-12">
          {/* -------- colonne gauche : prise + file d'attente -------- */}
          <div className="border-b-2 border-ink lg:col-span-7 lg:border-b-0 lg:border-r-2">
            <div className="flex items-baseline justify-between border-b border-ink/25 px-5 py-3">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.2em]">01 · Prise de dépôt</h2>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute tabular-nums">
                {items.length} fichier{items.length > 1 ? "s" : ""}
              </span>
            </div>

            <div className="p-5">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  voulu.current = undefined;
                  if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
                }}
                className={`clip-docket relative flex flex-col items-center justify-center gap-3 border-2 border-dashed px-5 py-9 text-center transition ${
                  dragging ? "border-fluo bg-fluo/10" : "border-ink/45 bg-paper-2/70"
                }`}
              >
                <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
                  <path
                    d="M14 6h24l12 12v40H14Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    className="text-ink"
                  />
                  <path d="M38 6l12 12H38Z" fill="none" stroke="currentColor" strokeWidth="3" className="text-ink" />
                  <path d="M32 26v18M24 36l8 8 8-8" fill="none" stroke="currentColor" strokeWidth="3.4" className="text-fluo" strokeLinecap="square" />
                </svg>
                <p className="font-sans text-lg font-bold uppercase tracking-tight">
                  Glissez vos fichiers ici
                </p>
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute">
                  ou plusieurs à la fois · résultat en ZIP
                </p>
                <button
                  onClick={() => ouvrir()}
                  className="mt-1 border-2 border-ink bg-paper px-5 py-2.5 font-mono text-[12px] uppercase tracking-[0.16em] transition hover:bg-ink hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fluo"
                >
                  Choisir un fichier
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    if (e.target.files?.length) addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {/* file d'attente */}
              <div className="mt-5">
                {items.length === 0 ? (
                  <figure className="relative overflow-hidden border border-ink/25">
                    <div className="h-28" />
                    <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-paper via-paper/85 to-transparent px-4 pb-3 pt-8 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-2">
                      Aucun fichier en attente — le comptoir est prêt.
                    </figcaption>
                  </figure>
                ) : (
                  <ul className="divide-y divide-ink/20 border border-ink/25">
                    {items.map((it, idx) => (
                      <li
                        key={it.id}
                        style={{ animationDelay: `${idx * 45}ms` }}
                        className={`settle flex items-center gap-3 px-3 py-3 ${
                          active?.id === it.id ? "bg-paper-3/60" : "bg-transparent"
                        }`}
                      >
                        <button
                          onClick={() => setSelected(it.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-fluo"
                        >
                          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-mute tabular-nums">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{it.name}</span>
                            <span className="block truncate font-mono text-[10px] uppercase tracking-[0.12em] text-mute">
                              {it.typeLabel ?? "analyse en cours…"} · {prettySize(it.size)}
                            </span>
                          </span>
                        </button>
                        <span
                          className={`stamp shrink-0 text-[9px] ${
                            it.status === "erreur"
                              ? "text-fluo"
                              : it.status === "fait"
                                ? "text-ink"
                                : it.status === "conversion"
                                  ? "clack text-fluo"
                                  : "text-mute"
                          }`}
                        >
                          {stampFor(it.status)}
                        </span>
                        <button
                          onClick={() => setItems((p) => p.filter((x) => x.id !== it.id))}
                          aria-label={`Retirer ${it.name}`}
                          className="shrink-0 px-1 font-mono text-sm text-mute transition hover:text-fluo"
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {items.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    onClick={convertAll}
                    disabled={pendingCount === 0}
                    className="border-2 border-ink bg-ink px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-paper transition hover:bg-fluo hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    Tout convertir ({pendingCount})
                  </button>
                  {doneCount > 1 && (
                    <button
                      onClick={downloadZip}
                      disabled={zipBusy}
                      className="border-2 border-ink px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] transition hover:bg-ink hover:text-paper disabled:opacity-50"
                    >
                      {zipBusy ? "Compression…" : `Télécharger le ZIP (${doneCount})`}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setItems([]);
                      setSelected(null);
                    }}
                    className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute underline underline-offset-4 transition hover:text-fluo"
                  >
                    Vider la file
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* -------- colonne droite : tableau des sortants -------- */}
          <div className="lg:col-span-5">
            <div className="flex items-baseline justify-between border-b border-ink/25 px-5 py-3">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.2em]">02 · Formats sortants</h2>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute">
                {active?.entree ? active.entree.toUpperCase() : "—"}
              </span>
            </div>

            {!active ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 px-6 text-center">
                <span className="stamp text-[10px] text-mute">En attente</span>
                <p className="mt-3 max-w-[30ch] font-mono text-[11px] uppercase leading-relaxed tracking-[0.12em] text-mute">
                  Déposez un fichier : le bordereau s&apos;remplira avec les seules conversions possibles.
                </p>
              </div>
            ) : (
              <div className="p-5">
                <p className="truncate font-sans text-base font-bold">{active.name}</p>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
                  {active.typeLabel ?? "analyse en cours…"}
                </p>

                {active.status === "erreur" && active.error && (
                  <p role="alert" className="mt-4 border-l-4 border-fluo bg-fluo/10 px-3 py-2.5 text-[13px] leading-snug text-ink">
                    {active.error}
                  </p>
                )}

                <div role="radiogroup" aria-label="Format de sortie" className="mt-4 border-t border-ink/25">
                  {(active.formats ?? []).map((f) => {
                    const on = active.target === f.ext;
                    return (
                      <button
                        key={f.ext}
                        role="radio"
                        aria-checked={on}
                        disabled={active.status === "conversion"}
                        onClick={() =>
                          update(active.id, {
                            target: f.ext,
                            status: active.status === "conversion" ? "conversion" : "pret",
                            error: undefined,
                            result: undefined,
                            progress: 0,
                          })
                        }
                        className={`rule-row flex w-full items-center gap-3 px-3 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fluo ${
                          on ? "bg-fluo text-white" : "hover:bg-paper-2"
                        }`}
                      >
                        <span className={`font-mono text-[13px] font-semibold uppercase ${on ? "text-white" : "text-ink"}`}>
                          {f.ext}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px]">{f.label}</span>
                          <span className={`block font-mono text-[9px] uppercase tracking-[0.14em] ${on ? "text-white/80" : "text-mute"}`}>
                            via {f.via}
                          </span>
                        </span>
                        <span aria-hidden className={`font-mono text-sm ${on ? "text-white" : "text-mute"}`}>
                          {on ? "●" : "○"}
                        </span>
                      </button>
                    );
                  })}
                  {(active.formats ?? []).length === 0 && (
                    <p className="px-3 py-4 font-mono text-[11px] uppercase tracking-[0.12em] text-mute">
                      Analyse en cours…
                    </p>
                  )}
                </div>

                {/* progression */}
                {(active.status === "conversion" || active.status === "fait") && (
                  <div className="mt-5">
                    <div className="mb-1.5 flex items-baseline justify-between font-mono text-[10px] uppercase tracking-[0.14em] text-mute">
                      <span>{active.status === "fait" ? "Sortie imprimée" : "Conversion en cours"}</span>
                      <span className="tabular-nums text-ink">{active.progress}%</span>
                    </div>
                    <div className="h-3.5 w-full border border-ink bg-paper-2">
                      <div
                        className={`h-full transition-[width] duration-200 ${active.status === "fait" ? "bg-ink" : "ink-bar"}`}
                        style={{ width: `${active.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {choosing && (
                  <div role="dialog" aria-modal="true" aria-label="Choisir la conversion" className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/60 p-4 sm:items-center" onClick={() => setChoosing(false)}>
                    <div className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-3xl bg-paper p-5" onClick={(e) => e.stopPropagation()}>
                      <p className="mb-4 text-lg font-bold">Convertir en quoi ?</p>
                      {(active.formats ?? []).map((f) => (
                        <button
                          key={f.ext}
                          className="mb-2 block w-full bg-paper-2 px-4 py-4 text-left font-bold hover:bg-fluo hover:text-white"
                          onClick={() => {
                            setChoosing(false);
                            update(active.id, { target: f.ext });
                            convertItem({ ...active, target: f.ext });
                          }}
                        >
                          {nom(active.entree)} → {nom(f.ext)}
                          <span className="block text-xs font-normal opacity-70">{f.label}</span>
                        </button>
                      ))}
                      <button className="mt-2 w-full py-3 text-sm underline" onClick={() => setChoosing(false)}>Annuler</button>
                    </div>
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  {active.status !== "fait" ? (
                    <button
                      onClick={() => setChoosing(true)}
                      disabled={!active.target || active.status === "conversion" || active.status === "inspection"}
                      className="border-2 border-ink bg-ink px-6 py-3 font-sans text-sm font-bold uppercase tracking-[0.06em] text-paper shadow-[6px_6px_0_var(--color-fluo)] transition hover:translate-x-[3px] hover:translate-y-[3px] hover:shadow-[3px_3px_0_var(--color-fluo)] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                    >
                      {active.status === "conversion" ? "Conversion…" : "Convertir"}
                    </button>
                  ) : (
                    <button
                      onClick={() => active.result && download(active.result)}
                      className="border-2 border-ink bg-fluo px-6 py-3 font-sans text-sm font-bold uppercase tracking-[0.06em] text-white shadow-[6px_6px_0_var(--color-ink)] transition hover:translate-x-[3px] hover:translate-y-[3px] hover:shadow-[3px_3px_0_var(--color-ink)]"
                    >
                      Télécharger
                    </button>
                  )}
                  {active.result && (
                    <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute tabular-nums">
                      {active.result.name} · {prettySize(active.result.blob.size)}
                    </span>
                  )}
                </div>

                {active.status === "fait" && (
                  <p className="clack mt-4 inline-block border-2 border-fluo px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-fluo">
                    Prêt à télécharger
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* ----------------------------- PIED ----------------------------- */}
      <footer className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6">
        <div className="grid gap-6 border-t-2 border-ink pt-5 sm:grid-cols-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mute">Moteurs</p>
            <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-ink-2">
              LibreOffice headless · FFmpeg · Poppler (pdftoppm / pdftotext) · sharp · pdf-lib · SheetJS ·
              docx · PptxGenJS
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mute">Sécurité</p>
            <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-ink-2">
              Type vérifié sur les octets · 50 Mo max · noms de fichiers remplacés par un identifiant
              aléatoire · purge automatique après 1 h · 30 conversions / 10 min par utilisateur
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mute">Hors-ligne</p>
            <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-ink-2">
              Application installable (PWA) : l&apos;interface reste disponible sans réseau, les conversions
              nécessitent le serveur.
            </p>
          </div>
        </div>
        <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.16em] text-mute">
          AugusConversion — reprographie numérique · fichiers supprimés après 60 minutes
        </p>
      </footer>
    </div>
  );
}
