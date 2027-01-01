import { AlertTriangle } from "lucide-react";

/** Los datos de la cuenta no se han podido cargar: se dice y se pueden volver a pedir sin perder lo escrito en la página. */
export default function AvisoCarga({ falla, que, reintentar }: { falla: boolean; que: string; reintentar: () => void }) {
  if (!falla) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-brand-danger/10 border border-brand-danger/30 rounded-xl px-4 py-3 text-sm text-brand-text"
    >
      <AlertTriangle className="w-5 h-5 shrink-0 text-brand-danger" />
      <p className="flex-1 min-w-[220px]">
        <strong>No hemos podido cargar {que}.</strong> Lo que ves en esta página no está completo. Comprueba la conexión y vuelve a
        intentarlo; si sigue igual, cierra la sesión y entra de nuevo.
      </p>
      <button
        type="button"
        onClick={reintentar}
        className="bg-white border border-brand-border rounded-lg px-4 py-2 font-medium text-brand-blue hover:bg-brand-gray transition"
      >
        Reintentar
      </button>
    </div>
  );
}
