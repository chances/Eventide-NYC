import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { autoLayout, type Row } from "../../../scripts/signs/layout.ts";
import type { Route } from "../../../scripts/signs/routes.ts";
import type { Fonts } from "../../../scripts/signs/text.ts";
import type {
  Color,
  Element,
  SignFace,
  SignFile,
} from "../../../scripts/signs/spec.ts";
import {
  addElement,
  newFace,
  nextFreeModelId,
  removeElement,
  replaceTextElements,
  type Template,
  TEMPLATES,
} from "../lib/edit.ts";
import {
  fetchFonts,
  overflowsOf,
  rasterize,
  resolveAll,
} from "../lib/browser.ts";
import Canvas2D, { type Selection } from "./Canvas2D.tsx";
import Inspector from "./Inspector.tsx";
import ModelPreview from "./ModelPreview.tsx";

type Message = { ok: boolean; text: string };

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Text colour that reads on a panel background. */
function contrastFor(background: Color): Color {
  return background === "white" || background === "yellow" ? "black" : "white";
}

function Thumb({ face, fonts }: { face: SignFace; fonts: Fonts }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(face);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    try {
      const r = rasterize(face, fonts);
      ctx.drawImage(r.canvas, 0, 0, canvas.width, canvas.height);
    } catch {
      // A face that fails to render shows as an empty thumbnail; the canvas reports the error.
    }
  }, [key, fonts]);
  const height = Math.round((64 * face.height) / face.width);
  return (
    <canvas
      ref={ref}
      width={64}
      height={height}
      class="shrink-0 rounded bg-black"
      aria-hidden="true"
    />
  );
}

export default function Editor() {
  const [doc, setDoc] = useState<SignFile | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [ideModelIds, setIdeModelIds] = useState<number[]>([]);
  const [fonts, setFonts] = useState<Fonts | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [faceIndex, setFaceIndex] = useState(0);
  const [panelIndex, setPanelIndex] = useState(0);
  const [sel, setSel] = useState<Selection | null>(null);
  const [previewModel, setPreviewModel] = useState("");
  const [query, setQuery] = useState("");
  const [template, setTemplate] = useState<Template>("guide");
  const [newId, setNewId] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [fileOverflow, setFileOverflow] = useState<string[]>([]);

  async function load() {
    const res = await fetch("/api/signs");
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    setDoc(body.file as SignFile);
    setRoutes(body.routes as Route[]);
    setIdeModelIds(body.ideModelIds as number[]);
    setDirty(false);
    setFaceIndex(0);
    setPanelIndex(0);
    setSel(null);
  }

  useEffect(() => {
    load().catch((err) => setLoadError(errorText(err)));
    fetchFonts().then(setFonts).catch((err) => setLoadError(errorText(err)));
  }, []);

  const faces = doc?.faces ?? [];
  const resolved = useMemo(
    () => (doc === null ? null : resolveAll(doc.faces, routes)),
    [doc, routes],
  );
  const face: SignFace | undefined = faces[faceIndex];
  const shown: SignFace | undefined = resolved?.faces[faceIndex];
  const panel = face?.panels[panelIndex] ?? face?.panels[0];
  const activePanel = face?.panels[panelIndex] === undefined ? 0 : panelIndex;
  const modelName = face !== undefined && face.models.includes(previewModel)
    ? previewModel
    : face?.models[0] ?? "";

  // Overflow across the whole file gates Save. Recomputed after edits settle.
  useEffect(() => {
    if (resolved === null || fonts === null) return;
    const timer = setTimeout(() => {
      try {
        setFileOverflow(resolved.faces.flatMap((f) => overflowsOf(f, fonts)));
      } catch (err) {
        setFileOverflow([`render failed: ${errorText(err)}`]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [resolved, fonts]);

  const badFaceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of fileOverflow) {
      const at = entry.lastIndexOf(": panels[");
      if (at > 0) ids.add(entry.slice(0, at));
    }
    return ids;
  }, [fileOverflow]);

  const usedModelIds = useMemo(() => {
    const used = new Set<number>(ideModelIds);
    for (const f of faces) {
      if (f.newModel !== undefined) used.add(f.newModel.modelId);
    }
    return used;
  }, [faces, ideModelIds]);

  const visible = faces
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => {
      const q = query.trim().toLowerCase();
      if (q === "") return true;
      return f.id.toLowerCase().includes(q) ||
        f.texture.toLowerCase().includes(q) ||
        f.panels.some((p) =>
          p.elements.some((e) =>
            e.type === "text" && e.text.toLowerCase().includes(q)
          )
        );
    });

  function setFace(next: SignFace) {
    setDoc((d) =>
      d === null
        ? d
        : { ...d, faces: d.faces.map((f, i) => (i === faceIndex ? next : f)) }
    );
    setDirty(true);
  }

  function selectFace(i: number) {
    setFaceIndex(i);
    setPanelIndex(0);
    setSel(null);
  }

  function createSign() {
    if (doc === null) return;
    const id = newId.trim() || `new_sign_${doc.faces.length + 1}`;
    if (doc.faces.some((f) => f.id === id)) {
      setMessage({ ok: false, text: `${id}: a face with this id exists` });
      return;
    }
    try {
      const created = newFace(template, id, nextFreeModelId(usedModelIds));
      setDoc({ ...doc, faces: [...doc.faces, created] });
      setDirty(true);
      setNewId("");
      selectFace(doc.faces.length);
      setMessage({
        ok: true,
        text:
          `${id}: new model ${created.newModel?.modelId}. Check the exit and legend before building.`,
      });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    }
  }

  function addOne(kind: "text" | "arrow" | "shield") {
    if (face === undefined || panel === undefined) return;
    const pi = activePanel;
    const p = face.panels[pi];
    const cx = p.widthM / 2;
    const cy = p.heightM / 2;
    const color = contrastFor(p.background);
    const next: Element = kind === "text"
      ? {
        type: "text",
        text: "New text",
        x: cx,
        y: cy + 0.15,
        capHeight: 0.3,
        weight: "bold",
        align: "center",
        color,
      }
      : kind === "arrow"
      ? { type: "arrow", dir: "up", x: cx, y: cy, length: 0.35, color }
      : {
        type: "shield",
        shield: { kind: "interstate", number: "87" },
        x: cx,
        y: cy,
        height: 0.56,
      };
    setFace(addElement(face, pi, next));
    setSel({ panel: pi, el: p.elements.length });
  }

  function deleteSelected() {
    if (face === undefined || sel === null) return;
    setFace(removeElement(face, sel.panel, sel.el));
    setSel(null);
  }

  function autoLayoutPanel() {
    if (face === undefined || fonts === null) return;
    const pi = activePanel;
    const p = face.panels[pi];
    const rows: Row[] = p.elements.flatMap((e) =>
      e.type === "text" ? [{ text: e.text, weight: e.weight }] : []
    );
    if (rows.length === 0) {
      setMessage({ ok: false, text: "This panel has no text to lay out" });
      return;
    }
    try {
      const color = contrastFor(p.background);
      const laid = autoLayout(rows, p.widthM, p.heightM, fonts).map((e) =>
        e.type === "text" ? { ...e, color } : e
      );
      setFace(replaceTextElements(face, pi, laid));
      setSel(null);
      setMessage({
        ok: true,
        text: "Auto layout applied to the text in this panel",
      });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    }
  }

  async function save() {
    if (doc === null) return;
    setSaving(true);
    try {
      const res = await fetch("/api/signs", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(doc),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setDirty(false);
      setMessage({ ok: true, text: "Saved src/signs/signs.json" });
    } catch (err) {
      setMessage({ ok: false, text: `Not saved: ${errorText(err)}` });
    } finally {
      setSaving(false);
    }
  }

  function reload() {
    if (dirty && !globalThis.confirm("Discard unsaved changes?")) return;
    load().then(() => setMessage({ ok: true, text: "Reloaded from disk" }))
      .catch((err) => setMessage({ ok: false, text: errorText(err) }));
  }

  if (loadError !== null) {
    return <div class="p-6 text-[#f85149]">Could not load: {loadError}</div>;
  }
  if (
    doc === null || fonts === null || resolved === null ||
    shown === undefined || face === undefined
  ) {
    return <div class="p-6 text-[#9aa7b8]">Loading signs...</div>;
  }

  const saveBlocked = fileOverflow.length > 0;
  const selected = sel !== null && sel.panel === activePanel ? sel.el : -1;

  return (
    <div class="flex h-screen flex-col">
      <header class="flex flex-wrap items-center gap-3 border-b border-[#27313f] bg-[#11161d] px-4 py-2">
        <h1 class="mr-2 text-base font-semibold">Road sign editor</h1>
        <span class="text-xs text-[#9aa7b8]">{faces.length} faces</span>
        {dirty && <span class="text-xs text-[#d29922]">unsaved changes</span>}
        <button
          type="button"
          class="rounded border border-[#394658] px-3 py-1 text-sm hover:bg-[#1f2834]"
          onClick={reload}
        >
          Reload
        </button>
        <button
          type="button"
          class="rounded bg-[#38bdf8] px-3 py-1 text-sm font-semibold text-[#0b0f14] disabled:opacity-40"
          disabled={!dirty || saving || saveBlocked}
          title={saveBlocked ? "Fix the red legends first" : undefined}
          onClick={save}
        >
          {saving ? "Saving..." : "Save"}
        </button>
        {saveBlocked && (
          <span class="text-xs text-[#f85149]">
            {fileOverflow.length} legend(s) overflow their panels. Save is off.
          </span>
        )}
        {message !== null && (
          <span
            class={`text-xs ${
              message.ok ? "text-[#3fb950]" : "text-[#f85149]"
            }`}
          >
            {message.text}
          </span>
        )}
        {resolved.error !== null && (
          <span class="text-xs text-[#d29922]">
            Exit numbers: {resolved.error}
          </span>
        )}
      </header>

      <div class="flex min-h-0 flex-1">
        <aside class="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-[#27313f] bg-[#11161d] p-3">
          <input
            type="search"
            placeholder="Search id, texture or text"
            aria-label="Search signs"
            class="rounded border border-[#27313f] bg-[#0b0f14] px-2 py-1 text-sm"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <ul class="flex flex-col gap-1">
            {visible.map(({ f, i }) => (
              <li key={`${f.id}-${i}`}>
                <button
                  type="button"
                  class={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${
                    i === faceIndex ? "bg-[#1f2834]" : "hover:bg-[#171e27]"
                  }`}
                  onClick={() => selectFace(i)}
                >
                  <Thumb face={resolved.faces[i]} fonts={fonts} />
                  <span class="min-w-0 flex-1 truncate">
                    {f.id}
                    {f.newModel !== undefined && (
                      <span class="ml-1 text-[#38bdf8]">new</span>
                    )}
                    {badFaceIds.has(f.id) && (
                      <span class="ml-1 text-[#f85149]">overflow</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <section class="mt-2 border-t border-[#27313f] pt-3 text-xs">
            <h2 class="mb-2 font-semibold text-[#e6edf3]">New sign</h2>
            <label class="mb-2 flex flex-col gap-1 text-[#9aa7b8]">
              Template
              <select
                class="rounded border border-[#27313f] bg-[#0b0f14] px-2 py-1"
                value={template}
                onChange={(e) => setTemplate(e.currentTarget.value as Template)}
              >
                {TEMPLATES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label class="mb-2 flex flex-col gap-1 text-[#9aa7b8]">
              Id (a-z, 0-9, _)
              <input
                type="text"
                class="rounded border border-[#27313f] bg-[#0b0f14] px-2 py-1"
                value={newId}
                placeholder={`new_sign_${faces.length + 1}`}
                onInput={(e) => setNewId(e.currentTarget.value)}
              />
            </label>
            <button
              type="button"
              class="rounded border border-[#394658] px-3 py-1 hover:bg-[#1f2834]"
              onClick={createSign}
            >
              Create
            </button>
          </section>
        </aside>

        <main class="min-w-0 flex-1 overflow-auto p-4">
          <div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span class="font-semibold">{face.id}</span>
            <span class="text-xs text-[#9aa7b8]">
              {face.width}x{face.height} px, txd {face.txds.join(", ")}
              {face.keepOutline &&
                ", keepOutline: stock outline, no model rebuild"}
            </span>
            <span class="mx-2 text-[#394658]">|</span>
            {face.panels.map((_p, i) => (
              <button
                key={i}
                type="button"
                class={`rounded border px-2 py-0.5 text-xs ${
                  i === activePanel ? "border-[#38bdf8]" : "border-[#394658]"
                }`}
                onClick={() => {
                  setPanelIndex(i);
                  setSel(null);
                }}
              >
                Panel {i + 1}
              </button>
            ))}
            <span class="mx-2 text-[#394658]">|</span>
            <button
              type="button"
              class="rounded border border-[#394658] px-2 py-0.5 text-xs hover:bg-[#1f2834]"
              onClick={() => addOne("text")}
            >
              + Text
            </button>
            <button
              type="button"
              class="rounded border border-[#394658] px-2 py-0.5 text-xs hover:bg-[#1f2834]"
              onClick={() => addOne("arrow")}
            >
              + Arrow
            </button>
            <button
              type="button"
              class="rounded border border-[#394658] px-2 py-0.5 text-xs hover:bg-[#1f2834]"
              onClick={() => addOne("shield")}
            >
              + Shield
            </button>
            <button
              type="button"
              class="rounded border border-[#394658] px-2 py-0.5 text-xs hover:bg-[#1f2834] disabled:opacity-40"
              disabled={sel === null}
              onClick={deleteSelected}
            >
              Delete element
            </button>
            <button
              type="button"
              class="rounded border border-[#394658] px-2 py-0.5 text-xs hover:bg-[#1f2834]"
              onClick={autoLayoutPanel}
            >
              Auto layout
            </button>
          </div>

          <div class="flex flex-wrap items-start gap-6">
            <div>
              <Canvas2D
                face={face}
                shown={shown}
                fonts={fonts}
                selection={sel !== null && sel.panel === activePanel
                  ? sel
                  : null}
                onSelect={(s) => setSel(s)}
                onFaceChange={setFace}
              />
              <p class="mt-1 text-xs text-[#9aa7b8]">
                Drag an element, or select it and use the arrow keys (0.1 m
                steps).
                {face.exit !== undefined &&
                  " Exit numbers show resolved; the file keeps {exit}."}
              </p>
            </div>
            <div class="flex flex-col gap-2">
              <h2 class="text-xs font-semibold text-[#9aa7b8]">
                Stock texture
              </h2>
              {face.newModel === undefined
                ? (
                  <img
                    class="max-w-[320px] rounded border border-[#27313f] bg-black"
                    src={`/api/stock?txd=${
                      encodeURIComponent(face.txds[0])
                    }&texture=${encodeURIComponent(face.texture)}`}
                    alt={`Stock texture ${face.texture}`}
                  />
                )
                : (
                  <p class="text-xs text-[#9aa7b8]">
                    New sign: no stock texture.
                  </p>
                )}
            </div>
          </div>

          <div class="mt-4 max-w-[640px]">
            <h2 class="mb-1 text-xs font-semibold text-[#9aa7b8]">3D model</h2>
            {face.models.length > 1 && (
              <select
                class="mb-1 rounded border border-[#27313f] bg-[#0b0f14] px-2 py-1 text-xs"
                value={modelName}
                onChange={(e) => setPreviewModel(e.currentTarget.value)}
              >
                {face.models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
            <ModelPreview
              target={shown}
              model={modelName}
              faces={resolved.faces}
              fonts={fonts}
            />
          </div>
        </main>

        <aside class="w-80 shrink-0 overflow-y-auto border-l border-[#27313f] bg-[#11161d] p-3">
          {panel !== undefined && (
            <Inspector
              face={face}
              panel={activePanel}
              el={selected}
              onChange={setFace}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
