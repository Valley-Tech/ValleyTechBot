/**
 * Reglas de conversación (v4.0, las mismas ideas de BlackStationBot):
 *  · el saludo se separa del resto ("Hola, ¿cuánto vale el bot?" → se atiende la pregunta);
 *  · "gracias", "ok", "listo" → respuesta corta, nunca la bienvenida otra vez;
 *  · palabras clave con errores de escritura ("prodcutos", "planess", "menu").
 */

/** Minúsculas, sin tildes ni espacios repetidos. */
export const normalizar = (t) => String(t ?? '')
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const SALUDO = /^(hola+|holi+s?|ola|hello|hi|hey|hl|oe|buenas?( (tardes|noches|dias))?|buen(os)? dias?|saludos|que mas|q mas|como (estas|esta|estan|vas|va)|alo)\b[\s,.!¡¿?:;-]*/;

/** "Hola buenas, ¿qué venden?" → { saludo: true, resto: "¿qué venden?" }. */
export function separarSaludo(texto) {
  const original = String(texto ?? '').trim();
  let t = normalizar(original).replace(/^[¡!¿?.\s]+/, '');
  let saludo = false;
  for (let i = 0; i < 3; i += 1) {
    const m = t.match(SALUDO);
    if (!m) break;
    saludo = true;
    t = t.slice(m[0].length).trim();
  }
  if (!saludo) return { saludo: false, resto: original };
  const resto = t ? original.slice(Math.max(0, original.length - t.length)).trim() : '';
  return { saludo: true, resto: normalizar(resto) === t ? resto : t };
}

const CORTESIA = /^(muchas |mil )?(gracias|grax|gracia|ok+|oka+y|oki|okis|listo|perfecto|dale|vale|bueno|bien|genial|excelente|super|chevere|de una|entendido|claro|ya|👍|🙏|👌|😊|🙂)( (gracias|muchas gracias|bueno|listo|perfecto|ok))?[\s!.]*$/;
export const esCortesia = (texto) => CORTESIA.test(normalizar(texto)) || /^[\p{Extended_Pictographic}\s]+$/u.test(String(texto ?? '').trim());

export const esCancelar = (texto) => /^(cancelar|cancela|cancelo|anular|ya no( lo)? quiero|no quiero comprar|cancelar (la |mi )?(compra|pedido))[\s!.]*$/.test(normalizar(texto));

/** "¿cuáles son los medios de pago?", "cuenta bancaria", "a dónde transfiero", "tienen nequi" … */
export const preguntaMediosDePago = (texto) => {
  const t = normalizar(texto);
  return /\b(medios? de pago|metodos? de pago|formas? de pago|como (puedo )?pago|como (se )?paga|donde (le )?(pago|transfiero|consigno)|a donde (pago|transfiero|consigno)|cuentas? (bancaria|de ahorro|para transferir|para pagar)|numero de cuenta|tu cuenta|la cuenta|cuentas?$|llave|bre-?b|nequi|daviplata|bancolombia|transferencia|transferir|consignar|consignacion|datos (para|de) pago)\b/.test(t)
    && !/\b(no tengo|sin) (cuenta|nequi)\b/.test(t);
};

/** Intención de compra: "quiero comprar un bot", "me interesa el plan growth", "cómo contrato". */
export const quiereComprar = (texto) => {
  const t = normalizar(texto);
  const verbo = /\b(comprar|compro|contratar|contrato|adquirir|suscribir(me)?|suscripcion|lo quiero|la quiero|quiero (el|la|un|una|uno)|quisiera (el|la|un|una)|me interesa|me interesan|deseo (el|la|un|una)|necesito (el|la|un|una)|cotizar|cotizacion|empezar|activar|tomar el plan|pagar el plan|como (lo )?(compro|contrato|adquiero))\b/.test(t);
  // (Páginas web y otros servicios no son planes: esas preguntas las responde la IA.)
  const producto = /\b(bot|bots|chatbot|chatbots|plan|planes|software|crm|starter|growth|pro|automatizacion|asistente virtual)\b/.test(t);
  return verbo && producto;
};

/** Distancia de edición pequeña (para "prodcutos" → "productos"). */
function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

const CLAVES = {
  menu: ['menu', 'opciones', 'inicio', 'ayuda', 'help'],
  planes: ['planes', 'plan', 'precios', 'precio', 'tarifas', 'productos', 'producto', 'servicios', 'catalogo', 'tienda', 'ofertas', 'paquetes', 'que venden', 'que vendes', 'que ofrecen'],
  asesor: ['asesor', 'asesora', 'humano', 'persona', 'agente', 'hablar con alguien', 'soporte', 'atencion al cliente'],
};

/** Palabra clave de un mensaje corto (≤ 3 palabras), con tolerancia a errores: 'menu' | 'planes' | 'asesor' | null. */
export function palabraClave(texto) {
  const t = normalizar(texto).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 3) return null;
  const sinArticulo = t.replace(/^(el|la|los|las|un|una|ver|quiero ver|muestrame|mostrar|tus|sus|los|mis)\s+/, '');
  for (const [clave, palabras] of Object.entries(CLAVES)) {
    for (const p of palabras) {
      if (sinArticulo === p || t === p) return clave;
      if (!p.includes(' ') && p.length >= 5 && sinArticulo.length >= 4 && distancia(sinArticulo, p) <= (p.length >= 8 ? 2 : 1)) return clave;
    }
  }
  return null;
}

/** Nombre del perfil de WhatsApp limpio ("✨Mharia✨" → "Mharia"; "𝕭𝖗𝖆𝖞𝖆𝖓" → "Brayan"), o ''. */
export function nombreLimpio(perfil) {
  const n = String(perfil ?? '').normalize('NFKC').replace(/[^\p{L}\p{M}\s'.-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return n.replace(/[^\p{L}]/gu, '').length >= 2 ? n.slice(0, 60) : '';
}

export const cop = (n) => `$${Number(n || 0).toLocaleString('es-CO')}`;
