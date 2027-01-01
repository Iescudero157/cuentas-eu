// Leer un ticket o una factura con la IA: qué se pide, cómo se limpia lo que llega y qué se le dice a la persona cuando
// no se puede (./avisos.ts). Lo usa /api/scan. La llamada está en ./claude.ts.
import { AVISO_IA_CAIDA, AVISO_IA_ILEGIBLE, AVISO_PDF_CLAVE, AVISO_PDF_LARGO } from "./avisos.ts";
import { ErrorIA, MODELOS, pedirJson, type PeticionJson } from "./claude.ts";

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

/** Lo que contesta /api/scan cuando no hay lectura. `a_mano` abre el formulario vacío, con el documento al lado. */
export function respuestaSinLectura(err: unknown, pdfCifrado = false): { estado: number; cuerpo: { error: string; a_mano: true } } {
  const motivo = err instanceof ErrorIA ? err.motivo : null;
  const aviso =
    motivo === "documento_largo"
      ? AVISO_PDF_LARGO
      : motivo === "peticion_rechazada" && pdfCifrado
        ? AVISO_PDF_CLAVE
        : motivo !== null && ["fichero_ilegible", "respuesta_ilegible", "respuesta_cortada", "rechazo_del_modelo"].includes(motivo)
          ? AVISO_IA_ILEGIBLE
          : AVISO_IA_CAIDA;
  return { estado: aviso === AVISO_IA_CAIDA ? 503 : 422, cuerpo: { error: aviso, a_mano: true } };
}

const SISTEMA = `Eres un asistente contable para autónomos españoles. Analiza la foto o el PDF de una factura, ticket de compra o recibo y extrae sus datos.

Reglas importantes:
- is_document: false si no es una factura, un ticket ni un recibo. Entonces no inventes nada: null en todos los números y textos.
- No inventes nunca un dato: si un campo no se lee o no aparece, null. Si dudas de una cifra o de la fecha, null y dilo en notes.
- date: formato YYYY-MM-DD. En España la fecha va como día/mes/año: 05/12/26 es 2026-12-05.
- vendor: nombre de quien emite el documento. description: el concepto, en pocas palabras.
- total: lo que se paga, con el IVA incluido. No es lo entregado en efectivo ni el cambio.
- subtotal: la base imponible. iva_amount: la cuota de IVA. Con varios tipos de IVA, la suma de las bases y la suma de las cuotas.
- iva_rate: 0, 4, 10 o 21. Con varios tipos de IVA, el de la base más alta, y dilo en notes.
- El IGIC, el IPSI y el IVA de otro país no son IVA español: iva_rate e iva_amount, null, y dilo en notes.
- currency: la moneda de los importes, con su código de tres letras (EUR, USD, GBP…). Si no se ve ninguna, null. No lo repitas en notes.
- Si el documento no desglosa la base o la cuota, null: no las calcules.
- Si hay varias facturas o tickets, los datos del primero, y dilo en notes.
- type: "gasto" para tickets y facturas de compra (lo más habitual), "ingreso" si es una factura emitida por el autónomo a un cliente.
- deductible: true si el gasto es deducible como gasto de actividad profesional en España.
- confidence: entre 0 y 1, según lo bien que se lee el documento.
- notes: en castellano y en una frase, solo si hay una cifra, una fecha u otro dato del documento que revisar; si no, null. No des consejos fiscales.`;

/** Ocho páginas llenas de letra, o veinticinco casi vacías. Un PDF enorme costaría mucho más que cualquier ticket. */
const MAX_TOKENS_PDF = 45_000;

const nulo = (tipo: "string" | "number") => ({ type: [tipo, "null"] });

const PROPIEDADES: Record<string, unknown> = {
  is_document: { type: "boolean" },
  date: nulo("string"),
  vendor: nulo("string"),
  description: nulo("string"),
  subtotal: nulo("number"),
  iva_rate: { anyOf: [{ type: "number", enum: [0, 4, 10, 21] }, { type: "null" }] },
  iva_amount: nulo("number"),
  total: nulo("number"),
  currency: nulo("string"),
  type: { type: "string", enum: ["gasto", "ingreso"] },
  category: { type: "string", enum: [...CATEGORIAS] },
  deductible: { type: "boolean" },
  confidence: { type: "number" },
  notes: nulo("string"),
};

export type Formato = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";

/** El formato, por los primeros bytes: el que dice el navegador sale de la extensión, y la IA rechaza el que no coincide. */
export function formatoDe(bytes: Buffer): Formato | null {
  const en = (desde: number, hasta: number) => bytes.toString("latin1", desde, hasta);
  if (en(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (en(0, 4) === "\x89PNG") return "image/png";
  if (en(0, 4) === "GIF8") return "image/gif";
  if (en(0, 4) === "RIFF" && en(8, 12) === "WEBP") return "image/webp";
  return en(0, 1024).includes("%PDF-") ? "application/pdf" : null;
}

export function peticionTicket(formato: Formato, base64: string): PeticionJson {
  const pdf = formato === "application/pdf";
  return {
    modelo: MODELOS.ticket,
    sistema: SISTEMA,
    usuario: [
      pdf
        ? { type: "document", source: { type: "base64", media_type: formato, data: base64 } }
        : { type: "image", source: { type: "base64", media_type: formato, data: base64 } },
      { type: "text", text: "Extrae los datos contables de este documento." },
    ],
    esquema: {
      type: "object",
      properties: PROPIEDADES,
      required: Object.keys(PROPIEDADES),
      additionalProperties: false,
    },
    maxTokens: 4_000,
    // La función de Vercel se corta a los 30 s: hay que contestar antes para poder dar el aviso.
    esperaMs: 24_000,
    ...(pdf && { maxEntrada: MAX_TOKENS_PDF }),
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
  // Un importe en otra moneda no se apunta como euros: se dice en la nota y lo escribe la persona.
  const moneda = (texto(d.currency) ?? "EUR").toUpperCase();
  const enEuros = moneda === "EUR" || moneda === "€";
  const total = numero(d.total);
  const importe = (v: unknown) => (enEuros ? numero(v) : null);
  const cifra = total === null ? "" : `, con un total de ${total.toLocaleString("es-ES", { minimumFractionDigits: 2 })}`;
  const notas = [enEuros ? null : `El documento está en ${moneda}${cifra}: escribe tú el total en euros.`, texto(d.notes)];
  return {
    date: fecha(d.date),
    vendor: texto(d.vendor),
    description: texto(d.description),
    subtotal: importe(d.subtotal),
    iva_rate: tipo !== null && [0, 4, 10, 21].includes(tipo) ? tipo : null,
    iva_amount: importe(d.iva_amount),
    total: importe(d.total),
    type: d.type === "ingreso" ? "ingreso" : "gasto",
    category: (CATEGORIAS as readonly unknown[]).includes(d.category) ? String(d.category) : "otros",
    deductible: d.deductible === true,
    confidence: Math.min(1, Math.max(0, confianza ?? 0)),
    notes: notas.filter(Boolean).join(" ") || null,
  };
}

export interface LecturaTicket {
  /** null cuando el documento no es un ticket ni una factura. */
  ticket: TicketLeido | null;
  textoIA: string;
}

export async function leerTicket(
  clave: string,
  formato: Formato,
  base64: string,
  pedir: typeof fetch = fetch
): Promise<LecturaTicket> {
  const { texto: textoIA, datos } = await pedirJson(clave, peticionTicket(formato, base64), pedir);
  const ticket = limpiarTicket(datos);
  const vacio = numero(datos.total) === null && numero(datos.subtotal) === null && !ticket.vendor && !ticket.date;
  return { ticket: datos.is_document === false || vacio ? null : ticket, textoIA };
}
