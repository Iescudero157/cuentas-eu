// Alta y cambios de un cliente de la agenda (1-ene-2027): qué se guarda y con qué NIF. Lo usan las rutas
// /api/clients, la ficha de Clientes (para avisar junto al campo) y la demo, que no pasa por el servidor.
import { normalizarNif, situacionNifCliente } from './verifactu/factura-fiscal.ts'

/** Los únicos campos que se guardan: nunca `id`, `user_id` ni `created_at`, aunque los mande el navegador. */
export const CAMPOS_CLIENTE = ['name', 'nif', 'email', 'address', 'phone', 'notes'] as const
export type CampoCliente = (typeof CAMPOS_CLIENTE)[number]
export type DatosCliente = Record<CampoCliente, string>

/** El mismo mensaje que da el conector (/api/v1/clientes). */
export const NIF_CLIENTE_NO_VALIDO =
  'Ese NIF no es un NIF español válido. Kuentas todavía no admite documentos extranjeros.'

export type ErrorCliente = { ok: false; campo?: CampoCliente; error: string }
export type Preparado<T> = { ok: true; datos: T } | ErrorCliente

function camposDe(entrada: unknown): Partial<DatosCliente> {
  const datos: Partial<DatosCliente> = {}
  if (!entrada || typeof entrada !== 'object') return datos
  for (const campo of CAMPOS_CLIENTE) {
    if (!Object.hasOwn(entrada, campo)) continue
    const valor = (entrada as Record<string, unknown>)[campo]
    if (typeof valor === 'string') datos[campo] = valor
    else if (valor === null) datos[campo] = ''
  }
  return datos
}

/** ¿Lleva la ficha un NIF guardado que no vale y que no se ha tocado? Entonces se avisa, pero no impide guardar. */
export function nifAntiguoSinCorregir(nif: string | null | undefined, nifGuardado: string | null | undefined): boolean {
  return situacionNifCliente(nif) === 'invalido' && nif === nifGuardado
}

export function prepararAltaCliente(entrada: unknown): Preparado<DatosCliente> {
  const datos: DatosCliente = { name: '', nif: '', email: '', address: '', phone: '', notes: '', ...camposDe(entrada) }
  if (!datos.name.trim()) return { ok: false, campo: 'name', error: 'El nombre es obligatorio' }
  if (situacionNifCliente(datos.nif) === 'invalido') return { ok: false, campo: 'nif', error: NIF_CLIENTE_NO_VALIDO }
  return { ok: true, datos: { ...datos, nif: normalizarNif(datos.nif) } }
}

/** Solo los campos que llegan. Un NIF que no vale se admite únicamente si es, letra a letra, el que ya estaba. */
export function prepararCambiosCliente(
  entrada: unknown,
  nifGuardado: string | null | undefined
): Preparado<Partial<DatosCliente>> {
  const datos = camposDe(entrada)
  if (Object.keys(datos).length === 0) return { ok: false, error: 'No hay ningún dato que guardar' }
  if (datos.name !== undefined && !datos.name.trim()) {
    return { ok: false, campo: 'name', error: 'El nombre es obligatorio' }
  }
  if (datos.nif !== undefined && !nifAntiguoSinCorregir(datos.nif, nifGuardado)) {
    if (situacionNifCliente(datos.nif) === 'invalido') return { ok: false, campo: 'nif', error: NIF_CLIENTE_NO_VALIDO }
    datos.nif = normalizarNif(datos.nif)
  }
  return { ok: true, datos }
}

// --- Lo que hacen las rutas, con el cliente de Supabase de la sesión (o uno de mentira en las pruebas) -------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supabase = any
export interface RespuestaCliente {
  estado: number
  cuerpo: Record<string, unknown>
}

const rechazo = ({ error, campo }: ErrorCliente): RespuestaCliente => ({
  estado: campo === 'nif' ? 422 : 400,
  cuerpo: { error, campo },
})

export async function crearCliente(supabase: Supabase, userId: string, entrada: unknown): Promise<RespuestaCliente> {
  const r = prepararAltaCliente(entrada)
  if (!r.ok) return rechazo(r)
  const { data, error } = await supabase.from('clients').insert({ user_id: userId, ...r.datos }).select().single()
  if (error) return { estado: 500, cuerpo: { error: error.message } }
  return { estado: 201, cuerpo: { client: data } }
}

export async function actualizarCliente(
  supabase: Supabase,
  userId: string,
  id: string,
  entrada: unknown
): Promise<RespuestaCliente> {
  const { data: guardado, error: errLeer } = await supabase
    .from('clients')
    .select('nif')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (errLeer) return { estado: 500, cuerpo: { error: errLeer.message } }
  if (!guardado) return { estado: 404, cuerpo: { error: 'Cliente no encontrado' } }

  const r = prepararCambiosCliente(entrada, guardado.nif)
  if (!r.ok) return rechazo(r)
  const { data, error } = await supabase
    .from('clients')
    .update(r.datos)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) return { estado: 500, cuerpo: { error: error.message } }
  return { estado: 200, cuerpo: { client: data } }
}
