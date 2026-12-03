/**
 * Memoria de la conversación (v4.0, como BlackStationBot v3.9/v3.10).
 *
 *  · mensajes: lo que se habló (cliente y bot, en texto; botones, listas y carritos como
 *    "[Bot mostró: …]"). Se le pasa a la IA del CRM en cada pregunta para que responda con
 *    coherencia (sabe qué plan vio, qué le preguntó el bot, qué ya respondió el cliente).
 *  · datos: lo que el cliente ya dijo (nombre, negocio, ciudad, plan que le interesa…).
 *
 * Dura mientras la conversación siga viva: tras MEMORIA_HORAS (12 h) sin hablar empieza en blanco.
 * Vive en la memoria del servidor: un redeploy la borra.
 */
import config from '../config/env.js';
import negocio from '../config/negocio.js';
import { obtenerSesion, sesion } from './sesiones.js';
import { resumenPlanes } from './planes.js';
import { cop } from './conversacion.js';

const MAX_MENSAJES = Number(process.env.MEMORIA_MAX_MENSAJES) || 40;
const vigente = (m, ahora = Date.now()) => m && ahora - m.at < config.MEMORIA_HORAS * 3600 * 1000;

/** Memoria del cliente (la crea o la reinicia si venció). */
export function memoria(numero, ahora = Date.now()) {
  const s = sesion(numero);
  if (!s) return null;
  if (!vigente(s.memoria, ahora)) s.memoria = { desde: ahora, at: ahora, mensajes: [], datos: {}, saludado: false };
  s.memoria.at = ahora;
  return s.memoria;
}

/** Memoria sin crearla (para leer). */
export function verMemoria(numero) {
  const m = obtenerSesion(numero)?.memoria;
  return vigente(m) ? m : null;
}

export const datosDe = (numero) => verMemoria(numero)?.datos ?? {};

/** Guarda datos; los vacíos no borran. */
export function recordar(numero, datos) {
  const m = memoria(numero);
  if (!m) return {};
  for (const [k, v] of Object.entries(datos ?? {})) if (v !== undefined && v !== null && v !== '') m.datos[k] = v;
  return m.datos;
}

export function olvidar(numero, ...claves) {
  const m = verMemoria(numero);
  if (m) for (const k of claves) delete m.datos[k];
}

/** Anota un mensaje. rol: 'user' (cliente) | 'model' (bot). */
export function anotar(numero, rol, texto) {
  const t = String(texto ?? '').trim();
  if (!numero || !t) return;
  const m = memoria(numero);
  if (!m) return;
  const ultimo = m.mensajes[m.mensajes.length - 1];
  if (ultimo && ultimo.rol === rol && ultimo.texto === t && Date.now() - ultimo.at < 5000) return;
  m.mensajes.push({ rol, texto: t.slice(0, 1500), at: Date.now() });
  if (m.mensajes.length > MAX_MENSAJES) m.mensajes.splice(0, m.mensajes.length - MAX_MENSAJES);
}

// ---------------------------------------------------------------------------
//  Mensajes de WhatsApp → texto
// ---------------------------------------------------------------------------

let nombreProducto = (id) => id;
export function usarNombres(fn) { nombreProducto = fn; }

/** Lo que envió el bot, en texto (o null). */
export function textoSaliente(data) {
  if (!data || data.status === 'read') return null;
  if (data.text?.body) return data.text.body;
  const i = data.interactive;
  if (data.type === 'interactive' && i) {
    const cuerpo = i.body?.text ? `${i.body.text}\n` : '';
    if (i.type === 'button') return `${cuerpo}[Botones: ${(i.action?.buttons ?? []).map((b) => b.reply?.title).join(' / ')}]`;
    if (i.type === 'list') return `${cuerpo}[Lista: ${(i.action?.sections ?? []).flatMap((s) => (s.rows ?? []).map((r) => r.title)).slice(0, 12).join(' / ')}]`;
    if (i.type === 'cta_url') return `${cuerpo}[Botón "${i.action?.parameters?.display_text ?? 'Abrir'}" con el link de pago]`;
    if (i.type === 'product') return `[Bot mostró el producto: ${nombreProducto(i.action?.product_retailer_id)}]`;
    if (i.type === 'flow') return '[Bot envió un formulario]';
    return cuerpo || null;
  }
  if (data.type === 'template') return `[Plantilla ${data.template?.name ?? ''}]`;
  if (['image', 'document'].includes(data.type)) return `[Bot envió ${data.type === 'image' ? 'una imagen' : 'un documento'}${data[data.type]?.caption ? `: ${data[data.type].caption}` : ''}]`;
  if (data.type === 'location') return '[Bot envió la ubicación]';
  if (data.type === 'contacts') return '[Bot envió el contacto del asesor]';
  return null;
}

/** Lo que mandó el cliente, en texto. */
export function textoEntrante(message) {
  if (!message) return null;
  if (message.type === 'text') return message.text?.body ?? null;
  const i = message.interactive;
  if (message.type === 'interactive') {
    if (i?.type === 'button_reply') return `[Tocó el botón: ${i.button_reply?.title ?? i.button_reply?.id}]`;
    if (i?.type === 'list_reply') return `[Eligió: ${i.list_reply?.title ?? i.list_reply?.id}]`;
    if (i?.type === 'nfm_reply') return '[Llenó el formulario]';
  }
  if (message.type === 'order') {
    const items = (message.order?.product_items ?? []).map((p) => `${nombreProducto(p.product_retailer_id)} x${p.quantity}`);
    return `[Envió el carrito: ${items.join(', ')}]`;
  }
  if (message.type === 'image') return '[Envió una imagen]';
  if (message.type === 'document') return '[Envió un documento]';
  if (message.type === 'audio') return '[Envió un audio]';
  if (message.type === 'location') return '[Envió su ubicación]';
  return null;
}

/** Registra lo que envía el bot (lo llama sendToWhatsApp). Nunca lanza. */
export function registrarSalida(to, data) {
  try { anotar(to, 'model', textoSaliente(data)); } catch { /* la memoria nunca frena un envío */ }
}

// ---------------------------------------------------------------------------
//  Historial para la IA del CRM (POST /ai/reply acepta `history`)
// ---------------------------------------------------------------------------

const ESTADO_COMPRA = {
  datos: 'eligió el plan; el bot le está pidiendo sus datos',
  pago: 'falta elegir cómo pagar',
  link: 'se le envió el link de pago de Wompi; aún no paga',
  transferencia: 'eligió transferencia; esperamos su comprobante',
  comprobante: 'envió el comprobante; el asesor lo está verificando',
  pagado: 'pago aprobado; el asesor lo contactará para crear su chatbot',
};

/** Lo que ya se sabe del cliente y de su compra. */
export function resumenDatos(numero) {
  const d = datosDe(numero);
  const partes = [];
  if (d.nombre) partes.push(`se llama ${d.nombre}`);
  if (d.negocio) partes.push(`negocio: ${d.negocio}`);
  if (d.ciudad) partes.push(`ciudad: ${d.ciudad}`);
  const c = obtenerSesion(numero)?.compra;
  if (c?.plan) partes.push(`compra en curso: plan ${c.plan.name}, primer pago ${cop(c.total)} (${ESTADO_COMPRA[c.estado] ?? c.estado})`);
  else if (d.planInteres) partes.push(`le interesa el plan ${d.planInteres}`);
  return partes.join('; ');
}

const cuentasTexto = () => negocio.cuentas.map((c) => `${c.tipo} ${c.numero}`).join(', ');

/**
 * Historial para la IA: [{ role, text }], sin el mensaje actual. Empieza con una nota del sistema
 * (planes y precios vigentes, medios de pago y lo que ya sabemos del cliente) para que la IA no
 * invente precios ni vuelva a preguntar lo que el cliente ya dijo.
 */
export function historialParaIA(numero, textoActual = '') {
  if (!config.MEMORIA_IA) return null;
  const m = verMemoria(numero);
  const msgs = [...(m?.mensajes ?? [])];
  const ultimo = msgs[msgs.length - 1];
  if (ultimo?.rol === 'user' && ultimo.texto.trim() === String(textoActual).trim()) msgs.pop();
  const history = msgs.slice(-30).map((x) => ({ role: x.rol, text: x.texto }));
  const resumen = resumenDatos(numero);
  const nota = `[Nota del sistema de ${negocio.nombre}, no es del cliente. Planes vigentes: ${resumenPlanes()}. Hay 3 días de prueba gratis desde la página ${negocio.sitio}. Medios de pago: link de pago Wompi (PSE, Nequi, Bancolombia o tarjeta) o transferencia a ${cuentasTexto()}. Para comprar, el cliente puede escribir "quiero el plan …" o tocar "Planes y precios": el bot le pide sus datos y le envía el pago. No digas que los medios de pago los da un asesor: el bot los envía.${resumen ? ` Lo que ya sabemos del cliente → ${resumen}. No se lo vuelvas a preguntar.` : ''}]`;
  history.unshift({ role: 'user', text: nota }, { role: 'model', text: 'Entendido.' });
  return history.slice(-40);
}
