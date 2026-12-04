import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { emitirCanje } from "@/lib/verifactu/canje";
import { ErrorEmision } from "@/lib/verifactu/emision";
import { ErrorValidacionRegistro } from "@/lib/verifactu/registro-alta";

// Canje de una factura SIMPLIFICADA emitida por una factura completa a nombre del
// cliente (art. 15.6 RD 1619/2012: no es una rectificativa). La factura completa
// sale en la serie ordinaria con los mismos conceptos e importes, identifica al
// destinatario y se registra en VERI*FACTU como F3 con la referencia a la
// simplificada (FacturasSustituidas). La simplificada no se modifica: pasa a
// «sustituida».
// Body: { nombre, nif, domicilio, email?, client_id? }.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const texto = (v: unknown) => (typeof v === "string" ? v : "");

  try {
    const resultado = await emitirCanje(supabase, user.id, id, {
      nombre: texto(body.nombre),
      nif: texto(body.nif),
      domicilio: texto(body.domicilio),
      email: texto(body.email) || null,
      clientId: texto(body.client_id) || null,
    });
    if (!resultado.sifActivo) {
      return NextResponse.json(
        { error: "sif_inactivo", message: resultado.motivo },
        { status: 409 }
      );
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select("*")
      .eq("id", resultado.invoiceId)
      .single();
    return NextResponse.json({ invoice, verifactu: resultado.emision }, { status: 201 });
  } catch (e) {
    if (e instanceof ErrorValidacionRegistro) {
      return NextResponse.json(
        {
          error: "verifactu_validacion",
          message: "La factura completa no supera las validaciones Verifactu",
          detalles: e.errores,
        },
        { status: 422 }
      );
    }
    if (e instanceof ErrorEmision) {
      const status =
        e.codigo === "factura_no_encontrada" ? 404 : e.codigo === "canje_no_disponible" ? 503 : 422;
      return NextResponse.json({ error: e.codigo, message: e.message }, { status });
    }
    console.error("Error en el canje de la simplificada:", e);
    return NextResponse.json(
      { error: "verifactu_canje", message: "Error emitiendo la factura completa" },
      { status: 500 }
    );
  }
}
