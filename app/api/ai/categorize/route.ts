import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { categoriaConIA } from "@/lib/ai/categoria";
import { MODELOS, lineaRegistroIA } from "@/lib/ai/claude";
import { MAX_IA_POR_HORA, respuestaPorPalabras } from "@/lib/ai/reglas-categoria";
import { limitarTasa } from "@/lib/verifactu/seguridad-http";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { description, amount } = await request.json();

  if (typeof description !== "string" || !description.trim()) {
    return NextResponse.json({ error: "description requerida" }, { status: 400 });
  }

  const claveIA = process.env.ANTHROPIC_API_KEY;

  // La IA de categorías está en todos los planes (también Gratis): por encima del tope no hay error, contesta la lista.
  if (claveIA && limitarTasa(`ia-categoria:${user.id}`, MAX_IA_POR_HORA, 60 * 60 * 1000).permitido) {
    try {
      return NextResponse.json(await categoriaConIA(claveIA, description, amount));
    } catch (err) {
      // Contesta la lista de palabras, pero queda escrito: si no, nadie se entera de que la IA ha dejado de ir.
      console.error(lineaRegistroIA("categoría, contesta la lista de palabras", MODELOS.categoria, err));
    }
  } else if (!claveIA) {
    console.error("[IA] categoría, contesta la lista de palabras: falta ANTHROPIC_API_KEY");
  }

  // Sin IA (sin clave, con un fallo o pasado el tope): la lista de palabras clave
  return NextResponse.json(respuestaPorPalabras(description));
}
