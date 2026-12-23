// Retención de IRPF con la que nace una factura (23-dic-2026). Lógica pura.
// Antes era siempre el 15 %: quien tenía el 7 % en Ajustes, o era una sociedad, debía acordarse de cambiarlo en
// cada factura. La retención de los profesionales es del 15 %, o del 7 % el año en que empiezan y los dos
// siguientes (art. 95.1 RIRPF); las facturas de una sociedad no llevan retención de IRPF. Las de una
// comunidad de bienes o una sociedad civil pueden llevarla (art. 89.2 LIRPF): en ellas manda el perfil.
import { esComunidadOSociedadCivil, esPersonaJuridica } from "../tax-calculator.ts";

/** Los tipos que admite el formulario de factura. */
export const RETENCIONES_IRPF: readonly number[] = [0, 7, 15];
const RETENCION_GENERAL = 15;

export function retencionPorDefecto(
  perfil: { nif?: string | null; retencion_irpf?: number | string | null } | null | undefined
): number {
  if (!perfil) return RETENCION_GENERAL;
  if (esPersonaJuridica(perfil.nif) && !esComunidadOSociedadCivil(perfil.nif)) return 0;
  if (perfil.retencion_irpf === null || perfil.retencion_irpf === undefined || perfil.retencion_irpf === "") return RETENCION_GENERAL;
  const tipo = Number(perfil.retencion_irpf);
  return RETENCIONES_IRPF.includes(tipo) ? tipo : RETENCION_GENERAL;
}
