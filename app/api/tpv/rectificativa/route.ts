import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { ErrorEmision, hoyEnEspana } from "@/lib/verifactu/emision";
import { ErrorValidacionRegistro } from "@/lib/verifactu/registro-alta";
import {
  construirBorradorRectificativa,
  emitirRectificativa,
  type BorradorRectificativa,
  type FacturaRectificable,
} from "@/lib/verifactu/rectificacion";
import { esMismaRectificativa, totalCuadra, validarPeticionRectificativa } from "@/lib/tpv/rectificativa-tpv";
import { NIF_EMPRESA_TPV } from "@/lib/tpv/factura-tpv";
import { pdfBase64, secretoValido, usuarioDe } from "@/lib/tpv/servidor-tpv";

// Rectificativa de una factura ya emitida, pedida desde el PC de la empresa (Iván, 30-dic-2026) con el secreto
// TPV_FACTURAS_SECRET, igual que /api/tpv/factura. La emite el motor de siempre (emitirRectificativa: serie R o RS,
// registro R1-R5 encadenado y cola de remisión); aquí solo se busca la factura por su número y se comprueba el total.
//  · Sin `emitir: true` no escribe nada: devuelve cómo quedaría.
//  · Con `emitir: true`, solo emite si el total calculado es exactamente `total_esperado_cent`.
//  · Repetir la misma petición devuelve la rectificativa ya emitida, no otra; dos a la vez, se para al menos una.

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!secretoValido(request.headers.get("x-tpv-secret"))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "peticion_invalida", message: "Cuerpo JSON inválido" }, { status: 400 });
  }
  const v = validarPeticionRectificativa(body);
  if (!v.ok) return NextResponse.json({ error: "peticion_invalida", message: v.error }, { status: 400 });
  const p = v.peticion;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabase = url && serviceKey ? createServiceClient(url, serviceKey, { auth: { persistSession: false } }) : null;
  const userId = supabase ? await usuarioDe(supabase, p.empresa) : null;
  if (!userId || !supabase) {
    return NextResponse.json(
      { error: "empresa_sin_configurar", message: `Falta la cuenta de Kuentas de ${p.empresa} o la clave de servicio` },
      { status: 503 }
    );
  }

  // La cuenta elegida tiene que ser la de la empresa pedida y tener VERI*FACTU activo.
  const { data: obligado } = await supabase
    .from("sif_config")
    .select("nif_obligado, activo")
    .eq("user_id", userId)
    .maybeSingle();
  if (!obligado || obligado.nif_obligado !== NIF_EMPRESA_TPV[p.empresa] || !obligado.activo) {
    return NextResponse.json(
      { error: "empresa_no_coincide", message: `La cuenta no es la de ${p.empresa} o no tiene VERI*FACTU activo` },
      { status: 409 }
    );
  }

  const { data: original, error: errOriginal } = await supabase
    .from("invoices")
    .select("*")
    .eq("user_id", userId)
    .eq("numero_fiscal", p.factura)
    .maybeSingle();
  if (errOriginal) {
    console.error("TPV rectificativa: error leyendo la factura:", errOriginal);
    return NextResponse.json({ error: "factura_error" }, { status: 500 });
  }
  if (!original) {
    return NextResponse.json({ error: "factura_no_encontrada", message: `No existe la factura ${p.factura}` }, { status: 404 });
  }

  // Mismas rectificativas previas que mira el motor: las emitidas por diferencias sobre esta factura.
  const { data: previas, error: errPrevias } = await supabase
    .from("invoices")
    .select("*")
    .eq("user_id", userId)
    .eq("rectifica_invoice_id", original.id)
    .eq("tipo_rectificativa", "I")
    .in("verifactu_estado", ["emitida", "rectificada"])
    .order("created_at", { ascending: true });
  if (errPrevias) {
    console.error("TPV rectificativa: error leyendo las rectificativas previas:", errPrevias);
    return NextResponse.json({ error: "factura_error" }, { status: 500 });
  }

  const parametros = {
    modo: p.modo,
    baseCorrecta: p.base_correcta_cent === undefined ? undefined : p.base_correcta_cent / 100,
    motivo: p.motivo,
    tipo: p.tipo ?? null,
  };

  let previsto: BorradorRectificativa;
  try {
    previsto = construirBorradorRectificativa(
      original as unknown as FacturaRectificable,
      { ...parametros, hoy: hoyEnEspana() },
      (previas ?? []).reduce(
        (acc, x) => ({
          subtotal: acc.subtotal + Number(x.subtotal ?? 0),
          iva: acc.iva + Number(x.iva ?? 0),
          irpf: acc.irpf + Number(x.irpf ?? 0),
        }),
        { subtotal: 0, iva: 0, irpf: 0 }
      )
    );
  } catch (e) {
    if (!(e instanceof ErrorEmision)) throw e;
    const ultima = previas?.[previas.length - 1];
    if (e.codigo === "sin_diferencias" && ultima && esMismaRectificativa(ultima, p)) {
      const resumen = { repetida: true, numero: ultima.number, fecha: ultima.date, total: ultima.total, emisor_nif: obligado.nif_obligado };
      if (p.solo_comprobar) return NextResponse.json(resumen, { status: 200 });
      try {
        return NextResponse.json({ ...resumen, pdf_base64: await pdfBase64(supabase, userId, ultima) }, { status: 200 });
      } catch (err) {
        console.error("TPV rectificativa: PDF de una rectificativa ya emitida:", err);
        return NextResponse.json({ error: "pdf_error", numero: ultima.number }, { status: 500 });
      }
    }
    return NextResponse.json({ error: e.codigo, message: e.message }, { status: 422 });
  }

  const vista = {
    emisor_nif: obligado.nif_obligado,
    rectifica: original.numero_fiscal,
    original: { fecha: original.date, total: original.total, estado: original.verifactu_estado },
    cliente: previsto.client_name,
    tipo: previsto.tipo_factura,
    concepto: previsto.items[0].description,
    base: previsto.subtotal,
    iva: previsto.iva,
    irpf: previsto.irpf,
    total: previsto.total,
  };
  if (!totalCuadra(previsto.total, p.total_esperado_cent)) {
    return NextResponse.json(
      { error: "total_distinto", message: "El total calculado no es el esperado: no se ha emitido nada", ...vista },
      { status: 409 }
    );
  }
  if (p.solo_comprobar) return NextResponse.json({ emitida: false, ...vista }, { status: 200 });

  let resultado;
  try {
    resultado = await emitirRectificativa(supabase, userId, original.id, {
      ...parametros,
      totalEsperadoCent: p.total_esperado_cent,
    });
  } catch (e) {
    if (e instanceof ErrorValidacionRegistro) {
      return NextResponse.json({ error: "verifactu_validacion", detalles: e.errores }, { status: 422 });
    }
    if (e instanceof ErrorEmision) {
      return NextResponse.json({ error: e.codigo, message: e.message }, { status: 422 });
    }
    console.error("TPV rectificativa: error emitiendo:", e);
    return NextResponse.json({ error: "error_emision" }, { status: 500 });
  }
  if (!resultado.sifActivo) {
    return NextResponse.json({ error: "verifactu_inactivo", message: resultado.motivo }, { status: 409 });
  }

  const { data: emitida } = await supabase.from("invoices").select("*").eq("id", resultado.invoiceId).single();
  try {
    if (!emitida) throw new Error("no se pudo releer la rectificativa emitida");
    return NextResponse.json(
      {
        emitida: true,
        ...vista,
        numero: emitida.number,
        fecha: emitida.date,
        total: emitida.total,
        huella: resultado.emision.huella,
        pdf_base64: await pdfBase64(supabase, userId, emitida),
      },
      { status: 201 }
    );
  } catch (e) {
    // La rectificativa YA está emitida (no se borra): repetir la petición la devuelve con su PDF.
    console.error("TPV rectificativa: PDF de la rectificativa recién emitida:", e);
    return NextResponse.json({ error: "pdf_error", numero: emitida?.number ?? resultado.emision.numeroFiscal }, { status: 500 });
  }
}
