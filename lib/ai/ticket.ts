// Leer un ticket o una factura con la IA: qué se pide, cómo se limpia lo que llega y qué se le dice a la persona cuando
// no se puede. Lo usan /api/scan y la pantalla de importar. La llamada está en ./openai.ts.
import { ErrorIA, pedirJson, type PeticionJson } from "./openai.ts";

export const CATEGORIAS = [
  "software", "hardware", "coworking", "transporte", "comida", "marketing",
  "telefono", "formacion", "seguros", "material", "servicios", "otros",
] as const;

export interface TicketLeido {
  date: string | null;
  vendor: string | null;
  description: string | null;
  subtotal: number | null;
  iva_rate: number | null;
  iva_amount: number | null;
  total: number | null;
  type: "ingreso" | "gasto";
  category: string;
  deductible: boolean;
  confidence: number;
  notes: string | null;
}

const A_MANO = "La foto sigue aquí: escribe tú los datos y guárdalos igual.";
export const AVISO_IA_CAIDA = `Ahora mismo no podemos leer el documento. ${A_MANO} También puedes volver a intentarlo en unos minutos.`;
export const AVISO_IA_ILEGIBLE = `No hemos podido leer el documento. ${A_MANO} También puedes probar con una foto más clara.`;
export const AVISO_NO_ES_TICKET = `En la imagen no vemos un ticket ni una factura. ${A_MANO}`;

/** Lo que contesta /api/scan cuando no hay lectura. `a_mano` abre el formulario vacío, con la foto al lado. */
export function respuestaSinLectura(err: unknown): { estado: number; cuerpo: { error: string; a_mano: true } } {
  const deLaImagen =
    err instanceof ErrorIA &&
    ["respuesta_ilegible", "respuesta_cortada", "rechazo_del_modelo", "peticion_rechazada"].includes(err.motivo);
  return { estado: deLaImagen ? 422 : 503, cuerpo: { error: deLaImagen ? AVISO_IA_ILEGIBLE : AVISO_IA_CAIDA, a_mano: true } };
}

const SISTEMA = `Eres un asistente contable para autónomos españoles. Analiza la imagen de una factura, ticket de compra o recibo y extrae sus datos.

Reglas importantes:
- is_document: false si la imagen no es una factura, un ticket ni un recibo. Entonces no inventes nada: null en todos los números y textos.
- No inventes nunca un dato: si un campo no se lee o no aparece, null. Si dudas de una cifra o de la fecha, null y dilo en notes.
- date: formato YYYY-MM-DD. En España la fecha va como día/mes/año: 05/12/26 es 2026-12-05.
- vendor: nombre de quien emite el documento. description: el concepto, en pocas palabras.
- total: lo que se paga, con el IVA incluido. No es lo entregado en efectivo ni el cambio.
- subtotal: la base imponible. iva_amount: la cuota de IVA. Con varios tipos de IVA, la suma de las bases y la suma de las cuotas.
- iva_rate: 0, 4, 10 o 21. Con varios tipos de IVA, el de la base más alta, y dilo en notes.
- Si el documento no desglosa la base o la cuota, null: no las calcules.
- type: "gasto" para tickets y facturas de compra (lo más habitual), "ingreso" si es una factura emitida por el autónomo a un cliente.
- deductible: true si el gasto es deducible como gasto de actividad profesional en España.
- confidence: entre 0 y 1, según lo bien que se lee el documento.
- notes: en castellano y breve, solo si hay algo que revisar; si no, null.`;

const nulo = (tipo: "string" | "number") => ({ type: [tipo, "null"] });

const PROPIEDADES: Record<string, unknown> = {
  is_document: { type: "boolean" },
  date: nulo("string"),
  vendor: nulo("string"),
  description: nulo("string"),
  subtotal: nulo("number"),
  iva_rate: { type: ["number", "null"], enum: [0, 4, 10, 21, null] },
  iva_amount: nulo("number"),
  total: nulo("number"),
  type: { type: "string", enum: ["gasto", "ingreso"] },
  category: { type: "string", enum: [...CATEGORIAS] },
  deductible: { type: "boolean" },
  confidence: { type: "number" },
  notes: nulo("string"),
};

export function peticionTicket(mimeType: string, base64: string): PeticionJson {
  return {
    sistema: SISTEMA,
    usuario: [
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "high" } },
      { type: "text", text: "Extrae los datos contables de este documento." },
    ],
    nombre: "ticket",
    esquema: {
      type: "object",
      properties: PROPIEDADES,
      required: Object.keys(PROPIEDADES),
      additionalProperties: false,
    },
    maxTokens: 800,
    // La función de Vercel se corta a los 30 s: hay que contestar antes para poder dar el aviso.
    esperaMs: 24_000,
  };
}

/** Un número, también si llega como «34,80», «1.234,56 €» o «34.80». */
function numero(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let t = v.replace(/[^\d.,-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = t ? Number(t) : NaN;
  return Number.isFinite(n) ? n : null;
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Fecha real en YYYY-MM-DD (admite DD/MM/AAAA). Lo que no lo sea, null. */
function fecha(v: unknown): string | null {
  const t = texto(v);
  if (!t) return null;
  const d = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const iso = d ? `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}` : t.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const f = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Lo que llega de la IA, con los tipos que espera la pantalla: un campo raro queda vacío, no rompe el resto. */
export function limpiarTicket(d: Record<string, unknown>): TicketLeido {
  const tipo = numero(d.iva_rate);
  const confianza = numero(d.confidence);
  return {
    date: fecha(d.date),
    vendor: texto(d.vendor),
    description: texto(d.description),
    subtotal: numero(d.subtotal),
    iva_rate: tipo !== null && [0, 4, 10, 21].includes(tipo) ? tipo : null,
    iva_amount: numero(d.iva_amount),
    total: numero(d.total),
    type: d.type === "ingreso" ? "ingreso" : "gasto",
    category: (CATEGORIAS as readonly unknown[]).includes(d.category) ? String(d.category) : "otros",
    deductible: d.deductible === true,
    confidence: Math.min(1, Math.max(0, confianza ?? 0)),
    notes: texto(d.notes),
  };
}

export interface LecturaTicket {
  /** null cuando la imagen no es un ticket. */
  ticket: TicketLeido | null;
  textoIA: string;
}

export async function leerTicket(
  clave: string,
  mimeType: string,
  base64: string,
  pedir: typeof fetch = fetch
): Promise<LecturaTicket> {
  const { texto: textoIA, datos } = await pedirJson(clave, peticionTicket(mimeType, base64), pedir);
  const ticket = limpiarTicket(datos);
  const vacio = ticket.total === null && ticket.subtotal === null && !ticket.vendor && !ticket.date;
  return { ticket: datos.is_document === false || vacio ? null : ticket, textoIA };
}
