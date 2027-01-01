// Categoría de un gasto por palabras clave: lo que contesta /api/ai/categorize cuando la IA no responde, no está
// configurada o la cuenta ha pasado el tope de peticiones por hora. Sin dependencias, para poder probarlo.

/** Peticiones a la IA por cuenta y hora. Holgado: solo frena un uso automatizado, no a quien apunta sus gastos. */
export const MAX_IA_POR_HORA = 200;
/** Lo que se manda a la IA de la descripción del gasto, como mucho. */
export const MAX_DESCRIPCION_IA = 300;

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  software: ["adobe", "figma", "github", "vercel", "notion", "slack", "zoom", "google workspace", "microsoft 365", "canva", "dropbox", "aws", "hosting"],
  hardware: ["ordenador", "portatil", "monitor", "teclado", "raton", "impresora", "camara", "microfono", "auriculares", "disco duro", "pendrive"],
  coworking: ["coworking", "espacio de trabajo", "oficina", "alquiler despacho", "impacthub", "aticco", "utopicus"],
  transporte: ["taxi", "uber", "cabify", "renfe", "ave", "avion", "metro", "bus", "gasolina", "parking", "tren", "vuelo", "bono transporte"],
  comida: ["restaurante", "comida", "almuerzo", "cena", "desayuno", "cafeteria", "catering", "bar", "reunion comida"],
  marketing: ["google ads", "facebook ads", "meta ads", "linkedin ads", "publicidad", "seo", "marketing", "newsletter", "mailchimp"],
  telefono: ["movistar", "vodafone", "orange", "telefonica", "movil", "linea", "internet", "fibra", "dato"],
  formacion: ["udemy", "coursera", "curso", "formacion", "libro", "seminario", "taller", "master", "certificacion"],
  seguros: ["seguro", "rc profesional", "responsabilidad civil", "mutua", "mapfre", "adeslas"],
  material: ["material", "papeleria", "impresion", "toner", "papel", "material oficina"],
  servicios: ["gestor", "abogado", "contable", "freelance", "subcontrata", "consultoria", "servicio"],
};

export function ruleBasedCategory(description: string): { category: string; confidence: number } {
  const lower = description.toLowerCase();
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const keyword of keywords) {
      if (lower.includes(keyword)) {
        return { category, confidence: 0.85 };
      }
    }
  }
  return { category: "otros", confidence: 0.5 };
}

export function respuestaPorPalabras(description: string) {
  const { category, confidence } = ruleBasedCategory(description);
  return {
    category,
    confidence,
    deductible: category !== "otros",
    reason: "Categoría propuesta por las palabras de la descripción.",
  };
}
