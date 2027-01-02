import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { accesoPrevisionCaja, fechaMadrid } from "@/lib/plan";
import { calcularPrevision, rangoPrevision, type MovimientoCaja } from "@/lib/prevision-caja";

export const dynamic = "force-dynamic";

const SIN_CACHE = { headers: { "Cache-Control": "private, no-store" } };
const FILAS_POR_LECTURA = 1000;

/**
 * Previsión de caja de la cuenta. Es de los planes Creator y Business desde el 1-feb-2027 (lib/plan.ts): a los demás
 * se les contesta 402 sin leer sus movimientos. Hasta ese día, `aviso` dice si la cuenta la va a perder.
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  // select("*"): el plan y su caducidad, como en las demás rutas que miran el plan.
  const { data: perfil, error: errorPerfil } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  // Si no se ha podido leer el plan, no se le dice a quien paga que no lo tiene: se dice que ha fallado.
  if (errorPerfil) {
    return NextResponse.json({ error: "No se ha podido leer tu plan" }, { status: 500 });
  }

  const ahora = new Date();
  const acceso = accesoPrevisionCaja(perfil, ahora);
  if (acceso === "cerrada") {
    return NextResponse.json(
      { error: "plan_required", message: "La previsión de caja está disponible en los planes Creator y Business." },
      { status: 402, ...SIN_CACHE }
    );
  }

  const hoy = fechaMadrid(ahora);
  const { desde, antesDe } = rangoPrevision(hoy);
  const movimientos: MovimientoCaja[] = [];
  // Supabase devuelve como mucho 1.000 filas por lectura
  for (let inicio = 0; ; inicio += FILAS_POR_LECTURA) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, type, amount, date")
      .eq("user_id", user.id)
      .gte("date", desde)
      .lt("date", antesDe)
      .order("id")
      .range(inicio, inicio + FILAS_POR_LECTURA - 1);
    if (error) {
      return NextResponse.json({ error: "No se han podido leer tus movimientos" }, { status: 500 });
    }
    movimientos.push(...(data ?? []));
    if ((data ?? []).length < FILAS_POR_LECTURA) break;
  }

  return NextResponse.json({ prevision: calcularPrevision(movimientos, hoy), aviso: acceso === "aviso" }, SIN_CACHE);
}
