/**
 * Estado de cada cliente (v4.0), guardado por número de WhatsApp.
 *
 * Antes el pedido vivía en variables globales del controlador (datosPedido, pedidoStr…):
 * si dos clientes compraban a la vez, el segundo pisaba al primero. Ahora cada cliente
 * tiene su sesión: compra en curso, memoria de la conversación y temporizadores.
 * Vive en la memoria del servidor: un redeploy la borra (las compras a medio hacer se pierden).
 */
const TTL_MS = 24 * 60 * 60 * 1000; // 24 h sin actividad → se olvida
const sesiones = new Map();

export function sesion(numero) {
  if (!numero) return null;
  limpiar();
  let s = sesiones.get(numero);
  if (!s) {
    s = { compra: null, memoria: null };
    sesiones.set(numero, s);
  }
  s.updatedAt = Date.now();
  return s;
}

/** Sesión sin crearla (para recordatorios y eventos de pago). */
export const obtenerSesion = (numero) => (numero ? sesiones.get(numero) ?? null : null);

function limpiar() {
  if (sesiones.size < 500) return;
  const limite = Date.now() - TTL_MS;
  for (const [n, s] of sesiones) if (s.updatedAt < limite && !s.compra) sesiones.delete(n);
}
