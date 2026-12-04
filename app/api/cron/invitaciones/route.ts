import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { autorizacionCronValida } from "@/lib/verifactu/seguridad-http";
import { clienteServicio } from "@/lib/supabase/servicio";
import { esNifValido, normalizarNif } from "@/lib/verifactu/factura-fiscal";
import { decidirInvitacion, normalizarEmail, premioPadrino } from "@/lib/invitaciones";

// Programa de invitaciones (29-nov-2026). Cron diario de vercel.json: revisa las invitaciones pendientes
// (public.invitaciones, migración 20261129100000_invitaciones.sql) y premia al padrino con un mes cuando el invitado
// cumple las condiciones de lib/invitaciones.ts. Solo cambia profiles.plan y plan_expires_at con la service_role: no
// toca Stripe ni el TPV. Interruptor: KUENTAS_PREMIOS_INVITACION=0 en Vercel deja el cron calculando sin premiar
// («simulado»); con ?simular=1 también (para mirarlo a mano con el CRON_SECRET). Sin la migración no hace nada.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LOTE = 100;
const DIA_MS = 86_400_000;

type Servicio = NonNullable<ReturnType<typeof clienteServicio>>;
type Resultado = "premiada" | "pendiente" | "descartada" | "simulada" | "error";

interface Invitacion {
  id: string;
  padrino_id: string | null;
  invitado_id: string | null;
}

function faltaMigracion(error: { code?: string; message?: string }): boolean {
  const texto = `${error.code ?? ""} ${error.message ?? ""}`;
  return /42P01|PGRST205/.test(texto) || (/invitaciones/.test(texto) && /does not exist|schema cache/.test(texto));
}

function huella(valor: string): string {
  return createHash("sha256").update(valor).digest("hex");
}

/** Usuario de auth; null si ya no existe. Si la consulta falla, lanza y la invitación se queda pendiente. */
async function usuarioAuth(supabase: Servicio, id: string | null) {
  if (!id) return null;
  const { data, error } = await supabase.auth.admin.getUserById(id);
  if (error) {
    if (error.status === 404 || /not found/i.test(error.message)) return null;
    throw new Error(`usuario ${id}: ${error.message}`);
  }
  return data.user ?? null;
}

async function revisar(
  supabase: Servicio,
  inv: Invitacion,
  ahora: Date,
  simular: boolean
): Promise<{ resultado: Resultado; motivo?: string }> {
  const [invitado, padrinoAuth] = await Promise.all([
    usuarioAuth(supabase, inv.invitado_id),
    usuarioAuth(supabase, inv.padrino_id),
  ]);

  // select("*") de los dos perfiles: NIF y plan (funciona antes y después de la migración de caducidad mensual).
  const ids = [invitado?.id, padrinoAuth?.id].filter((x): x is string => Boolean(x));
  let perfiles: Record<string, unknown>[] = [];
  if (ids.length) {
    const { data, error } = await supabase.from("profiles").select("*").in("id", ids);
    if (error) throw new Error(`perfiles: ${error.message}`);
    perfiles = (data ?? []) as Record<string, unknown>[];
  }
  const perfilInvitado = perfiles.find((p) => p.id === invitado?.id);
  const perfilPadrino = perfiles.find((p) => p.id === padrinoAuth?.id);
  const nifEscrito = String(perfilInvitado?.nif ?? "").trim();
  const nifInvitado = normalizarNif(nifEscrito);
  const nifPadrino = normalizarNif(perfilPadrino?.nif as string | null | undefined);

  // Primera factura emitida con VERI*FACTU (emitida, rectificada o canjeada después; las anuladas no cuentan).
  let primeraEmision: Date | null = null;
  if (invitado) {
    const { data, error } = await supabase
      .from("invoices")
      .select("emitida_at")
      .eq("user_id", invitado.id)
      .in("verifactu_estado", ["emitida", "rectificada", "sustituida"])
      .not("emitida_at", "is", null)
      .order("emitida_at", { ascending: true })
      .limit(1);
    if (error) throw new Error(`facturas: ${error.message}`);
    const emitida = data?.[0]?.emitida_at as string | undefined;
    primeraEmision = emitida ? new Date(emitida) : null;
  }

  // ¿Otra cuenta con el mismo NIF (tal como se escribió o normalizado)?
  let nifEnOtraCuenta = false;
  if (invitado && nifInvitado) {
    const variantes = Array.from(new Set([nifInvitado, nifEscrito]));
    const { data, error } = await supabase.from("profiles").select("id").in("nif", variantes).neq("id", invitado.id).limit(1);
    if (error) throw new Error(`NIF: ${error.message}`);
    nifEnOtraCuenta = (data ?? []).length > 0;
  }

  // ¿Ya hubo un premio con ese NIF o con ese email? (huellas SHA-256, como las guarda la invitación premiada)
  const nifHuella = nifInvitado ? huella(`nif:${nifInvitado}`) : null;
  const emailHuella = invitado?.email ? huella(`email:${normalizarEmail(invitado.email)}`) : null;
  let yaPremiado = false;
  for (const [columna, valor] of [
    ["nif_huella", nifHuella],
    ["email_huella", emailHuella],
  ] as const) {
    if (!valor || yaPremiado) continue;
    const { data, error } = await supabase.from("invitaciones").select("id").eq("estado", "premiada").eq(columna, valor).limit(1);
    if (error) throw new Error(`premios: ${error.message}`);
    yaPremiado = (data ?? []).length > 0;
  }

  // Premios del padrino en los últimos 12 meses.
  let premios12Meses = 0;
  if (padrinoAuth) {
    const { count, error } = await supabase
      .from("invitaciones")
      .select("id", { count: "exact", head: true })
      .eq("padrino_id", padrinoAuth.id)
      .eq("estado", "premiada")
      .gte("resuelta_at", new Date(ahora.getTime() - 365 * DIA_MS).toISOString());
    if (error) throw new Error(`tope: ${error.message}`);
    premios12Meses = count ?? 0;
  }

  const planPadrino =
    padrinoAuth && perfilPadrino
      ? {
          plan: (perfilPadrino.plan as string | null | undefined) ?? null,
          plan_expires_at: (perfilPadrino.plan_expires_at as string | null | undefined) ?? null,
        }
      : null;

  const decision = decidirInvitacion({
    ahora,
    altaInvitado: invitado ? new Date(invitado.created_at) : null,
    emailConfirmado: Boolean(invitado?.email_confirmed_at),
    emailInvitado: invitado?.email ?? null,
    nifInvitado,
    nifValido: nifInvitado !== "" && esNifValido(nifInvitado),
    primeraEmision,
    nifEnOtraCuenta,
    yaPremiado,
    padrino: planPadrino,
    emailPadrino: padrinoAuth?.email ?? null,
    nifPadrino,
    premiosPadrino12Meses: premios12Meses,
    excluir: process.env.KUENTAS_INVITACIONES_EXCLUIR ?? "",
  });

  if (decision.accion === "esperar") return { resultado: "pendiente" };
  const premio = decision.accion === "premiar" && planPadrino ? premioPadrino(planPadrino, ahora) : null;
  const motivo = decision.accion === "descartar" ? decision.motivo : premio ? null : "padrino_sin_caducidad";
  if (simular) return { resultado: "simulada", motivo: motivo ?? "premiar" };

  const descartar = async (por: string) => {
    const { error } = await supabase
      .from("invitaciones")
      .update({ estado: "descartada", motivo: por, resuelta_at: ahora.toISOString() })
      .eq("id", inv.id)
      .eq("estado", "pendiente");
    if (error) throw new Error(`descartar: ${error.message}`);
    return { resultado: "descartada" as const, motivo: por };
  };
  if (motivo || !premio || !planPadrino || !padrinoAuth) return descartar(motivo ?? "padrino_sin_caducidad");

  // 1) Se reclama la invitación: si otro proceso se adelantó no hace nada, y los índices únicos impiden un segundo
  //    premio con el mismo NIF o el mismo email.
  const { data: reclamada, error: errorReclamar } = await supabase
    .from("invitaciones")
    .update({
      estado: "premiada",
      motivo: null,
      resuelta_at: ahora.toISOString(),
      nif_huella: nifHuella,
      email_huella: emailHuella,
      premio_plan: premio.plan,
      premio_hasta: premio.caducidad.toISOString(),
    })
    .eq("id", inv.id)
    .eq("estado", "pendiente")
    .select("id");
  if (errorReclamar) {
    if (errorReclamar.code === "23505") return descartar("ya_premiado");
    throw new Error(`reclamar: ${errorReclamar.message}`);
  }
  if (!reclamada || reclamada.length === 0) return { resultado: "pendiente", motivo: "ya_resuelta" };

  // 2) El mes del padrino, solo si su caducidad sigue siendo la leída (un pago a la vez no se pisa). Como en cada
  //    pago, se vacía la lista de avisos de caducidad.
  let cambio = supabase
    .from("profiles")
    .update({
      plan: premio.plan,
      plan_expires_at: premio.caducidad.toISOString(),
      plan_avisos_enviados: [],
      updated_at: ahora.toISOString(),
    })
    .eq("id", padrinoAuth.id);
  cambio = planPadrino.plan_expires_at
    ? cambio.eq("plan_expires_at", planPadrino.plan_expires_at)
    : cambio.is("plan_expires_at", null);
  const { data: hecho, error: errorPlan } = await cambio.select("id");
  if (errorPlan || !hecho || hecho.length === 0) {
    // Se deshace la reclamación y se vuelve a intentar mañana.
    await supabase
      .from("invitaciones")
      .update({
        estado: "pendiente",
        resuelta_at: null,
        nif_huella: null,
        email_huella: null,
        premio_plan: null,
        premio_hasta: null,
      })
      .eq("id", inv.id);
    if (errorPlan) throw new Error(`plan del padrino: ${errorPlan.message}`);
    return { resultado: "pendiente", motivo: "reintentar" };
  }
  return { resultado: "premiada" };
}

export async function GET(request: Request) {
  if (!autorizacionCronValida(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const supabase = clienteServicio();
  if (!supabase) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL no configurados" },
      { status: 500 }
    );
  }

  const simular =
    process.env.KUENTAS_PREMIOS_INVITACION === "0" || new URL(request.url).searchParams.get("simular") === "1";
  const { data, error } = await supabase
    .from("invitaciones")
    .select("id, padrino_id, invitado_id")
    .eq("estado", "pendiente")
    .order("created_at", { ascending: true })
    .limit(LOTE);
  if (error) {
    if (faltaMigracion(error)) return NextResponse.json({ migracion_aplicada: false, revisadas: 0 });
    console.error("[cron/invitaciones] Error leyendo invitaciones:", error.message);
    return NextResponse.json({ error: "Error leyendo invitaciones" }, { status: 500 });
  }

  const ahora = new Date();
  const resultados: Record<string, number> = {};
  const motivos: Record<string, number> = {};
  for (const inv of (data ?? []) as Invitacion[]) {
    let r: { resultado: Resultado; motivo?: string };
    try {
      r = await revisar(supabase, inv, ahora, simular);
    } catch (e) {
      console.error(`[cron/invitaciones] Invitación ${inv.id}:`, e instanceof Error ? e.message : e);
      r = { resultado: "error" };
    }
    resultados[r.resultado] = (resultados[r.resultado] ?? 0) + 1;
    if (r.motivo) motivos[r.motivo] = (motivos[r.motivo] ?? 0) + 1;
  }

  return NextResponse.json({
    migracion_aplicada: true,
    simulado: simular,
    revisadas: (data ?? []).length,
    resultados,
    motivos,
  });
}
