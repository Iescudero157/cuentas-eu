// Piezas de servidor comunes a las rutas del TPV y del PC (/api/tpv/*): secreto, cuenta que factura y PDF.
// Salen tal cual de app/api/tpv/factura/route.ts (30-dic-2026), para que las dos rutas usen las mismas.

import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateInvoicePDFBuffer } from "@/lib/pdf/invoice-pdf-server";
import { canjeParaPDF, invoicePDFDataFromRow, rectificadaParaPDF } from "@/lib/pdf/invoice-pdf-data";
import { bloqueQRParaInvoice } from "@/lib/verifactu/qr-factura";
import { NIF_EMPRESA_TPV, usuarioFacturador, type EmpresaTpv } from "@/lib/tpv/factura-tpv";

export function secretoValido(recibido: string | null): boolean {
  const esperado = process.env.TPV_FACTURAS_SECRET ?? "";
  if (esperado.length < 32 || !recibido) return false;
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Cuenta que factura: TPV_FACTURAS_USUARIO_* si está en Vercel; si no, la única cuenta con VERI*FACTU activo y
// el NIF de la empresa (así el alta no exige copiar ids a mano).
export async function usuarioDe(supabase: SupabaseClient, empresa: EmpresaTpv): Promise<string | null> {
  const fijado =
    empresa === "milbrotes"
      ? process.env.TPV_FACTURAS_USUARIO_MILBROTES
      : process.env.TPV_FACTURAS_USUARIO_MERCADONET;
  if ((fijado ?? "").trim() !== "") return usuarioFacturador(fijado, []);
  const { data } = await supabase
    .from("sif_config")
    .select("user_id")
    .eq("nif_obligado", NIF_EMPRESA_TPV[empresa])
    .eq("activo", true)
    .limit(2);
  return usuarioFacturador(undefined, data ?? []);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function pdfBase64(supabase: SupabaseClient, userId: string, invoice: any): Promise<string> {
  const { data: profile } = await supabase.from("profiles").select("name, nif, address, factura_marca").eq("id", userId).single();
  const verifactu = await bloqueQRParaInvoice(supabase, userId, invoice);
  const rectificada = await rectificadaParaPDF(supabase, userId, invoice);
  const canje = await canjeParaPDF(supabase, userId, invoice);
  const buf = await generateInvoicePDFBuffer(invoicePDFDataFromRow(invoice, profile, verifactu, rectificada, null, canje));
  return Buffer.from(buf).toString("base64");
}
