/**
 * Datos del negocio ValleyTech (v4.0): cuentas para transferir, a quién avisar y contacto.
 * Si cambias una cuenta, cámbiala aquí: el bot la usa en "medios de pago", en la compra y en la IA.
 */
import config from './env.js';

export default {
  nombre: 'ValleyTech',
  asesor: { nombre: 'John', whatsapp: '573161763710' },
  // A quién le llega el aviso de cada compra (tu WhatsApp personal). Variable NOTIFY_NUMBERS.
  notificar: config.NOTIFY_NUMBERS,
  sitio: config.SITE_URL,
  // Medios de pago por transferencia (los mismos de "Pagos" en la app de WhatsApp Business).
  cuentas: [
    { tipo: 'Bancolombia Ahorros', numero: '52300000966', titular: 'John Castro' },
    { tipo: 'Nequi', numero: '3157465456', titular: 'John Castro' },
    { tipo: 'Llave Bre-B', numero: '@john1887', titular: 'John Castro', nota: 'desde cualquier banco o billetera' },
  ],
};
