import whatsappService from './whatsappService.js';
import appendToSheet, { getAvailableNumbers, saveUserDataByNumber } from './googleSheetsService.js';
import geminiAiService, { AI_UNAVAILABLE } from './GeminiService.js';
import { createWompiPaymentLink, getWompiTransactionStatus, crearPagoCompra, transaccionPorReferencia } from './wompiService.js';
import config from '../config/env.js';
import negocio from '../config/negocio.js';
import { sesion, obtenerSesion } from './sesiones.js';
import { memoria, datosDe, recordar, anotar, usarNombres, textoEntrante } from './memoria.js';
import { separarSaludo, esCancelar, preguntaMediosDePago, quiereComprar, palabraClave, nombreLimpio, normalizar, cop } from './conversacion.js';
import { obtenerPlanes, planesEnCache, planEnTexto, planDeProducto, primerPago, lineaPlan, textoPlan, nombreProducto } from './planes.js';
import { reportarFalla } from './reportarFallas.js';

/**
 * ValleyTechBot v4.0 — con las mejoras de BlackStationBot, adaptadas a productos digitales.
 *
 *  · Nunca más "Oops… elige una opción del menú": todo lo que no es una palabra clave o un paso
 *    de la compra lo responde la IA del CRM, con la memoria de la conversación (coherencia) y una
 *    nota con los planes, precios y medios de pago vigentes. Sin IA → opciones del menú.
 *  · Sin "¿Resolví tu pregunta?" después de cada respuesta.
 *  · Bienvenida una sola vez; "hola" otra vez → "Hola de nuevo"; "gracias" → respuesta corta.
 *  · Compra rápida (plan del carrito, de la lista o escrito: "quiero el plan growth"):
 *      resumen con el total → nombre (si el perfil no lo trae) → negocio y de qué es → ciudad →
 *      "¿Cómo quieres pagar?": 💳 en línea (Wompi, botón "Pagar ahora") | 🏦 transferencia (cuentas
 *      + aviso a tu WhatsApp para que le envíes la "Solicitud de pago" desde la app).
 *  · Recordatorios: si se queda a mitad, 2 recordatorios (RECORDATORIO_MIN) y, si sigue sin
 *    responder, te pasa el cliente con sus datos (aviso a NOTIFY_NUMBERS).
 *  · "¿Cuáles son los medios de pago?" → las cuentas (Bancolombia, Nequi, llave Bre-B).
 */

const transactionToPhoneMap = {}; // sorteo (heredado): id del link de Wompi → teléfono
const compraPorPago = new Map();  // v4.0: id del link de Wompi o referencia "VT-…" → teléfono
const temporizadores = new Map(); // recordatorios de compras sin terminar
const vigilancias = new Map();    // consultas a Wompi de pagos con referencia propia
const idNumber = {};

usarNombres((id) => { const p = planDeProducto({ product_retailer_id: id }); return p ? `Plan ${p.name}` : nombreProducto(id); });

const BOTONES_MENU = [
  { type: 'reply', reply: { id: 'vt_planes', title: 'Planes y precios 💼' } },
  { type: 'reply', reply: { id: 'vt_pagos', title: 'Medios de pago 💳' } },
  { type: 'reply', reply: { id: 'vt_asesor', title: 'Hablar con asesor 👤' } },
];
const BOTONES_PAGO = [
  { type: 'reply', reply: { id: 'cp_wompi', title: 'Pagar en línea 💳' } },
  { type: 'reply', reply: { id: 'cp_transf', title: 'Transferencia 🏦' } },
  { type: 'reply', reply: { id: 'vt_asesor', title: 'Hablar con asesor 👤' } },
];
const GRATITUD = /^(muchas |mil )?(gracias|grax|gracia|thank you|thanks)( (muy amable|por todo|a ti|bendiciones))?[\s!.]*$|^[👍🙏👌😊🙂❤️🤗\s]+$/u;
const ACTIVAS = ['datos', 'pago', 'link', 'transferencia'];
const primerNombre = (n) => String(n ?? '').trim().split(/\s+/)[0] ?? '';
const telefonoLocal = (wa) => { const d = String(wa ?? '').replace(/\D/g, ''); return d.length === 12 && d.startsWith('57') ? d.slice(2) : d; };

class MessageHandler {

  async handleIncomingMessage(message, senderInfo, datosPedido, pedidoStr, datosSorteo) {
    const from = message?.from;
    if (!from) return;
    memoria(from);
    // El nombre del perfil de WhatsApp (si el cliente no ha dicho otro).
    const perfil = nombreLimpio(senderInfo?.profile?.name);
    if (perfil && !datosDe(from).nombreDado) recordar(from, { nombre: perfil });
    anotar(from, 'user', textoEntrante(message));
    this.tocarSeguimiento(from);
    try {
      const i = message.interactive;
      if (message.type === 'text') await this.atenderTexto(from, message.text?.body ?? '');
      else if (message.type === 'interactive' && i?.type === 'button_reply') await this.handleMenuOption(from, i.button_reply?.id);
      else if (message.type === 'interactive' && i?.type === 'list_reply') await this.handleMenuOption(from, i.list_reply?.id);
      else if (message.type === 'interactive' && i?.type === 'nfm_reply') { if (datosSorteo?.datos) await this.respFlowSorteo(from, datosSorteo); }
      else if (message.type === 'order') await this.recibirCarrito(from, message.order);
      else if (message.type === 'image' || message.type === 'document') await this.recibirArchivo(from);
      else if (message.type === 'audio') await whatsappService.sendMessage(from, '🎙️ Por ahora no puedo escuchar audios. ¿Me lo escribes, por favor? 😊');
      // stickers, reacciones, ubicación…: no hace falta responder
    } finally {
      if (message.id) whatsappService.markAsRead(message.id).catch(() => {});
    }
  }

  // ===========================================================================
  //  Texto del cliente
  // ===========================================================================

  async atenderTexto(from, texto) {
    const m = memoria(from);
    const d = datosDe(from);
    const { saludo, resto } = separarSaludo(texto);
    const nombre = primerNombre(d.nombre);

    // 1. Saludo: bienvenida una sola vez; después, "Hola de nuevo".
    if (saludo) {
      if (!m.saludado) {
        m.saludado = true;
        if (!resto) return this.sendWelcomeMessage(from);
        await whatsappService.sendMessage(from, `¡Hola${nombre ? ` ${nombre}` : ''}! 🤗 Bienvenid@ a *ValleyTech* 🤠`);
      } else if (!resto) {
        if (this.compraActiva(from)) { await whatsappService.sendMessage(from, `¡Hola de nuevo${nombre ? `, ${nombre}` : ''}! 😊`); return this.recordarCompra(from); }
        return whatsappService.sendInteractiveButtons(from, `¡Hola de nuevo${nombre ? `, ${nombre}` : ''}! 😊 ¿En qué te ayudo?`, BOTONES_MENU);
      }
    }
    m.saludado = true;
    const t = (saludo ? resto : texto).trim();
    if (!t) return;
    const n = normalizar(t);
    const c = this.compraActiva(from);

    // 2. Paso de la compra (nombre, negocio, ciudad).
    if (c && await this.atenderPasoCompra(from, t)) return;

    // 3. Cancelar, agradecer.
    if (esCancelar(t)) {
      if (c) return this.cancelarCompra(from);
      return whatsappService.sendMessage(from, 'Listo 👌 Si necesitas algo más, aquí estoy.');
    }
    if (GRATITUD.test(n) || GRATITUD.test(t)) {
      await whatsappService.sendMessage(from, c ? '¡Con gusto! 😊' : '¡Con gusto! 😊 Aquí estoy si necesitas algo más.');
      if (c) await this.recordarCompra(from);
      return;
    }

    // 4. Palabras clave (aunque vengan con errores: "prodcutos", "planess", "menu").
    const clave = palabraClave(t);
    if (clave === 'menu') return this.sendWelcomeMenu(from);
    if (clave === 'asesor') return this.pedirAsesor(from);

    // 5. Compra con plan: "quiero el plan growth", "me interesa el starter" (aunque diga cómo pagará).
    await obtenerPlanes();
    const plan = planEnTexto(t);
    const pregunta = /[¿?]/.test(t) || /^(que|cual|cuales|como|cuanto|cuanta|cuando|donde|por que|tiene|tienen|incluye|sirve|puedo|se puede)\b/.test(n);
    if (quiereComprar(t) && !pregunta && plan) return this.iniciarCompra(from, plan, { origen: 'texto' });

    // 6. Medios de pago / cuentas ("¿cuál es tu medio de pago?", "tienen nequi?", "la cuenta").
    if (preguntaMediosDePago(t)) return this.atenderMediosDePago(from);

    // 7. Compra sin decir el plan: "quiero comprar un bot" → ¿cuál plan?
    if (quiereComprar(t) && !pregunta) {
      if (c?.plan) return this.recordarCompra(from);
      return this.mostrarPlanes(from, { intro: `¡Qué bien${nombre ? `, ${nombre}` : ''}! 🙌 ¿Cuál plan te interesa?` });
    }
    if (plan && (/^(el |la |plan |el plan |ese |este )?\w+[\s!.]*$/.test(n) || /\b(incluye|trae|tiene|cuanto|precio|valor|vale|cuesta|detalle|info|informacion)\b/.test(n))) {
      return this.mostrarPlan(from, plan);
    }
    if (clave === 'planes' || /^(que|q) (vendes|venden|ofreces|ofrecen|haces|hacen)\b/.test(n)) {
      return this.mostrarPlanes(from, { intro: 'En *ValleyTech* creamos *chatbots con IA* para WhatsApp y un *CRM* para que tu negocio atienda y venda 24/7 🤖📱\n\nEstos son nuestros planes 👇' });
    }

    // 8. Todo lo demás: la IA (con la memoria de la conversación).
    return this.responderConIA(from, t);
  }

  async responderConIA(from, texto) {
    const respuesta = await geminiAiService(texto, from);
    if (respuesta) {
      await whatsappService.sendMessage(from, respuesta);
      // Si estaba comprando, se le recuerda el paso (sin repetirlo en ráfaga).
      if (this.compraActiva(from)) await this.recordarCompra(from, { suave: true });
      return;
    }
    // Sin IA (apagada o caída): opciones en vez del antiguo "Oops".
    return whatsappService.sendInteractiveButtons(from, AI_UNAVAILABLE, BOTONES_MENU);
  }

  // ===========================================================================
  //  Botones y listas
  // ===========================================================================

  async handleMenuOption(to, option) {
    const id = String(option ?? '');
    if (id.startsWith('plan:')) { await obtenerPlanes(); const p = planesEnCache().find((x) => x.code === id.slice(5)); return p ? this.mostrarPlan(to, p) : this.mostrarPlanes(to); }
    if (id.startsWith('cp:')) { await obtenerPlanes(); const p = planesEnCache().find((x) => x.code === id.slice(3)); return p ? this.iniciarCompra(to, p, { origen: 'lista' }) : this.mostrarPlanes(to); }
    switch (id) {
      case 'vt_planes': case 'option_2': case 'option_1': case 'op_1': case 'op_2': case 'op_3':
        return this.mostrarPlanes(to);
      case 'vt_pagos': return this.atenderMediosDePago(to);
      case 'vt_asesor': case 'option_5': return this.pedirAsesor(to);
      case 'vt_catalogo': return this.catalogo(to);
      case 'cp_wompi': return this.pagarEnLinea(to);
      case 'cp_transf': return this.pagarPorTransferencia(to);
      case 'option_3': return whatsappService.sendMessage(to, 'Claro 😊 Escríbeme tu pregunta.');
      case 'option_4': return whatsappService.sendMessage(to, '¡Con gusto! 😊 Aquí estoy si necesitas algo más.');
      default: return this.sendWelcomeMenu(to); // botón viejo o desconocido: el menú (nunca "Oops")
    }
  }

  // ===========================================================================
  //  Menú, planes y asesor
  // ===========================================================================

  async sendWelcomeMessage(to) {
    const nombre = primerNombre(datosDe(to).nombre);
    const texto = `¡Hola${nombre ? ` ${nombre}` : ''}! 🤗 Bienvenid@ a *ValleyTech* 🤠\n\nCreamos *chatbots con IA* para WhatsApp y un *CRM* para que tu negocio atienda y venda 24/7 🤖📱\n\nCuéntame qué necesitas o elige una opción 👇`;
    return whatsappService.sendInteractiveButtons(to, texto, BOTONES_MENU);
  }

  async sendWelcomeMenu(to) {
    return whatsappService.sendInteractiveButtons(to, '¿En qué te puedo ayudar? 👇', BOTONES_MENU);
  }

  async mostrarPlanes(to, { intro = null } = {}) {
    const planes = await obtenerPlanes();
    const prueba = planes.some((p) => p.trialDays) ? `\n\n🎁 Todos tienen *${Math.max(...planes.map((p) => p.trialDays || 0))} días de prueba gratis* desde ${negocio.sitio}` : '';
    return whatsappService.sendListMessage(to, {
      header: 'Planes ValleyTech 🤖',
      body: `${intro ?? 'Estos son nuestros planes 👇'}${prueba}\n\nToca *Ver planes* y elige uno para ver qué incluye.`,
      footer: 'Precios en pesos colombianos',
      button: 'Ver planes',
      sections: [{ title: 'Planes', rows: planes.slice(0, 10).map((p) => ({ id: `plan:${p.code}`, title: `${p.name} · ${cop(p.priceCop)}/mes`.slice(0, 24), description: String(p.tagline || (p.features ?? []).slice(0, 2).join(' · ')).slice(0, 72) })) }],
    });
  }

  async mostrarPlan(to, plan) {
    recordar(to, { planInteres: plan.name });
    return whatsappService.sendInteractiveButtons(to, textoPlan(plan).slice(0, 1024), [
      { type: 'reply', reply: { id: `cp:${plan.code}`, title: 'Lo quiero ✅' } },
      { type: 'reply', reply: { id: 'vt_planes', title: 'Ver otros planes' } },
      { type: 'reply', reply: { id: 'vt_asesor', title: 'Hablar con asesor 👤' } },
    ]);
  }

  async pedirAsesor(to) {
    await whatsappService.sendMessage(to, `Claro 👤 Te comunico con *${negocio.asesor.nombre}*, nuestro asesor. Escríbele aquí 👇`);
    await this.sendContact(to);
    const s = sesion(to);
    if (!s.asesorAvisadoAt || Date.now() - s.asesorAvisadoAt > 3600 * 1000) { s.asesorAvisadoAt = Date.now(); await this.avisarAsesor(to, 'asesor'); }
  }

  async catalogo(to) {
    const template = { name: config.CATALOG_TEMPLATE, language: { code: config.CATALOG_TEMPLATE_IDIOMA }, components: [{ type: 'button', sub_type: 'CATALOG', index: 0 }] };
    await whatsappService.sendMenu(to, template);
  }

  // ===========================================================================
  //  Medios de pago
  // ===========================================================================

  /** "¿Cuáles son los medios de pago?" → las cuentas. Si estaba eligiendo cómo pagar, cuenta como transferencia. */
  async atenderMediosDePago(to) {
    const c = this.compraActiva(to);
    if (c && c.estado === 'pago') return this.pagarPorTransferencia(to);
    await this.enviarCuentas(to, { total: c && c.estado !== 'datos' ? c.total : null, enLinea: !c });
    if (c?.estado === 'datos') await this.recordarCompra(to, { suave: true });
  }

  /** Cuentas para transferir: un mensaje con todas y cada número aparte para copiarlo fácil. */
  async enviarCuentas(to, { total = null, enLinea = false } = {}) {
    const titular = [...new Set(negocio.cuentas.map((c) => c.titular).filter(Boolean))];
    const lineas = negocio.cuentas.map((c) => `▪️ *${c.tipo}:* ${c.numero}${c.nota ? ` _(${c.nota})_` : ''}`).join('\n');
    const texto = `🏦 *Medios de pago ValleyTech*${total ? `\nValor a pagar: *${cop(total)}*` : ''}\n\n${lineas}${titular.length === 1 ? `\n\nA nombre de *${titular[0]}*.` : ''}\n\nTe dejo cada número aparte para que lo copies fácil 👇 (mantén presionado el mensaje → *Copiar*).${total ? '\n\nCuando pagues, envíame aquí la *captura del comprobante* 📸' : ''}${enLinea ? '\n\n💳 También puedes pagar *en línea* (PSE, Nequi, Bancolombia o tarjeta) cuando elijas tu plan.' : ''}`;
    await whatsappService.sendMessage(to, texto);
    for (const c of negocio.cuentas) await whatsappService.sendMessage(to, c.numero);
  }

  // ===========================================================================
  //  Compra
  // ===========================================================================
  //
  //  s.compra = { id, plan?, titulo, lineas, total, mensual, estado, paso, recordatorios, avisos, creadoAt }
  //  estado: datos → pago → link | transferencia → comprobante | pagado   (o cancelada)

  compraActiva(to) {
    const c = obtenerSesion(to)?.compra;
    return c && ACTIVAS.includes(c.estado) ? c : null;
  }

  async iniciarCompra(to, plan, { origen = 'texto' } = {}) {
    const s = sesion(to);
    const previa = this.compraActiva(to);
    if (previa?.plan?.code === plan.code) return this.recordarCompra(to);
    const total = primerPago(plan);
    s.compra = {
      id: `VT-${telefonoLocal(to)}-${Date.now().toString(36).toUpperCase()}`,
      plan, titulo: `Plan ${plan.name}`, lineas: [lineaPlan(plan)], total, mensual: plan.priceCop,
      estado: 'datos', paso: null, recordatorios: 0, avisos: [], origen, creadoAt: Date.now(),
    };
    recordar(to, { planInteres: plan.name });
    const resumen = `🛒 *Tu compra*\n\n${lineaPlan(plan)}\n*Total primer pago: ${cop(total)}*${total !== plan.priceCop ? `\n_(Desde el 2º mes pagas solo ${cop(plan.priceCop)}/mes)_` : ''}\n\n`;
    await this.siguientePaso(to, { intro: `${previa ? '🔄 Cambié tu compra.\n\n' : ''}${resumen}` });
    this.programarRecordatorio(to);
  }

  /** Productos del carrito de WhatsApp: si es un plan, la misma compra; si no, se cobra lo del carrito. */
  async recibirCarrito(to, order) {
    const items = (order?.product_items ?? []).map((i) => ({ product_retailer_id: String(i.product_retailer_id), quantity: Number(i.quantity) || 1, item_price: Number(i.item_price) || 0 }));
    if (!items.length) return;
    await obtenerPlanes();
    const conPlan = items.map((i) => ({ ...i, plan: planDeProducto(i) }));
    const plan = conPlan.find((i) => i.plan)?.plan;
    if (plan) {
      if (conPlan.filter((i) => i.plan).length > 1) await whatsappService.sendMessage(to, `Tu carrito tiene varios planes; tomé el *Plan ${plan.name}* 👌 (si querías otro, escríbeme cuál).`);
      return this.iniciarCompra(to, plan, { origen: 'carrito' });
    }
    // Otros productos del catálogo (no planes): se cobra el carrito tal cual.
    const s = sesion(to);
    const total = items.reduce((a, i) => a + i.item_price * i.quantity, 0);
    const lineas = items.map((i) => `▪️ ${nombreProducto(i.product_retailer_id)} x${i.quantity} — ${cop(i.item_price * i.quantity)}`);
    s.compra = {
      id: `VT-${telefonoLocal(to)}-${Date.now().toString(36).toUpperCase()}`,
      plan: null, titulo: items.map((i) => `${nombreProducto(i.product_retailer_id)} x${i.quantity}`).join(', '), lineas, total, mensual: null,
      estado: 'datos', paso: null, recordatorios: 0, avisos: [], origen: 'carrito', creadoAt: Date.now(),
    };
    await this.siguientePaso(to, { intro: `🛒 *Tu pedido*\n\n${lineas.join('\n')}\n*Total: ${cop(total)}*\n\n` });
    this.programarRecordatorio(to);
  }

  /** Pregunta el dato que falta (nombre → negocio → ciudad) o cómo quiere pagar. */
  async siguientePaso(to, { intro = '' } = {}) {
    const c = this.compraActiva(to);
    if (!c) return;
    const d = datosDe(to);
    c.ultimaPreguntaAt = Date.now();
    if (!d.nombre) {
      c.paso = 'nombre';
      return whatsappService.sendMessage(to, `${intro}Para activarlo necesito 3 datos rápidos ✍️\n\n¿Cuál es tu *nombre*?`);
    }
    if (!d.negocio) {
      c.paso = 'negocio';
      return whatsappService.sendMessage(to, `${intro}${intro ? '' : `Gracias, ${primerNombre(d.nombre)} 🙌 `}¿Cómo se llama tu *negocio* y de qué es? ✍️\n_(ej.: Black Station, restaurante de comidas rápidas)_`);
    }
    if (!d.ciudad) {
      c.paso = 'ciudad';
      return whatsappService.sendMessage(to, `${intro}¿En qué *ciudad o municipio* está tu negocio? 📍`);
    }
    c.estado = 'pago';
    c.paso = 'pago';
    return whatsappService.sendInteractiveButtons(to, `${intro}✅ *${d.negocio}* · ${d.ciudad}\n\n¿Cómo quieres pagar *${cop(c.total)}*?\n💳 *En línea:* PSE, Nequi, Bancolombia o tarjeta (se confirma al instante).\n🏦 *Transferencia:* te envío las cuentas.`.slice(0, 1024), BOTONES_PAGO);
  }

  /** Respuesta a "¿Cuál es tu nombre?" / "¿Cómo se llama tu negocio?" / "¿En qué ciudad?". true si la tomó. */
  async atenderPasoCompra(to, t) {
    const c = this.compraActiva(to);
    if (!c || c.estado !== 'datos' || !c.paso) return false;
    const n = normalizar(t);
    // Preguntas, cancelar, palabras clave y medios de pago siguen su camino (luego se le vuelve a preguntar).
    if (/[¿?]/.test(t) || /^(que|cual|cuales|como|cuanto|cuanta|cuando|donde|por que|porque|tiene|tienen|incluye|puedo|se puede|y si)\b/.test(n)) return false;
    if (esCancelar(t) || palabraClave(t) || preguntaMediosDePago(t) || GRATITUD.test(n)) return false;
    if (t.split(/\s+/).length > 30) return false;
    const limpio = (x) => x.replace(/\s+/g, ' ').replace(/^[\s,.;:-]+|[\s,.;:!-]+$/g, '').trim();
    if (c.paso === 'nombre') {
      const nombre = limpio(t.replace(/^(hola[,!.\s]*)?(me llamo|mi nombre es|soy|mi nombre:|nombre:)\s*/i, ''));
      if (!nombre || nombre.split(' ').length > 6 || /\d/.test(nombre)) return false;
      recordar(to, { nombre: nombre.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '), nombreDado: true });
    } else if (c.paso === 'negocio') {
      let negocioTxt = limpio(t.replace(/^(mi negocio (se llama|es)|se llama|es|el negocio (se llama|es)|tengo (un|una))\s+/i, ''));
      // "Black Station, restaurante en La Loma" → la ciudad sale de aquí y no se pregunta.
      const m = negocioTxt.match(/^(.*\S)\s+(?:en|de la ciudad de|ubicad[oa] en|queda en)\s+([\p{L} .'-]{3,40})$/u);
      if (m && !/\b(comidas?|ropa|mascotas|belleza|salud|tecnologia|tecnología|ventas|linea|línea|casa)\b/i.test(m[2])) { negocioTxt = limpio(m[1]); recordar(to, { ciudad: limpio(m[2]) }); }
      if (!negocioTxt) return false;
      recordar(to, { negocio: negocioTxt.slice(0, 120) });
    } else if (c.paso === 'ciudad') {
      const ciudad = limpio(t.replace(/^(en|de|desde|queda en|esta en|está en|estamos en|somos de|la ciudad es)\s+/i, ''));
      if (!ciudad) return false;
      recordar(to, { ciudad: ciudad.slice(0, 60) });
    } else return false;
    await this.siguientePaso(to);
    return true;
  }

  async cancelarCompra(to) {
    const s = sesion(to);
    if (s.compra) s.compra.estado = 'cancelada';
    this.cancelarTemporizadores(to);
    await whatsappService.sendMessage(to, 'Listo, cancelé tu compra 👍 Si quieres retomarla, escribe *planes* cuando quieras.');
  }

  // ---- Pago ----------------------------------------------------------------

  async pagarEnLinea(to) {
    const c = this.compraActiva(to) ?? obtenerSesion(to)?.compra;
    if (!c || !['pago', 'link', 'transferencia', 'datos'].includes(c.estado)) return this.sinCompra(to);
    if (c.estado === 'datos') return this.siguientePaso(to);
    const d = datosDe(to);
    try {
      if (!c.pagoUrl) {
        const pago = await crearPagoCompra({
          amountInCents: c.total * 100,
          description: `${c.titulo} · ${d.negocio ?? ''} (${d.ciudad ?? ''})`.slice(0, 250),
          reference: c.id,
          customer: { fullName: d.nombre, phone: telefonoLocal(to) },
        });
        c.pagoUrl = pago.url;
        c.pagoLinkId = pago.linkId;
        c.pagoRef = pago.reference;
        if (pago.linkId) compraPorPago.set(pago.linkId, to);
        if (pago.reference) compraPorPago.set(pago.reference, to);
      }
    } catch (error) {
      console.error('[compra] no se pudo crear el pago de Wompi:', error.message);
      reportarFalla(error, { to, step: 'crear el link de pago de Wompi (compra de plan)' });
      await whatsappService.sendMessage(to, 'No pude generar el link de pago en este momento 😔. Te paso las cuentas para que puedas pagar por transferencia 👇');
      return this.pagarPorTransferencia(to);
    }
    c.estado = 'link';
    c.paso = null;
    c.recordatorios = 0;
    await whatsappService.sendCtaUrl(to, {
      header: 'Pago seguro con Wompi 🔒',
      body: `${c.lineas.join('\n')}\n*Total: ${cop(c.total)}*\n\nToca *Pagar ahora* y paga con PSE, Nequi, Bancolombia o tarjeta. Apenas se apruebe te confirmo por aquí ✅`,
      buttonText: 'Pagar ahora 💳',
      url: c.pagoUrl,
      footer: 'ValleyTech',
    });
    this.registrarEnHoja(to, 'Pago en línea: link enviado');
    await this.avisarAsesor(to, 'link');
    if (c.pagoRef) this.vigilarPago(to);
    this.programarRecordatorio(to);
  }

  /** Transferencia: las cuentas + aviso a tu WhatsApp para que le envíes la "Solicitud de pago" desde la app. */
  async pagarPorTransferencia(to) {
    const c = this.compraActiva(to);
    if (!c) return this.sinCompra(to);
    if (c.estado === 'datos') return this.siguientePaso(to);
    c.estado = 'transferencia';
    c.paso = null;
    c.recordatorios = 0;
    await this.enviarCuentas(to, { total: c.total });
    this.registrarEnHoja(to, 'Transferencia: esperando comprobante');
    await this.avisarAsesor(to, 'transferencia');
    this.programarRecordatorio(to);
  }

  async sinCompra(to) {
    await whatsappService.sendMessage(to, 'No tengo una compra pendiente 🤔. Elige tu plan y te ayudo a pagarlo 👇');
    return this.mostrarPlanes(to);
  }

  /** Imagen o documento: si esperábamos el pago, es el comprobante. */
  async recibirArchivo(to) {
    const c = obtenerSesion(to)?.compra;
    if (c && ['transferencia', 'link', 'pago'].includes(c.estado)) {
      c.estado = 'comprobante';
      this.cancelarTemporizadores(to);
      await whatsappService.sendMessage(to, `✅ ¡Recibimos tu comprobante! *${negocio.asesor.nombre}* lo verifica y te confirma en breve 🙌`);
      this.registrarEnHoja(to, 'Comprobante recibido (por verificar)');
      await this.avisarAsesor(to, 'comprobante');
      return;
    }
    await whatsappService.sendInteractiveButtons(to, 'Recibí tu archivo 👀 ¿En qué te puedo ayudar?', BOTONES_MENU);
  }

  /** Pago aprobado (webhook de Wompi o consulta por referencia). Idempotente. */
  async confirmarPagoCompra(to, { transactionId = null, transaccion = null } = {}) {
    const c = obtenerSesion(to)?.compra;
    if (!c || c.estado === 'pagado') return;
    let status = transaccion?.status ?? null;
    if (!status && transactionId) {
      try { status = await getWompiTransactionStatus(transactionId); } catch (error) { console.error('[compra] no se pudo consultar Wompi:', error.message); return; }
    }
    if (status === 'APPROVED') {
      c.estado = 'pagado';
      c.pagadoAt = Date.now();
      this.cancelarTemporizadores(to);
      this.dejarDeVigilar(to);
      await whatsappService.sendMessage(to, `✅ *¡Pago aprobado!* Gracias por confiar en ValleyTech 🙌\n\n*${negocio.asesor.nombre}* te escribirá en menos de 24 horas hábiles para conectar tu WhatsApp y crear tu chatbot 🤖`);
      this.registrarEnHoja(to, 'PAGADO ✅ (Wompi)');
      await this.avisarAsesor(to, 'pagado');
      return;
    }
    if (['DECLINED', 'VOIDED', 'ERROR'].includes(status) && !c.avisoRechazo) {
      c.avisoRechazo = true;
      await whatsappService.sendInteractiveButtons(to, `${status === 'DECLINED' ? '❌ El pago fue rechazado.' : '⚠️ El pago no se pudo completar.'} Puedes intentarlo de nuevo con el mismo link o pagar por transferencia 👇`, [
        { type: 'reply', reply: { id: 'cp_wompi', title: 'Intentar de nuevo 💳' } },
        { type: 'reply', reply: { id: 'cp_transf', title: 'Transferencia 🏦' } },
        { type: 'reply', reply: { id: 'vt_asesor', title: 'Hablar con asesor 👤' } },
      ]);
      c.estado = 'pago';
    }
  }

  /** Pago con referencia propia: el bot consulta a Wompi (no depende de a dónde apunte el webhook). */
  vigilarPago(to) {
    this.dejarDeVigilar(to);
    const pasos = [1, 1, 2, 2, 3, 3, 5, 5, 5, 10, 10, 15, 15, 30, 30];
    const revisar = async (k) => {
      const c = obtenerSesion(to)?.compra;
      if (!c || c.estado !== 'link' || !c.pagoRef) return this.dejarDeVigilar(to);
      try {
        const tx = await transaccionPorReferencia(c.pagoRef);
        if (tx?.status === 'APPROVED') return this.confirmarPagoCompra(to, { transaccion: tx });
      } catch (error) { console.warn('[compra] consulta a Wompi falló:', error.message); }
      if (k + 1 < pasos.length) programar(k + 1); else this.dejarDeVigilar(to);
    };
    const programar = (k) => { const t = setTimeout(() => revisar(k).catch(() => {}), pasos[k] * 60000); t.unref?.(); vigilancias.set(to, t); };
    programar(0);
  }

  dejarDeVigilar(to) { clearTimeout(vigilancias.get(to)); vigilancias.delete(to); }

  // ---- Recordatorios -------------------------------------------------------

  /**
   * Recordatorio de una compra sin terminar. Automático cada RECORDATORIO_MIN (máx. RECORDATORIO_MAX);
   * si después sigue sin responder, te pasa el cliente (aviso) y se le dice que el asesor le escribe.
   * Con { suave } (después de responderle una pregunta) solo repite el paso, sin contarlo.
   */
  async recordarCompra(to, { automatico = false, suave = false } = {}) {
    const c = this.compraActiva(to);
    if (!c) return;
    if (suave && c.ultimaPreguntaAt && Date.now() - c.ultimaPreguntaAt < 45 * 1000) return;
    if (automatico) {
      c.recordatorios = (c.recordatorios ?? 0) + 1;
      if (c.recordatorios > config.RECORDATORIO_MAX) return this.pasarAlAsesor(to);
    }
    const pre = automatico ? '⏰ ' : '';
    if (c.estado === 'datos') await this.siguientePaso(to, { intro: `${pre}Sigamos con tu *${c.titulo}* 🙌\n\n` });
    else if (c.estado === 'pago') await this.siguientePaso(to, { intro: `${pre}Tu *${c.titulo}* está casi listo 🙌\n\n` });
    else if (c.estado === 'link') {
      c.ultimaPreguntaAt = Date.now();
      await whatsappService.sendCtaUrl(to, { body: `${pre}¿Pudiste hacer el pago de *${cop(c.total)}*? 💳\nAquí tienes el link otra vez. Si prefieres transferencia, escribe *cuentas*.`, buttonText: 'Pagar ahora 💳', url: c.pagoUrl });
    } else if (c.estado === 'transferencia') {
      c.ultimaPreguntaAt = Date.now();
      await whatsappService.sendMessage(to, `${pre}¿Ya pudiste transferir *${cop(c.total)}*? 🏦 Envíame aquí la *captura del comprobante* 📸\n(Escribe *cuentas* si las necesitas otra vez.)`);
    }
    if (automatico) this.programarRecordatorio(to);
  }

  /** Tras los recordatorios sin respuesta: aviso al asesor con los datos y mensaje al cliente. */
  async pasarAlAsesor(to) {
    const c = this.compraActiva(to);
    if (!c || c.pasadoAlAsesor) return;
    c.pasadoAlAsesor = true;
    this.cancelarTemporizadores(to);
    await this.avisarAsesor(to, 'abandono');
    await whatsappService.sendMessage(to, `Te dejo en manos de *${negocio.asesor.nombre}*, nuestro asesor 👤: ya tiene tus datos y te escribirá para ayudarte a terminar 🙌\nSi quieres seguir ahora, escríbeme cuando quieras.`);
  }

  programarRecordatorio(to) {
    clearTimeout(temporizadores.get(to));
    temporizadores.delete(to);
    const c = this.compraActiva(to);
    if (!c || c.pasadoAlAsesor || config.RECORDATORIO_MAX < 0) return;
    const t = setTimeout(() => {
      temporizadores.delete(to);
      this.recordarCompra(to, { automatico: true }).catch((error) => {
        console.error('[compra] no se pudo enviar el recordatorio:', error.message);
        reportarFalla(error, { to, step: 'recordatorio de compra' });
      });
    }, config.RECORDATORIO_MIN * 60 * 1000);
    t.unref?.();
    temporizadores.set(to, t);
  }

  /** El cliente escribió: el recordatorio se cuenta desde ahora. */
  tocarSeguimiento(to) {
    if (temporizadores.has(to)) this.programarRecordatorio(to);
  }

  cancelarTemporizadores(to) {
    clearTimeout(temporizadores.get(to));
    temporizadores.delete(to);
  }

  // ---- Avisos a tu WhatsApp y Google Sheets ---------------------------------

  /**
   * Aviso a NOTIFY_NUMBERS (tu WhatsApp personal). Con PLANTILLA_AVISO sale como plantilla aprobada
   * (llega aunque no le hayas escrito al bot en 24 h); si no, como texto. Un aviso por motivo y compra.
   */
  async avisarAsesor(to, motivo) {
    const s = sesion(to);
    const c = s.compra;
    const clave = `${c?.id ?? 'sin-compra'}:${motivo}`;
    s.avisos = s.avisos ?? [];
    if (motivo !== 'asesor' && s.avisos.includes(clave)) return;
    s.avisos.push(clave);
    const d = datosDe(to);
    const TITULO = {
      transferencia: 'Pagará por TRANSFERENCIA',
      link: 'Le envié el link de pago (Wompi)',
      pagado: 'PAGO APROBADO ✅ (Wompi)',
      comprobante: 'Envió el comprobante de transferencia',
      abandono: 'Compra sin terminar (no respondió)',
      asesor: 'Pidió hablar con un asesor',
    };
    const ACCION = {
      transferencia: 'Envíale la Solicitud de pago desde la app de WhatsApp Business',
      link: 'Nada por ahora: te aviso cuando pague',
      pagado: 'Escríbele para conectar su WhatsApp y crear el chatbot',
      comprobante: 'Verifica el pago y confírmale por el chat',
      abandono: 'Escríbele para ayudarle a terminar la compra',
      asesor: 'Escríbele por el chat de ValleyTech',
    };
    const compraTxt = c?.titulo ? `${c.titulo} · ${cop(c.total)}` : (d.planInteres ? `Le interesa el Plan ${d.planInteres}` : 'Sin compra aún');
    const negocioTxt = [d.negocio, d.ciudad].filter(Boolean).join(' · ') || 'Sin datos aún';
    const campos = [TITULO[motivo] ?? motivo, d.nombre || 'Sin nombre', `+${to}`, negocioTxt, compraTxt, ACCION[motivo] ?? ''];
    const texto = `🛒 *ValleyTech · ${campos[0]}*\n\n👤 ${campos[1]}\n📱 ${campos[2]} (wa.me/${to})\n🏪 ${campos[3]}\n🤖 ${campos[4]}\n\n👉 ${campos[5]}`;
    for (const numero of negocio.notificar) {
      let enviado = null;
      try {
        if (config.PLANTILLA_AVISO) {
          const parametros = campos.map((x) => ({ type: 'text', text: String(x).replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, ' ').slice(0, 300) || '-' }));
          enviado = await whatsappService.sendTemplate(numero, { name: config.PLANTILLA_AVISO, language: config.PLANTILLA_AVISO_IDIOMA, components: [{ type: 'body', parameters: parametros }] });
        }
      } catch (error) {
        console.warn(`[aviso] la plantilla ${config.PLANTILLA_AVISO} no salió (${error.message}); se intenta como texto`);
      }
      if (!enviado) {
        try { enviado = await whatsappService.sendMessage(numero, texto); } catch (error) { console.warn('[aviso] el texto no salió:', error.message); }
      }
      if (!enviado) {
        console.warn(`[aviso] no se pudo avisar a ${numero} (${motivo}). Si no le has escrito al bot en 24 h, Meta exige una plantilla: configura PLANTILLA_AVISO.`);
        reportarFalla(new Error(`Aviso de compra no entregado a ${numero} (${TITULO[motivo]})`), { to, step: 'avisar al asesor (NOTIFY_NUMBERS)', level: 'warning', pendingMessage: { type: 'text', text: { body: texto } } });
      }
    }
  }

  /** Una fila por movimiento de la compra en la hoja de pedidos (pestaña del día). */
  registrarEnHoja(to, estado) {
    const c = obtenerSesion(to)?.compra;
    const d = datosDe(to);
    if (!config.SPREADSHEETID_PEDIDOS || !c) return;
    const pago = { link: 'En línea (Wompi)', transferencia: 'Transferencia', comprobante: 'Transferencia', pagado: 'En línea (Wompi)' }[c.estado] ?? '';
    const fila = [to, d.nombre ?? '', c.titulo, telefonoLocal(to), [d.negocio, d.ciudad].filter(Boolean).join(' · '), pago, new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' }), c.total, estado, c.id];
    Promise.resolve(appendToSheet(fila, config.SPREADSHEETID_PEDIDOS)).catch((error) => console.warn('[sheets] no se pudo registrar la compra:', error.message));
  }

  // ===========================================================================
  //  Wompi (compras del chat y sorteo heredado)
  // ===========================================================================

  async handleWompiEvent(transaction) {
    try {
      const to = compraPorPago.get(transaction?.payment_link_id) ?? compraPorPago.get(transaction?.reference);
      if (to) return this.confirmarPagoCompra(to, { transactionId: transaction.id });
      return this.handleWompiSorteo(transaction);
    } catch (error) {
      console.error('Error en handleWompiEvent:', error);
    }
  }

  // ---------------------------------------------------------------------------
  //  Sorteo (heredado; ya no está en el menú, se deja por si se vuelve a usar)
  // ---------------------------------------------------------------------------

  async menuUrl(to) {
    const spreadsheetId = process.env.SPREADSHEETID;
    const availableNumbers = await getAvailableNumbers(spreadsheetId);
    if (availableNumbers.length === 0) {
      await whatsappService.sendMessage(to, "❌ No hay boletas disponibles en este momento. ¡Intenta más tarde!");
      return;
    }
    const chipsData = availableNumbers.map((num) => ({ id: String(num), title: String(num) }));
    const action = {
      name: "flow",
      parameters: {
        flow_message_version: "3",
        flow_id: "1490489532006105",
        flow_cta: "¡QUIERO PARTICIPAR!",
        flow_action: "navigate",
        flow_action_payload: { screen: "PRINCIPAL", data: { available_numbers: chipsData } },
      },
    };
    await whatsappService.sendUrl(to, action);
  }

  async respFlowSorteo(to, datosSorteo) {
    let response;
    let boletasArray = [];
    if (Array.isArray(datosSorteo.datos.boleta)) boletasArray = datosSorteo.datos.boleta.map((b) => String(b).trim());
    else if (typeof datosSorteo.datos.boleta === "string") boletasArray = datosSorteo.datos.boleta.split(",").map((b) => b.trim()).filter((b) => b !== "");
    else if (typeof datosSorteo.datos.boleta === "number") boletasArray = [String(datosSorteo.datos.boleta)];
    const totalAPagar = boletasArray.length * 5000;
    const montoCentavos = totalAPagar * 100;
    if (montoCentavos < 150000) {
      await whatsappService.sendMessage(to, "El monto mínimo para pagar por WOMPI es $1,500 COP. Por favor, selecciona más boletas.");
      return;
    }
    if (datosSorteo.datos.pago === "PSE") {
      try {
        const descripcion = `Sorteo Chatbot - ${datosSorteo.datos.name} - Boletas: ${boletasArray.join(", ")}`;
        const idlink = await createWompiPaymentLink(montoCentavos, "COP", descripcion);
        transactionToPhoneMap[idlink] = to;
        response = `*Resumen de tu compra💳:*\n\n*Nombre:* ${datosSorteo.datos.name}\n*Números escogidos:* ${boletasArray.join(", ")}\n*Total a pagar:* $${totalAPagar.toLocaleString('es-CO')} COP\n\nUtiliza el siguiente *link de pago*:\nhttps://checkout.wompi.co/l/${idlink}\n\nAl realizar el pago, automáticamente te lo confirmamos! 😊`;
      } catch (error) {
        console.error("Error WOMPI:", error);
        response = "Hubo un problema al generar el enlace de pago. Por favor, intenta nuevamente.";
      }
    } else if (datosSorteo.datos.pago === "Transferencia") {
      response = `*Resumen de tu compra💳:*\n\n*Nombre:* ${datosSorteo.datos.name}\n*Números escogidos:* ${boletasArray.join(", ")}\n*Total a transferir:* $${totalAPagar.toLocaleString('es-CO')} COP`;
      await whatsappService.sendMessage(to, response);
      response = null;
      await this.enviarCuentas(to, { total: totalAPagar });
    }
    this.completeHiring(to, datosSorteo.datos);
    if (response) await whatsappService.sendMessage(to, response);
  }

  async handleWompiSorteo(transaction) {
    const paymentLinkId = transaction.payment_link_id;
    const phone = transactionToPhoneMap[paymentLinkId];
    if (!phone) {
      console.error("No se encontró el número de WhatsApp para la transacción:", paymentLinkId);
      return;
    }
    let status;
    try { status = await getWompiTransactionStatus(transaction.id); } catch (error) { console.error("Error consultando el estado de la transacción:", error); return; }
    const s = sesion(phone);
    const datosActual = s.sorteo?.userData;
    if (datosActual) {
      datosActual.estado = status === "APPROVED" ? "Confirmado" : "Pendiente";
      await saveUserDataByNumber(datosActual, process.env.SPREADSHEETID);
      s.sorteo = null;
    }
    const mensajes = {
      APPROVED: "¡Pago aprobado!✅\nMuchas gracias por participar en nuestro sorteo 😊 Te deseamos mucha suerte 🍀\n\nPronto nos pondremos en contacto contigo.",
      DECLINED: "❌ El pago fue rechazado\nPor favor, revisa tu transacción o intenta nuevamente.",
      VOIDED: "⚠️ El pago fue anulado\nSi tienes dudas, contáctanos.",
      ERROR: "⚠️ Tu método de pago está presentando Error.\nPor favor, revísalo e intenta nuevamente.",
      PENDING: "⏳ Tu pago está pendiente de confirmación.\nTe avisaremos cuando se apruebe.",
    };
    await whatsappService.sendMessage(phone, mensajes[status] ?? `El estado de tu transacción es: ${status}`);
  }

  async sendMediaEvento(to) {
    await whatsappService.sendMediaMessage(to, 'image', 'https://sorteo-chatbot.s3.us-east-1.amazonaws.com/%C2%A1Sorteo+Chatbot!.png', '¡Sorteo Chatbot!');
  }

  completeHiring(to, data) {
    const userData = [idNumber["numero"] || to, data.boleta, data.name, data.phone, data.address, data.bussines, new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' }), data.pago];
    sesion(to).sorteo = { userData };
    saveUserDataByNumber(userData, process.env.SPREADSHEETID);
  }

  // ===========================================================================
  //  Contacto y ubicación
  // ===========================================================================

  async sendContact(to) {
    const contact = {
      addresses: [{ street: "Carrera 7 #9-60", city: "La Loma", state: "Cesar", zip: "201038", country: "Colombia", country_code: "CO", type: "WORK" }],
      emails: [{ email: "johcastro1610@hotmail.com", type: "WORK" }],
      name: { formatted_name: "ValleyTech", first_name: "Valley", last_name: "Tech", middle_name: "", suffix: "", prefix: "" },
      org: { company: "ValleyTech", department: "Atención al Cliente", title: "Representante" },
      phones: [{ phone: `+${negocio.asesor.whatsapp}`, wa_id: negocio.asesor.whatsapp, type: "WORK" }],
      urls: [{ url: negocio.sitio, type: "WORK" }],
    };
    await whatsappService.sendContactMessage(to, contact);
  }

  async sendLocation(to) {
    await whatsappService.sendLocationMessage(to, 9.6213894, -73.5877435, 'ValleyTech La Loma', 'Cra. 7 #9 - 60, La Loma, Cesar, Colombia.');
  }
}

export default new MessageHandler();
