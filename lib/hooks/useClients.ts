"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { prepararAltaCliente, prepararCambiosCliente, type ErrorCliente } from "@/lib/clientes";
import { useAuth } from "./useAuth";

export interface Client {
  id: string;
  name: string;
  nif: string;
  email: string;
  address: string;
  phone: string;
  notes: string;
  created_at?: string;
}

const DEMO_CLIENTS: Client[] = [
  { id: "c1", name: "Restaurante La Tasca S.L.", nif: "B00000018", email: "admin@latasca.example", address: "Calle Serrano 15, 28001 Madrid", phone: "912345678", notes: "Cliente recurrente" },
  { id: "c2", name: "Startup XYZ", nif: "B00000026", email: "cto@startupxyz.example", address: "Paseo de la Castellana 200, 28046 Madrid", phone: "917654321", notes: "Proyecto branding" },
  { id: "c3", name: "Clínica Dental Sonríe", nif: "B00000034", email: "info@clinicasonrie.example", address: "Calle Alcalá 75, 28009 Madrid", phone: "911111111", notes: "Mantenimiento mensual" },
  { id: "c4", name: "Inmobiliaria Costa", nif: "B00000042", email: "contacto@inmocosta.example", address: "Av. del Mediterráneo 10, 03001 Alicante", phone: "965555555", notes: "Landing page" },
  { id: "c5", name: "Banco Digital S.A.", nif: "A00000059", email: "tech@bancodigital.example", address: "Plaza de Colón 1, 28001 Madrid", phone: "919999999", notes: "Consultoría UX" },
];

/** Guardado, o por qué no: el mensaje y, si es de un campo concreto, cuál. */
export type ResultadoCliente = { ok: true } | ErrorCliente;

const SIN_CONEXION = "No se ha podido guardar el cliente. Comprueba la conexión e inténtalo de nuevo.";

async function resultado(res: Response): Promise<ResultadoCliente> {
  if (res.ok) return { ok: true };
  const d = await res.json().catch(() => null);
  // Los 400 y 422 los escribe Kuentas para el usuario; lo demás es un fallo interno.
  const nuestro = (res.status === 400 || res.status === 422 || res.status === 404) && d?.error;
  return { ok: false, campo: d?.campo, error: nuestro ? d.error : "No se ha podido guardar el cliente. Inténtalo de nuevo." };
}

interface UseClientsReturn {
  clients: Client[];
  loading: boolean;
  error: string | null;
  /** No se han podido cargar: la lista es la última buena (o está vacía), nunca la de la demostración. */
  errorCarga: boolean;
  addClient: (client: Omit<Client, "id">) => Promise<ResultadoCliente>;
  updateClient: (id: string, client: Partial<Client>) => Promise<ResultadoCliente>;
  deleteClient: (id: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}

export function useClients(): UseClientsReturn {
  const { user, isDemo } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCarga, setErrorCarga] = useState(false);
  // De qué cuenta es la lista que hay en pantalla (null: la de la demo, o ninguna todavía)
  const listaDe = useRef<string | null>(null);

  const fetchClients = useCallback(async () => {
    if (isDemo || !user) {
      listaDe.current = null;
      setClients(DEMO_CLIENTS);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const res = await fetch("/api/clients");
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Error cargando clientes");
      }

      setClients(data.clients || []);
      listaDe.current = user.id;
      setErrorCarga(false);
    } catch {
      // Se queda la última lista buena de esta cuenta; la de la demo (o la de otra cuenta) no se deja a la vista.
      if (listaDe.current !== user.id) setClients([]);
      setErrorCarga(true);
    } finally {
      setLoading(false);
    }
  }, [user, isDemo]);

  useEffect(() => {
    fetchClients();
  }, [fetchClients]);

  const addClient = useCallback(async (client: Omit<Client, "id">): Promise<ResultadoCliente> => {
    if (isDemo || !user) {
      const r = prepararAltaCliente(client);
      if (!r.ok) return r;
      setClients((prev) => [{ ...r.datos, id: `demo-${Date.now()}` }, ...prev]);
      return { ok: true };
    }

    try {
      const res = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(client),
      });
      const r = await resultado(res);
      if (r.ok) await fetchClients();
      return r;
    } catch {
      return { ok: false, error: SIN_CONEXION };
    }
  }, [user, isDemo, fetchClients]);

  const updateClient = useCallback(async (id: string, updates: Partial<Client>): Promise<ResultadoCliente> => {
    if (isDemo || !user) {
      const r = prepararCambiosCliente(updates, clients.find((c) => c.id === id)?.nif);
      if (!r.ok) return r;
      setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...r.datos } : c)));
      return { ok: true };
    }

    try {
      const res = await fetch(`/api/clients/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      const r = await resultado(res);
      if (r.ok) await fetchClients();
      return r;
    } catch {
      return { ok: false, error: SIN_CONEXION };
    }
  }, [user, isDemo, clients, fetchClients]);

  const deleteClient = useCallback(async (id: string): Promise<boolean> => {
    if (isDemo || !user) {
      setClients((prev) => prev.filter((c) => c.id !== id));
      return true;
    }

    try {
      const res = await fetch(`/api/clients/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Error eliminando cliente");
      await fetchClients();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
      return false;
    }
  }, [user, isDemo, fetchClients]);

  return { clients, loading, error, errorCarga, addClient, updateClient, deleteClient, refresh: fetchClients };
}
