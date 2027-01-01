import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { esPlanDePago, planEfectivo } from "@/lib/plan";
import { lineaRegistroIA } from "@/lib/ai/openai";
import { AVISO_NO_ES_TICKET, leerTicket, respuestaSinLectura } from "@/lib/ai/ticket";

export const maxDuration = 30; // OCR can take a few seconds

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
    return NextResponse.json({ error: "Se requiere una imagen (campo 'image')" }, { status: 400 });
  }

  const maxSizeBytes = 10 * 1024 * 1024; // 10 MB
  if (imageFile.size > maxSizeBytes) {
    return NextResponse.json({ error: "La imagen no puede superar los 10 MB" }, { status: 400 });
  }

  const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic"];
  const mimeType = imageFile.type || "image/jpeg";
  if (!allowedTypes.includes(mimeType) && !mimeType.startsWith("image/")) {
    return NextResponse.json({ error: "Formato de imagen no soportado. Usa JPEG, PNG o WEBP." }, { status: 400 });
  }

  // Convert to base64
  const buffer = await imageFile.arrayBuffer();
  const base64 = Buffer.from(buffer).toString("base64");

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

  const openaiKey = process.env.OPENAI_API_KEY;

  if (!openaiKey) {
    await cerrarConError("[IA] escaneo: falta OPENAI_API_KEY");
    const { estado, cuerpo } = respuestaSinLectura(null);
    return NextResponse.json(cuerpo, { status: estado });
  }

  try {
    const { ticket, textoIA } = await leerTicket(openaiKey, mimeType, base64);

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
    await cerrarConError(lineaRegistroIA("escaneo", err));
    const { estado, cuerpo } = respuestaSinLectura(err);
    return NextResponse.json(cuerpo, { status: estado });
  }
}
