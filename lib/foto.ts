// Una foto del móvil suele pesar más de lo que admite el servidor (lib/ai/avisos.ts): se reduce en el navegador antes de
// enviarla. De paso queda en JPEG, también la HEIC de un iPhone si el navegador sabe abrirla.

/** Con 2.000 px se lee la letra pequeña de un ticket largo. */
const LADO_MAX = 2_000;
const LIGERA = 1_000_000;

/** La foto lista para enviar. Lo que no hace falta tocar, o el navegador no sabe abrir, sale igual que entró. */
export async function prepararFoto(f: File): Promise<File> {
  if (f.type === "application/pdf" || (f.size <= LIGERA && /^image\/(jpeg|png|webp)$/.test(f.type))) return f;
  try {
    const foto = await createImageBitmap(f);
    const escala = Math.min(1, LADO_MAX / Math.max(foto.width, foto.height));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(foto.width * escala);
    lienzo.height = Math.round(foto.height * escala);
    const pincel = lienzo.getContext("2d");
    if (!pincel) return f;
    pincel.fillStyle = "#fff"; // en JPEG, lo transparente saldría negro
    pincel.fillRect(0, 0, lienzo.width, lienzo.height);
    pincel.drawImage(foto, 0, 0, lienzo.width, lienzo.height);
    foto.close();
    const jpeg = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, "image/jpeg", 0.85));
    return jpeg ? new File([jpeg], `${f.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" }) : f;
  } catch {
    return f;
  }
}
