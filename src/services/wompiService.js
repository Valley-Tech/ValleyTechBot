import axios from 'axios';

const WOMPI_BASE_URL = process.env.URL_BASE_WOMPI;
const WOMPI_PUBLIC_KEY = process.env.WOMPI_PUBLIC_KEY;
const WOMPI_PRIVATE_KEY = process.env.WOMPI_PRIVATE_KEY;

export const createWompiPaymentLink = async (amountInCents, currency, description) => {
  try {
    const response = await axios.post(
      `${WOMPI_BASE_URL}/payment_links`,
      {
        name  : process.env.WOMPI_LINK_NAME || "ValleyTech",
        description : description,
        single_use : true,
        collect_shipping: false,
        currency: currency,
        amount_in_cents: amountInCents
        },
      {
        headers: {
          Authorization: `Bearer ${WOMPI_PRIVATE_KEY}`,
          "Content-Type": "application/json",
        },
      }
    );
    return response.data.data.id; // Devuelve el id de pago
  } catch (error) {
    console.error("Error al crear el enlace de pago WOMPi:", error.response?.data || error.message);
    throw new Error("No se pudo generar el enlace de pago.");
  }
};

// Nueva función para consultar el estado de una transacción
export const getWompiTransactionStatus = async (transactionId) => {
  try {
    const response = await axios.get(
      `${WOMPI_BASE_URL}/transactions/${transactionId}`,
      {
        headers: {
          Authorization: `Bearer ${WOMPI_PUBLIC_KEY}`,
          "Content-Type": "application/json",
        },
      }
    );
    // El estado está en response.data.data.status
    return response.data.data.status; // "APPROVED", "DECLINED", etc.
  } catch (error) {
    console.error("Error al consultar el estado de la transacción WOMPi:", error.response?.data || error.message);
    throw new Error("No se pudo consultar el estado de la transacción.");
  }
};
// ---------------------------------------------------------------------------
//  v4.0 · Pago de planes desde el chat
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';

const WOMPI_INTEGRITY_SECRET = process.env.WOMPI_INTEGRITY_SECRET;
const WOMPI_EVENTS_SECRET = process.env.WOMPI_EVENTS_SECRET;

/**
 * Enlace de pago para una compra del chat. Dos formas:
 *  · con WOMPI_INTEGRITY_SECRET → Web Checkout con NUESTRA referencia ("VT-…"): el bot puede
 *    consultar el pago por su cuenta (no depende de a dónde apunte el webhook de eventos de Wompi);
 *  · sin ella → link de pago de un solo uso (/payment_links), como el bot ya hacía: la confirmación
 *    llega por el webhook /wompi.
 * Devuelve { url, linkId, reference }.
 */
export async function crearPagoCompra({ amountInCents, description, reference, customer = {} }) {
  if (WOMPI_INTEGRITY_SECRET && WOMPI_PUBLIC_KEY) {
    const firma = crypto.createHash('sha256').update(`${reference}${amountInCents}COP${WOMPI_INTEGRITY_SECRET}`).digest('hex');
    const q = new URLSearchParams({ 'public-key': WOMPI_PUBLIC_KEY, currency: 'COP', 'amount-in-cents': String(amountInCents), reference, 'signature:integrity': firma });
    if (customer.fullName) q.set('customer-data:full-name', customer.fullName);
    if (customer.phone) { q.set('customer-data:phone-number', customer.phone); q.set('customer-data:phone-number-prefix', '+57'); }
    return { url: `https://checkout.wompi.co/p/?${q.toString()}`, linkId: null, reference };
  }
  const linkId = await createWompiPaymentLink(amountInCents, 'COP', description);
  return { url: `https://checkout.wompi.co/l/${linkId}`, linkId, reference: null };
}

/** Transacción de una referencia nuestra ("VT-…"), o null. Requiere la llave privada. */
export async function transaccionPorReferencia(reference) {
  const { data } = await axios.get(`${WOMPI_BASE_URL}/transactions`, {
    params: { reference },
    headers: { Authorization: `Bearer ${WOMPI_PRIVATE_KEY}` },
    timeout: 10000,
  });
  const lista = data?.data ?? [];
  return lista.find((t) => t.status === 'APPROVED') ?? lista[0] ?? null;
}

/**
 * ¿El evento lo firmó Wompi? (checksum con el "Secreto de eventos"). Sin WOMPI_EVENTS_SECRET se
 * acepta, como antes, pero el estado SIEMPRE se vuelve a consultar a Wompi antes de confirmar.
 */
export function eventoWompiValido(event) {
  if (!WOMPI_EVENTS_SECRET) return true;
  const props = event?.signature?.properties;
  const checksum = event?.signature?.checksum;
  if (!Array.isArray(props) || !checksum || event?.timestamp == null) return false;
  const values = props.map((path) => path.split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), event.data));
  if (values.some((v) => v === undefined)) return false;
  const esperado = crypto.createHash('sha256').update(`${values.join('')}${event.timestamp}${WOMPI_EVENTS_SECRET}`, 'utf8').digest('hex');
  const a = Buffer.from(esperado.toLowerCase());
  const b = Buffer.from(String(checksum).toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
