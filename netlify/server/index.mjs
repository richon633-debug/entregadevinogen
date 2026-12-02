import { getStore } from "@netlify/blobs";

// Documentos de la campaña (Excel, PDF, Word, imágenes...) guardados en Netlify Blobs.
// - "index": lista JSON con los datos de cada documento subido
// - "files/<id>": contenido binario del documento
const store = getStore({ name: "documentos", consistency: "strong" });
const MAX_BYTES = 20 * 1024 * 1024;

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function readIndex() {
  return (await store.get("index", { type: "json" })) || [];
}

export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/docs\/?/, "").split("/").filter(Boolean);
  const id = parts[0];

  if (!url.pathname.startsWith("/api/docs")) return json({ error: "No encontrado" }, 404);

  // Listado
  if (!id && req.method === "GET") return json(await readIndex());

  // Subida de un documento nuevo (pasa a ser el vigente de su campaña)
  if (!id && req.method === "POST") {
    let form;
    try { form = await req.formData(); } catch { return json({ error: "Formulario no válido" }, 400); }
    const file = form.get("file");
    if (!file || typeof file === "string" || !file.size) return json({ error: "Falta el archivo" }, 400);
    if (file.size > MAX_BYTES) return json({ error: "El archivo supera 20 MB" }, 413);
    const year = String(form.get("year") || new Date().getFullYear()).replace(/\D/g, "").slice(0, 4) || String(new Date().getFullYear());
    const note = String(form.get("note") || "").trim().slice(0, 300);
    const newId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await store.set(`files/${newId}`, await file.arrayBuffer());
    const entry = {
      id: newId,
      name: String(file.name || "documento").slice(0, 200),
      type: file.type || "application/octet-stream",
      size: file.size,
      year,
      note,
      uploadedAt: new Date().toISOString(),
    };
    const index = await readIndex();
    index.unshift(entry);
    await store.setJSON("index", index);
    return json(entry, 201);
  }

  if (id && !/^[a-z0-9]+$/.test(id)) return json({ error: "Identificador no válido" }, 400);

  // Descarga / visualización
  if (id && req.method === "GET") {
    const entry = (await readIndex()).find((d) => d.id === id);
    const data = entry && (await store.get(`files/${id}`, { type: "arrayBuffer" }));
    if (!data) return json({ error: "Documento no encontrado" }, 404);
    // Solo PDF e imágenes se abren en el navegador; el resto siempre se descarga
    const safeInline = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/.test(entry.type);
    const disp = safeInline && !url.searchParams.has("download") ? "inline" : "attachment";
    return new Response(data, {
      headers: {
        "Content-Type": entry.type,
        "Content-Disposition": `${disp}; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(entry.type === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
      },
    });
  }

  // Borrado
  if (id && req.method === "DELETE") {
    const index = await readIndex();
    const next = index.filter((d) => d.id !== id);
    if (next.length === index.length) return json({ error: "Documento no encontrado" }, 404);
    await store.setJSON("index", next);
    await store.delete(`files/${id}`);
    return json({ ok: true });
  }

  return json({ error: "Método no permitido" }, 405);
};

export const config = { path: ["/api/docs", "/api/docs/*"] };
