import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { esPlanDePago, planEfectivo } from "@/lib/plan";
import { MODELOS, lineaRegistroIA } from "@/lib/ai/claude";
import { AVISO_FORMATO, AVISO_NO_ES_TICKET, AVISO_PESA, AVISO_TOPE, MAX_BYTES_DOCUMENTO } from "@/lib/ai/avisos";
import { formatoDe, leerTicket, respuestaSinLectura } from "@/lib/ai/ticket";
import { limitarTasa } from "@/lib/verifactu/seguridad-http";

export const maxDuration = 30; // OCR can take a few seconds

/** Documentos por cuenta y hora. Holgado: frena un uso automatizado, no a quien pasa sus tickets del mes. */
const MAX_ESCANEOS_POR_HORA = 60;
/** Y por día, contados en scan_jobs: el de la hora vive en la memoria de cada instancia del servidor. */
const MAX_ESCANEOS_POR_DIA = 200;

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  // ── Plan check: OCR requires Autónomo plan or higher ─────────────────────
  const ADMIN_EMAILS = ["iv.escudero.s@gmail.com", "iv.escudero@hotmail.com"];
  const isAdmin = ADMIN_EMAILS.includes(user.email ?? "");

  if (!isAdmin) {
    const { data: profileData } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();

    // Plan efectivo: Gratis si el plan de pago caducó hace más de 7 días (caducidad mensual, lib/plan.ts).
    if (!esPlanDePago(planEfectivo(profileData))) {
      return NextResponse.json({
        error: "plan_required",
        message: "El escaneo OCR con IA está disponible desde el plan Autónomo. Mejora tu plan para usar esta función.",
      }, { status: 402 });
    }
  }
  // ─────────────────────────────────────────────────────────────────────────

  // Parse multipart form data
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Formato de solicitud inválido" }, { status: 400 });
  }

  const imageFile = formData.get("image") as File | null;
  if (!imageFile) {
    return NextResponse.json({ error: "Falta el documento (campo 'image')" }, { status: 400 });
  }

  if (imageFile.size > MAX_BYTES_DOCUMENTO) {
    return NextResponse.json({ error: AVISO_PESA }, { status: 400 });
  }

  const bytes = Buffer.from(await imageFile.arrayBuffer());
  const formato = formatoDe(bytes);
  if (!formato) {
    return NextResponse.json({ error: AVISO_FORMATO }, { status: 400 });
  }

  const { count: escaneosHoy } = await supabase
    .from("scan_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (
    (escaneosHoy ?? 0) >= MAX_ESCANEOS_POR_DIA ||
    !limitarTasa(`ia-ticket:${user.id}`, MAX_ESCANEOS_POR_HORA, 60 * 60 * 1000).permitido
  ) {
    return NextResponse.json({ error: AVISO_TOPE, a_mano: true }, { status: 429 });
  }

  // Create a scan job record
  const { data: scanJob, error: jobError } = await supabase
    .from("scan_jobs")
    .insert({ user_id: user.id, status: "processing" })
    .select("id")
    .single();

  if (jobError || !scanJob) {
    // scan_jobs table may not exist yet (migration not run) — proceed without DB tracking
    console.error("scan_jobs insert error:", jobError?.message);
  }

  // Deja constancia en scan_jobs y en el registro del servidor; a la persona le llega un aviso en castellano.
  async function cerrarConError(detalle: string) {
    console.error(detalle);
    if (!scanJob) return;
    await supabase.from("scan_jobs").update({ status: "error", error_message: detalle }).eq("id", scanJob.id);
  }

  const claveIA = process.env.ANTHROPIC_API_KEY;

  if (!claveIA) {
    await cerrarConError("[IA] escaneo: falta ANTHROPIC_API_KEY");
    const { estado, cuerpo } = respuestaSinLectura(null);
    return NextResponse.json(cuerpo, { status: estado });
  }

  try {
    const { ticket, textoIA } = await leerTicket(claveIA, formato, bytes.toString("base64"));

    if (scanJob) {
      await supabase
        .from("scan_jobs")
        .update({ status: "done", raw_text: textoIA, extracted_data: ticket ?? {} })
        .eq("id", scanJob.id);
    }

    if (!ticket) {
      return NextResponse.json({ error: AVISO_NO_ES_TICKET, a_mano: true }, { status: 422 });
    }
    return NextResponse.json({ scanJobId: scanJob?.id || null, extracted: ticket });
  } catch (err) {
    await cerrarConError(lineaRegistroIA("escaneo", MODELOS.ticket, err));
    const { estado, cuerpo } = respuestaSinLectura(err, formato === "application/pdf" && bytes.includes("/Encrypt"));
    return NextResponse.json(cuerpo, { status: estado });
  }
}
