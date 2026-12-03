import dotenv from 'dotenv';

dotenv.config();

export default {
  WEBHOOK_VERIFY_TOKEN: process.env.WEBHOOK_VERIFY_TOKEN,
  API_TOKEN: process.env.API_TOKEN,
  BUSINESS_PHONE: process.env.BUSINESS_PHONE,
  API_VERSION: process.env.API_VERSION,
  SPREADSHEETID: process.env.SPREADSHEETID,
  PORT: process.env.PORT || 3001,
  BASE_URL: process.env.BASE_URL,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  APP_SECRET: process.env.APP_SECRET,
  PASSPHRASE: process.env.PASSPHRASE,
  PRIVATE_KEY: process.env.PRIVATE_KEY,
  URL_BASE_WOMPI: process.env.URL_BASE_WOMPI,
  WOMPI_PUBLIC_KEY: process.env.WOMPI_PUBLIC_KEY,
  WOMPI_PRIVATE_KEY: process.env.WOMPI_PRIVATE_KEY,
  // v4.0 · Compra por WhatsApp, avisos, recordatorios y memoria de la conversación
  EVENTOS_API_KEY: process.env.EVENTOS_API_KEY,           // "Secreto de eventos" de Wompi: valida que el pago lo avisó Wompi
  INTEGRIDAD_API_KEY: process.env.INTEGRIDAD_API_KEY,     // "Secreto de integridad" de Wompi: valida que el pago lo generó nuestra app
  NOTIFY_NUMBERS: (process.env.NOTIFY_NUMBERS || '573161763710').split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean),
  PLANTILLA_AVISO: process.env.PLANTILLA_AVISO || '',             // plantilla de utilidad aprobada para avisarte (ver docs/COMPRAS-Y-PAGOS.md)
  PLANTILLA_AVISO_IDIOMA: process.env.PLANTILLA_AVISO_IDIOMA || 'es_CO',
  RECORDATORIO_MIN: Number(process.env.RECORDATORIO_MIN) || 10,   // minutos entre recordatorios de una compra sin terminar
  RECORDATORIO_MAX: Number(process.env.RECORDATORIO_MAX ?? 2),    // recordatorios antes de pasarte el cliente (0 = ninguno)
  MEMORIA_IA: !/^(0|false|no)$/i.test(process.env.MEMORIA_IA || 'true'),
  MEMORIA_HORAS: Number(process.env.MEMORIA_HORAS) || 12,         // la memoria se reinicia tras estas horas sin hablar
  SPREADSHEETID_PEDIDOS: process.env.SPREADSHEETID_PEDIDOS || '1tuenjbpcJFLjiWIhcTIqdIdGA5cvLA5xyDDVKG2hG08',
  CATALOG_TEMPLATE: process.env.CATALOG_TEMPLATE || 'catalogos_productos',
  CATALOG_TEMPLATE_IDIOMA: process.env.CATALOG_TEMPLATE_IDIOMA || 'Es_Co',
  COBRAR_ONBOARDING: !/^(0|false|no)$/i.test(process.env.COBRAR_ONBOARDING || 'true'),
  PRODUCTOS_PLANES: process.env.PRODUCTOS_PLANES || '',           // "retailerId:starter,retailerId:growth" (productos del catálogo de Meta → plan)
  SITE_URL: process.env.SITE_URL || 'https://valleytech.up.railway.app',
  // NODE_TLS_REJECT_UNAUTHORIZED : process.env.NODE_TLS_REJECT_UNAUTHORIZED
};