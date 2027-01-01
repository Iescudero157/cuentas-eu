import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_DESCRIPCION_IA, MAX_IA_POR_HORA, respuestaPorPalabras } from "@/lib/ai/reglas-categoria";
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

  const openaiKey = process.env.OPENAI_API_KEY;

  // La IA de categorías está en todos los planes (también Gratis): por encima del tope no hay error, contesta la lista.
  if (openaiKey && limitarTasa(`ia-categoria:${user.id}`, MAX_IA_POR_HORA, 60 * 60 * 1000).permitido) {
    try {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0,
          messages: [
            {
              role: "system",
              content: `Eres un asistente contable para autonomos espanoles.
Clasifica el gasto en una de estas categorias: software, hardware, coworking, transporte, comida, marketing, telefono, formacion, seguros, material, servicios, otros.
Responde SOLO con JSON valido: {"category": "...", "confidence": 0.95, "deductible": true, "reason": "..."}
El campo deductible indica si es deducible como gasto de empresa en Espana.`
            },
            {
              role: "user",
              content: `Descripcion: "${description.slice(0, MAX_DESCRIPCION_IA)}". Importe: ${typeof amount === "number" ? amount : "?"} EUR.`
            }
          ],
          max_tokens: 150,
        }),
      });

      if (resp.ok) {
        const data = await resp.json();
        const content = data.choices?.[0]?.message?.content;
        if (content) {
          const result = JSON.parse(content);
          return NextResponse.json(result);
        }
      }
    } catch {
      // Fall through to rule-based
    }
  }

  // Sin IA (sin clave, con un fallo o pasado el tope): la lista de palabras clave
  return NextResponse.json(respuestaPorPalabras(description));
}
