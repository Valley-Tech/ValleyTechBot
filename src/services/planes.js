/**
 * Planes de ValleyTech (v4.0) — los mismos de la página web.
 *
 * La página (valleytech.up.railway.app) carga los planes del CRM: GET {CRM_BASE_URL}/api/public/plans.
 * El bot los lee de ahí (caché de 10 min), así cuando cambies un precio en el CRM
 * (Suscripciones → Planes y precios) el bot lo dice igual. Si el CRM no responde, usa los de respaldo.
 *
 * Productos del catálogo de Meta → plan: el carrito trae el id del producto (retailer id). Se
 * reconoce por PRODUCTOS_PLANES ("id:starter,id:growth"), por el nombre del producto en
 * docs/catalogo-meta-valleytech.csv o, si no, por el precio.
 */
import fs from 'node:fs';
import axios from 'axios';
import config from '../config/env.js';
import { normalizar, cop } from './conversacion.js';

const CRM_BASE_URL = (process.env.CRM_BASE_URL || '').replace(/\/$/, '');
const CACHE_MS = 10 * 60 * 1000;

// Respaldo: los planes con que arrancó el CRM (migración 9_saas_planes).
export const PLANES_RESPALDO = [
  { code: 'starter', name: 'Starter', tagline: 'Para empezar a vender por WhatsApp sin perder pedidos', priceCop: 149900, setupFeeCop: 249000, trialDays: 3,
    features: ['1 número de WhatsApp Business', '1 chatbot con menús y catálogo', 'Bandeja compartida para 2 asesores', 'Hasta 2.000 contactos', 'Plantillas y respuestas rápidas', 'Onboarding personalizado (setup único)', 'Soporte por WhatsApp'] },
  { code: 'growth', name: 'Growth', tagline: 'El plan de los negocios que ya venden todos los días', priceCop: 249900, setupFeeCop: 349000, trialDays: 5, highlight: true,
    features: ['Hasta 2 números de WhatsApp', '2 chatbots con IA entrenada con tu información', 'Bandeja para 5 asesores', 'Hasta 10.000 contactos', 'Campañas masivas con plantillas', 'Reporte mensual de pedidos y respuesta', 'Soporte prioritario'] },
  { code: 'pro', name: 'Pro', tagline: 'Para equipos y varias sedes o marcas', priceCop: 399900, setupFeeCop: 499000, trialDays: 7,
    features: ['Hasta 5 números o marcas', '5 chatbots con IA (Gemini o Claude)', 'Bandeja para 15 asesores', 'Hasta 50.000 contactos', 'Campañas, etiquetas y embudo', 'Instagram y Messenger (próximamente)', 'Gerente de cuenta y onboarding sin costo'] },
];

let cache = { planes: PLANES_RESPALDO, at: 0, origen: 'respaldo' };

/** Planes vigentes (del CRM, o los de respaldo). Nunca lanza. */
export async function obtenerPlanes() {
  if (Date.now() - cache.at < CACHE_MS) return cache.planes;
  cache.at = Date.now();
  if (!CRM_BASE_URL) return cache.planes;
  try {
    const { data } = await axios.get(`${CRM_BASE_URL}/api/public/plans`, { timeout: 8000 });
    const items = (data?.items ?? []).filter((p) => p?.code && p.active !== false && Number(p.priceCop) > 0);
    if (items.length) cache = { planes: items.map((p) => ({ ...p, features: Array.isArray(p.features) ? p.features : [] })), at: Date.now(), origen: 'crm' };
  } catch (error) {
    console.warn('[planes] no se pudieron leer los planes del CRM; se usan los de respaldo:', error.message);
  }
  return cache.planes;
}

/** Planes ya cargados (sin esperar), para textos rápidos y la nota de la IA. */
export const planesEnCache = () => cache.planes;

/** Lo que se paga hoy: la mensualidad + el onboarding (una sola vez), si el plan lo tiene. */
export const primerPago = (plan) => Number(plan?.priceCop || 0) + (config.COBRAR_ONBOARDING ? Number(plan?.setupFeeCop || 0) : 0);

/** "el plan growth", "el Starter", "plan pro" → plan; null si no nombra ninguno. */
export function planEnTexto(texto, planes = planesEnCache()) {
  const t = normalizar(texto);
  for (const p of planes) {
    const nombre = normalizar(p.name);
    const code = normalizar(p.code);
    if (code === 'pro' || nombre === 'pro') { if (/\b(plan |el |la )?pro\b(?!d|g|m|f)/.test(t) && !/\bpro(ducto|grama|mo|fesional)/.test(t)) return p; continue; }
    if (new RegExp(`\\b(${code}|${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`).test(t)) return p;
  }
  // "el más barato" / "el básico" / "el más completo"
  if (/\b(basico|mas barato|economico|sencillo|el primero)\b/.test(t)) return [...planes].sort((a, b) => a.priceCop - b.priceCop)[0];
  if (/\b(mas completo|premium|el mejor|mas caro|empresarial)\b/.test(t)) return [...planes].sort((a, b) => b.priceCop - a.priceCop)[0];
  return null;
}

// --- Producto del catálogo de Meta → plan ---------------------------------------------------

const mapaEnv = new Map(String(config.PRODUCTOS_PLANES).split(',').map((x) => x.split(':').map((y) => y.trim())).filter(([a, b]) => a && b));
let nombresCsv = null;
function nombreEnCsv(id) {
  if (nombresCsv === null) {
    nombresCsv = new Map();
    try {
      const ruta = new URL('../../docs/catalogo-meta-valleytech.csv', import.meta.url);
      if (fs.existsSync(ruta)) {
        const lineas = fs.readFileSync(ruta, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
        const sep = lineas[0].includes(';') ? ';' : ',';
        const cab = lineas[0].split(sep).map((x) => x.trim().toLowerCase());
        const iId = cab.indexOf('id'); const iT = cab.indexOf('title');
        for (const l of lineas.slice(1)) { const c = l.split(sep); if (c[iId]) nombresCsv.set(c[iId].trim(), (c[iT] ?? '').replace(/^"|"$/g, '').trim()); }
      }
    } catch (error) { console.warn('[planes] no se pudo leer docs/catalogo-meta-valleytech.csv:', error.message); }
  }
  return nombresCsv.get(String(id)) ?? null;
}

/** Plan al que corresponde un producto del carrito ({ product_retailer_id, item_price }). */
export function planDeProducto(item, planes = planesEnCache()) {
  const id = String(item?.product_retailer_id ?? '');
  const porEnv = mapaEnv.get(id);
  if (porEnv) return planes.find((p) => p.code === porEnv) ?? null;
  const nombre = nombreEnCsv(id);
  if (nombre) { const p = planEnTexto(nombre, planes); if (p) return p; }
  const porId = planEnTexto(id.replace(/[-_]/g, ' '), planes); // ids como "plan-growth"
  if (porId) return porId;
  const precio = Number(item?.item_price || 0);
  return planes.find((p) => precio && (p.priceCop === precio || p.priceCop + p.setupFeeCop === precio)) ?? null;
}

/** Nombre para mostrar de un producto del carrito que no es un plan. */
export const nombreProducto = (id) => nombreEnCsv(id) ?? `Producto ${id}`;

// --- Textos ---------------------------------------------------------------------------------

/** "*Plan Growth* — $249.000/mes · onboarding $249.000 (una vez)" */
export const lineaPlan = (p) => `*Plan ${p.name}* — ${cop(p.priceCop)}/mes${config.COBRAR_ONBOARDING && p.setupFeeCop ? ` · onboarding ${cop(p.setupFeeCop)} (una vez)` : ''}`;

/** Detalle de un plan (para "¿qué incluye el plan growth?"). */
export function textoPlan(p, { max = 7 } = {}) {
  const incluye = (p.features ?? []).slice(0, max).map((f) => `✅ ${f}`).join('\n');
  const pago = config.COBRAR_ONBOARDING && p.setupFeeCop ? `\n\nPrimer pago: ${cop(p.priceCop)} del mes + ${cop(p.setupFeeCop)} de onboarding = *${cop(primerPago(p))}*` : '';
  return `🤖 *Plan ${p.name}* — *${cop(p.priceCop)}/mes*${p.tagline ? `\n_${p.tagline}_` : ''}\n\n${incluye}${pago}`;
}

/** Resumen de una línea por plan (para la IA). */
export const resumenPlanes = (planes = planesEnCache()) => planes.map((p) => `${p.name} ${cop(p.priceCop)}/mes${config.COBRAR_ONBOARDING && p.setupFeeCop ? ` + onboarding ${cop(p.setupFeeCop)} una vez` : ''} (${(p.features ?? []).slice(0, 3).join(', ')})`).join('; ');
