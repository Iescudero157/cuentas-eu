// Lectura de los importes y las columnas de un CSV del banco (23-dic-2026). Lógica pura.
// Admite «1.234,56», «1,234.56», «12.50», «12,50», «-5 €»… Antes se quitaban todos los puntos y «12.50» era 1.250.

type Separador = "," | ".";

/** Separador decimal de un importe, o null si no se sabe («1.234» puede ser mil o uno con 234 milésimas). */
function decimalSeguro(texto: string): Separador | null {
  const v = texto.replace(/[^\d.,]/g, "");
  const coma = v.lastIndexOf(",");
  const punto = v.lastIndexOf(".");
  if (coma === -1 && punto === -1) return null;
  if (coma !== -1 && punto !== -1) return coma > punto ? "," : ".";
  const sep: Separador = coma !== -1 ? "," : ".";
  const partes = v.split(sep);
  if (partes.length > 2) return sep === "," ? "." : ","; // repetido: separa miles
  if (partes[1].length !== 3 || partes[0] === "" || partes[0].length > 3 || partes[0] === "0") return sep;
  return null;
}

/** Separador decimal de la columna, según los importes que no dejan duda. Si no hay o empatan, la coma (español). */
export function decimalDeColumna(textos: readonly string[]): Separador {
  let puntos = 0;
  let comas = 0;
  for (const t of textos) {
    const d = decimalSeguro(t);
    if (d === ".") puntos++;
    else if (d === ",") comas++;
  }
  return puntos > comas ? "." : ",";
}

/** Importe con su signo; NaN si no hay ningún número. `decimal` decide solo los importes dudosos. */
export function leerImporte(texto: string, decimal: Separador): number {
  const sep = decimalSeguro(texto) ?? decimal;
  const cifras = texto
    .replace(/[^\d.,]/g, "")
    .replaceAll(sep === "," ? "." : ",", "")
    .replace(",", ".");
  if (!/\d/.test(cifras)) return NaN;
  const n = Number(cifras);
  // Negativo: guion (también el tipográfico), delante o detrás, o el importe entre paréntesis
  return /[-−–]/.test(texto) || /^\s*\(.*\)\s*$/.test(texto) ? -n : n;
}

/** Columnas de una línea de CSV: el separador dentro de un campo entre comillas («"12,50"») no corta. */
export function columnasCsv(linea: string, separador: string): string[] {
  const cols: string[] = [];
  let actual = "";
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (c === '"') {
      if (comillas && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else {
        comillas = !comillas;
      }
    } else if (c === separador && !comillas) {
      cols.push(actual.trim());
      actual = "";
    } else {
      actual += c;
    }
  }
  cols.push(actual.trim());
  return cols;
}
