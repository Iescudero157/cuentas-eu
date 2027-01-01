// Llamada a OpenAI para las dos funciones con IA de la app: leer un ticket (/api/scan) y proponer la categoría de un
// gasto (/api/ai/categorize). El modelo se cambia SOLO aquí. Sin dependencias, para poder probarlo con respuestas simuladas.
//
// gpt-4o-mini se apaga el 14-ene-2027; OpenAI propone gpt-6-luna (developers.openai.com/api/docs/deprecations, 1-ene-2027).

export const MODELO_IA = "gpt-6-luna";

const URL_OPENAI = "https://api.openai.com/v1/chat/completions";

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
  | "respuesta_ilegible";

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
export function lineaRegistroIA(funcion: string, err: unknown): string {
  if (err instanceof ErrorIA) {
    return `[IA] ${funcion}: ${err.motivo} (modelo ${MODELO_IA}, estado ${err.estado ?? "-"}): ${err.message}`;
  }
  return `[IA] ${funcion}: error inesperado (modelo ${MODELO_IA}): ${err instanceof Error ? err.message : String(err)}`;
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

export type ParteMensaje =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail: "high" } };

export interface PeticionJson {
  sistema: string;
  usuario: string | ParteMensaje[];
  /** Nombre y esquema JSON (Structured Outputs): todos los campos en `required` y sin propiedades añadidas. */
  nombre: string;
  esquema: Record<string, unknown>;
  maxTokens: number;
  esperaMs: number;
}

/**
 * Cuerpo de la petición. gpt-6-luna razona por defecto (esfuerzo «medium») y lo razonado gasta de
 * `max_completion_tokens`: para leer un ticket no hace falta, así que va en «none».
 */
export function cuerpoPeticion(p: PeticionJson) {
  return {
    model: MODELO_IA,
    reasoning_effort: "none",
    max_completion_tokens: p.maxTokens,
    store: false,
    response_format: { type: "json_schema", json_schema: { name: p.nombre, strict: true, schema: p.esquema } },
    messages: [
      { role: "system", content: p.sistema },
      { role: "user", content: p.usuario },
    ],
  };
}

function motivoPorEstado(estado: number, codigo: string): MotivoFalloIA {
  if (estado === 404 || codigo === "model_not_found" || codigo === "model_deprecated") return "modelo_no_disponible";
  // Sin crédito también llega como 429, pero esperar no lo arregla: hay que recargar la cuenta de OpenAI.
  if (codigo === "credit_balance_exhausted" || codigo === "insufficient_quota") return "sin_saldo";
  if (estado === 429) return "demasiadas_peticiones";
  if (estado === 401 || estado === 403) return "clave";
  return estado >= 500 ? "servicio" : "peticion_rechazada";
}

interface RespuestaChat {
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
}

/** Pide un JSON a la IA y lo devuelve ya leído. Cualquier fallo sale como ErrorIA. */
export async function pedirJson(
  clave: string,
  p: PeticionJson,
  pedir: typeof fetch = fetch
): Promise<{ texto: string; datos: Record<string, unknown> }> {
  let estado: number;
  let cuerpo: unknown;
  try {
    const resp = await pedir(URL_OPENAI, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clave}` },
      body: JSON.stringify(cuerpoPeticion(p)),
      signal: AbortSignal.timeout(p.esperaMs),
    });
    estado = resp.status;
    const texto = await resp.text();
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      cuerpo = null;
    }
  } catch (err) {
    throw new ErrorIA("sin_respuesta", err instanceof Error ? `${err.name}: ${err.message}` : "sin conexión");
  }

  if (estado < 200 || estado > 299) {
    const error = (cuerpo as { error?: { code?: unknown; message?: unknown } } | null)?.error;
    const codigo = typeof error?.code === "string" ? error.code : "";
    // El mensaje de un 401 repite parte de la clave: no va al registro.
    const detalle = estado === 401 ? "clave rechazada" : String(error?.message ?? "sin detalle").slice(0, 300);
    throw new ErrorIA(motivoPorEstado(estado, codigo), detalle, estado);
  }

  const eleccion = (cuerpo as RespuestaChat | null)?.choices?.[0];
  if (eleccion?.message?.refusal) throw new ErrorIA("rechazo_del_modelo", "el modelo no ha querido contestar", estado);
  const texto = eleccion?.message?.content ?? "";
  const datos = leerJson(texto);
  if (datos) return { texto, datos };
  if (eleccion?.finish_reason === "length") throw new ErrorIA("respuesta_cortada", "JSON a medias", estado);
  throw new ErrorIA("respuesta_ilegible", texto ? "no es un JSON" : "respuesta vacía", estado);
}
