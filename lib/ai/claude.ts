// Llamada a Claude (Anthropic) para las dos funciones con IA de la app: leer un ticket (/api/scan) y proponer la
// categoría de un gasto (/api/ai/categorize). Los modelos se cambian SOLO aquí. Las pruebas pasan un `fetch` simulado.
import Anthropic from "@anthropic-ai/sdk";

/**
 * Medido el 1-ene-2027 con tickets y gastos inventados. En los tickets, Opus es el único que deja en blanco la cifra que
 * no se lee; los otros dos ponen una equivocada. En las categorías aciertan los tres, y Haiku cuesta cuarenta veces menos.
 */
export const MODELOS = { ticket: "claude-opus-5-6", categoria: "claude-haiku-5-5" } as const;
export type ModeloIA = (typeof MODELOS)[keyof typeof MODELOS];

/** Por qué no ha contestado la IA. Va al registro del servidor; a la persona se le enseña otro texto. */
export type MotivoFalloIA =
  | "modelo_no_disponible"
  | "demasiadas_peticiones"
  | "sin_saldo"
  | "clave"
  | "peticion_rechazada"
  | "servicio"
  | "sin_respuesta"
  | "rechazo_del_modelo"
  | "respuesta_cortada"
  | "respuesta_ilegible"
  | "fichero_ilegible"
  | "documento_largo";

export class ErrorIA extends Error {
  motivo: MotivoFalloIA;
  estado: number | null;

  constructor(motivo: MotivoFalloIA, detalle: string, estado: number | null = null) {
    super(detalle);
    this.name = "ErrorIA";
    this.motivo = motivo;
    this.estado = estado;
  }
}

/** Línea para el registro del servidor: motivo, estado y modelo, sin nada de lo que ha mandado el usuario. */
export function lineaRegistroIA(funcion: string, modelo: ModeloIA, err: unknown): string {
  if (err instanceof ErrorIA) {
    return `[IA] ${funcion}: ${err.motivo} (modelo ${modelo}, estado ${err.estado ?? "-"}): ${err.message}`;
  }
  return `[IA] ${funcion}: error inesperado (modelo ${modelo}): ${err instanceof Error ? err.message : String(err)}`;
}

/** El objeto JSON que hay en un texto: tal cual, entre comillas de código o con texto alrededor. Si no lo hay, null. */
export function leerJson(texto: string): Record<string, unknown> | null {
  const candidatos = [texto, texto.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1], texto.match(/\{[\s\S]*\}/)?.[0]];
  for (const c of candidatos) {
    if (!c?.trim()) continue;
    try {
      const valor: unknown = JSON.parse(c);
      if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor as Record<string, unknown>;
    } catch {
      // se prueba con el siguiente
    }
  }
  return null;
}

export interface PeticionJson {
  modelo: ModeloIA;
  sistema: string;
  usuario: string | Anthropic.Beta.BetaContentBlockParam[];
  /** Esquema JSON de la respuesta: todos los campos en `required`; lo que pueda faltar admite null. */
  esquema: Record<string, unknown>;
  maxTokens: number;
  /** Plazo para todo, con el reintento incluido. */
  esperaMs: number;
  /** Si el documento pasa de estos tokens, no se lee: contarlos es gratis; leerlos, no. */
  maxEntrada?: number;
}

/**
 * Cuerpo de la petición. Claude puede razonar antes de contestar y eso gasta de `max_tokens`: con esfuerzo «low» basta.
 * Si un filtro de seguridad de Opus rechaza un documento, la API lo repite con otro modelo; Haiku no admite ese campo.
 */
export function cuerpoPeticion(p: PeticionJson): Anthropic.Beta.Messages.MessageCreateParamsNonStreaming {
  return {
    model: p.modelo,
    max_tokens: p.maxTokens,
    output_config: { effort: "low", format: { type: "json_schema", schema: p.esquema } },
    system: p.sistema,
    messages: [{ role: "user", content: p.usuario }],
    ...(p.modelo === "claude-opus-5-6" && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
  };
}

/** Códigos de la API cuando el fallo es de la foto o del PDF: dañado, con contraseña, demasiado grande… */
const DEL_FICHERO = ["media_processing_failed", "image_dimensions_too_large", "document_text_limit_exceeded"];

function aErrorIA(err: unknown): ErrorIA {
  if (err instanceof ErrorIA) return err;
  // Sin conexión o pasado el plazo. También es un APIError: se mira antes.
  if (err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.APIUserAbortError) {
    return new ErrorIA("sin_respuesta", err.message);
  }
  if (!(err instanceof Anthropic.APIError)) {
    return new ErrorIA("sin_respuesta", err instanceof Error ? `${err.name}: ${err.message}` : "error desconocido");
  }
  const estado: number | null = err.status ?? null;
  const motivo: MotivoFalloIA =
    err.errorCode !== null && DEL_FICHERO.includes(err.errorCode)
      ? "fichero_ilegible"
      : estado === 402 || err.errorCode === "enforced_spend_limit_reached"
        ? "sin_saldo"
        : estado === 404
          ? "modelo_no_disponible"
          : estado === 429
            ? "demasiadas_peticiones"
            : estado === 401 || estado === 403
              ? "clave"
              : estado !== null && estado >= 500
                ? "servicio"
                : "peticion_rechazada";
  return new ErrorIA(motivo, motivo === "clave" ? "clave rechazada" : err.message.slice(0, 300), estado);
}

/** Pide un JSON a la IA y lo devuelve ya leído. Cualquier fallo sale como ErrorIA. */
export async function pedirJson(
  clave: string,
  p: PeticionJson,
  pedir: typeof fetch = fetch
): Promise<{ texto: string; datos: Record<string, unknown> }> {
  let respuesta: Anthropic.Beta.BetaMessage;
  try {
    const cliente = new Anthropic({ apiKey: clave, fetch: pedir, maxRetries: 1 });
    const opciones = { signal: AbortSignal.timeout(p.esperaMs) };
    const cuerpo = cuerpoPeticion(p);
    if (p.maxEntrada) {
      const { model, system, messages } = cuerpo;
      const { input_tokens } = await cliente.beta.messages.countTokens({ model, system, messages }, opciones);
      if (input_tokens > p.maxEntrada) throw new ErrorIA("documento_largo", `${input_tokens} tokens`);
    }
    respuesta = await cliente.beta.messages.create(cuerpo, opciones);
  } catch (err) {
    throw aErrorIA(err);
  }

  // Una avería puede contestar 200 con algo que no es un mensaje
  if (!Array.isArray(respuesta?.content)) throw new ErrorIA("servicio", "la respuesta no es un mensaje");
  if (respuesta.stop_reason === "refusal") throw new ErrorIA("rechazo_del_modelo", "el modelo no ha querido contestar");
  if (respuesta.stop_reason === "max_tokens") throw new ErrorIA("respuesta_cortada", "JSON a medias");
  const texto = respuesta.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const datos = respuesta.stop_reason === "schema_enforcement_failed" ? null : leerJson(texto);
  if (!datos) throw new ErrorIA("respuesta_ilegible", texto ? `no es un JSON (${respuesta.stop_reason})` : "respuesta vacía");
  return { texto, datos };
}
