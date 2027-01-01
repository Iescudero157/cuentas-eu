// Lo que se le dice a la persona cuando no se puede leer un documento. Aparte y sin dependencias: lo usa también la
// pantalla de importar, y así el SDK de la IA se queda en el servidor.

/** Vercel corta a los 4,5 MB lo que llega al servidor. Las fotos se reducen antes (lib/foto.ts); un PDF, no. */
export const MAX_BYTES_DOCUMENTO = 4 * 1024 * 1024;

const A_MANO = "El documento sigue aquí: escribe tú los datos y guárdalos igual.";
export const AVISO_IA_CAIDA = `Ahora mismo no podemos leer el documento. ${A_MANO} También puedes volver a intentarlo en unos minutos.`;
export const AVISO_IA_ILEGIBLE = `No hemos podido leer el documento. ${A_MANO} También puedes probar con una foto más clara.`;
export const AVISO_NO_ES_TICKET = `En el documento no vemos un ticket ni una factura. ${A_MANO}`;
export const AVISO_PDF_LARGO = `El PDF tiene demasiadas páginas. ${A_MANO} También puedes subir solo las de la factura.`;
export const AVISO_PDF_CLAVE = `El PDF está protegido con contraseña. ${A_MANO} También puedes subir una copia sin contraseña.`;
export const AVISO_TOPE = `Has pasado muchos documentos seguidos y la lectura automática descansa un rato. ${A_MANO} También puedes volver a intentarlo más tarde.`;
export const AVISO_PESA = `El documento pesa más de 4 MB. ${A_MANO} También puedes hacerle una foto.`;
export const AVISO_FORMATO = `No podemos leer este tipo de archivo: usa JPEG, PNG, WEBP o PDF. ${A_MANO}`;
// Sin cuenta (la demo) o con la sesión cerrada, el servidor contesta 401 sin leer ni guardar nada.
export const AVISO_DEMO = "En la demo no se leen documentos. Con tu cuenta, desde el plan Autónomo, la IA lee el ticket o la factura y rellena los datos.";
export const AVISO_SESION = "Tu sesión se ha cerrado y el documento no se ha leído. Vuelve a entrar para leerlo.";
export const AVISO_SESION_GUARDAR = "Tu sesión se ha cerrado y el documento no se ha guardado. Vuelve a entrar para guardarlo.";
