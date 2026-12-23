// Lectura del extracto del banco en CSV (23-dic-2026). Lógica pura: la usa la pantalla Importar.
//
// Segunda lectura (V1225-22), con doce extractos de prueba (tests/extracto-csv.test.mjs): archivos en Windows-1252,
// cabeceras con tilde o con la moneda, líneas de presentación antes de la cabecera, cargos y abonos en columnas
// separadas, más formatos de fecha, y fechas que no existen (31/02) marcadas como fila no válida.
import { columnasCsv, decimalDeColumna, leerImporte } from "./importe-csv.ts";

export interface ParsedRow {
  date: string;
  description: string;
  amount: number;
  type: "ingreso" | "gasto";
  category?: string;
  valid: boolean;
  error?: string;
}

/** Texto de un archivo CSV: UTF-8 si lo es; si no, Windows-1252, que es como lo guardan Excel y muchos bancos. */
export function leerArchivoCsv(datos: ArrayBuffer | Uint8Array): string {
  const bytes = datos instanceof Uint8Array ? datos : new Uint8Array(datos);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Cabecera sin tildes, signos ni mayúsculas: «Importe (€)» → «importe», «F. Valor» → «f valor». */
function normalizar(cabecera: string): string {
  return cabecera
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(eur|euros?)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Por orden de preferencia: la fecha de la operación antes que la de valor
const FECHAS = ["fecha operacion", "fecha de operacion", "fecha de la operacion", "f operacion", "fecha", "date", "fecha movimiento", "fecha contable", "fecha valor", "f valor"];
const CONCEPTOS = ["concepto", "descripcion", "description", "detalle", "movimiento", "observaciones"];
const IMPORTES = ["importe", "amount", "cantidad", "monto", "valor"];
const CARGOS = ["cargo", "cargos", "debe", "debito", "debit"];
const ABONOS = ["abono", "abonos", "haber", "credito", "credit"];
const TIPOS = ["tipo", "type"];

interface Columnas {
  separador: string;
  fecha: number;
  concepto: number;
  importe: number;
  cargo: number;
  abono: number;
  tipo: number;
  total: number;
}

function separadorDe(linea: string): string {
  return linea.includes("\t") ? "\t" : linea.includes(";") ? ";" : ",";
}

/** Las columnas de una línea si es la cabecera (fecha, concepto e importe, o cargo y abono); si no, null. */
function columnasDeCabecera(linea: string): Columnas | null {
  const separador = separadorDe(linea);
  const cabeceras = columnasCsv(linea, separador).map(normalizar);
  const buscar = (nombres: readonly string[]) => {
    for (const n of nombres) {
      const i = cabeceras.indexOf(n);
      if (i !== -1) return i;
    }
    return -1;
  };
  const c: Columnas = {
    separador,
    fecha: buscar(FECHAS),
    concepto: buscar(CONCEPTOS),
    importe: buscar(IMPORTES),
    cargo: buscar(CARGOS),
    abono: buscar(ABONOS),
    tipo: buscar(TIPOS),
    total: cabeceras.length,
  };
  // «Valor» suele ser la fecha valor: con cargos y abonos en sus columnas no es el importe
  if (c.importe !== -1 && cabeceras[c.importe] === "valor" && (c.cargo !== -1 || c.abono !== -1)) c.importe = -1;
  const hayImporte = c.importe !== -1 || c.cargo !== -1 || c.abono !== -1;
  return c.fecha !== -1 && c.concepto !== -1 && hayImporte ? c : null;
}

/** Fecha aaaa-mm-dd de «01/12/2026», «1-12-26», «01.12.2026», «2026/12/01» o cualquiera de ellas con hora; "" si no existe. */
export function fechaDeExtracto(texto: string): string {
  const t = texto.trim().split(/[\sT]/)[0];
  let a: number, m: number, d: number;
  let p = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (p) [a, m, d] = [Number(p[1]), Number(p[2]), Number(p[3])];
  else {
    p = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t);
    if (!p) return "";
    [d, m, a] = [Number(p[1]), Number(p[2]), Number(p[3])];
    if (a < 100) a += 2000;
  }
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return "";
  return f.toISOString().slice(0, 10);
}

const LINEAS_ANTES_DE_LA_CABECERA = 15;

export function parseCSV(text: string): ParsedRow[] {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  let col: Columnas | null = null;
  let inicio = 0;
  for (; inicio < Math.min(lines.length, LINEAS_ANTES_DE_LA_CABECERA) && !col; inicio++) {
    col = columnasDeCabecera(lines[inicio]);
  }

  if (!col) {
    return [
      {
        date: "",
        description:
          "Formato CSV no reconocido. Columnas requeridas: fecha, descripcion, importe",
        amount: 0,
        type: "gasto",
        valid: false,
        error: "Formato no reconocido",
      },
    ];
  }
  const c = col;

  const filas = lines.slice(inicio).map((line) => columnasCsv(line, c.separador));
  const columnasDeImporte = c.importe !== -1 ? [c.importe] : [c.cargo, c.abono].filter((i) => i !== -1);
  const decimal = decimalDeColumna(filas.flatMap((cols) => columnasDeImporte.map((i) => cols[i] ?? "")));
  // Una fecha en la columna del importe no es un importe
  const leer = (cols: string[], i: number) =>
    i === -1 || fechaDeExtracto(cols[i] ?? "") ? 0 : leerImporte(cols[i] ?? "", decimal) || 0;

  return filas.map((cols) => {
    // Con cargo y abono separados, el cargo es un gasto lleve o no el signo
    const cargo = Math.abs(leer(cols, c.cargo));
    const importe = c.importe !== -1 ? leer(cols, c.importe) : cargo !== 0 ? -cargo : Math.abs(leer(cols, c.abono));
    const amount = Math.abs(importe);
    const isNegative = importe < 0;

    let type: "ingreso" | "gasto" = isNegative ? "gasto" : "ingreso";
    if (c.tipo !== -1) {
      const typeVal = (cols[c.tipo] || "").toLowerCase();
      if (
        typeVal.includes("gasto") ||
        typeVal.includes("cargo") ||
        typeVal.includes("pago")
      )
        type = "gasto";
      else if (
        typeVal.includes("ingreso") ||
        typeVal.includes("abono") ||
        typeVal.includes("cobro")
      )
        type = "ingreso";
    }

    const date = cols[c.fecha] || "";
    const description = cols[c.concepto] || "";
    const parsedDate = fechaDeExtracto(date);

    // Con más datos que columnas («-60,50» sin comillas en un CSV de comas) el importe leído no es de fiar
    const sobran = cols.slice(c.total).some((v) => v !== "");
    const valid = !!parsedDate && !!description && amount > 0 && !sobran;
    return {
      date: parsedDate || date,
      description,
      amount,
      type,
      valid,
      error: !valid ? "Datos incompletos o formato de fecha no válido" : undefined,
    };
  });
}
