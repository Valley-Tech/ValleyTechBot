import { decryptRequest, encryptResponse, FlowEndpointException } from "../services/encryption.js";
import { getNextScreen } from '../services/flowSorteo.js';
import messageHandler from '../services/messageHandler.js';
import config from '../config/env.js';
import crypto from "crypto";
import fs from 'fs';
import { CRM_MODE, forwardWebhook, toMetaMessage } from '../services/crmAdapter.js';
import { reportarFalla, entradaDe } from '../services/reportarFallas.js';
import { inicioDeTurno } from '../services/escribiendo.js';
import { eventoWompiValido } from '../services/wompiService.js';

const privateKey = config.PRIVATE_KEY;
function isRequestSignatureValid(req) {
  if(!config.APP_SECRET) {
    console.warn("App Secret is not set up. Please Add your app secret in /.env file to check for request validation");
    return true;
  }
  
  const signatureHeader = req.get("x-hub-signature-256");
  const signatureHeaderSha = signatureHeader.replace("sha256=", "");
  const signatureBuffer = Buffer.from(signatureHeaderSha, "utf-8");
  
  const hmac = crypto.createHmac("sha256", config.APP_SECRET);
  const digestString = hmac.update(req.rawBody).digest('hex');
  const digestBuffer = Buffer.from(digestString, "utf-8");

  if (!crypto.timingSafeEqual(digestBuffer, signatureBuffer)) {
    return false;
  }
  return true;
}

let ventana;
let datosSorteo = {}; // sorteo heredado (Flow con endpoint)
class WebhookController {
  /**
   * Webhook de Meta (modo espejo). Se reenvía al CRM ANTES del filtro por
   * número para que el CRM vea también estados y eventos de otros números
   * conectados a la misma app.
   */
  async handleIncoming(req, res) {
    if (CRM_MODE !== 'gateway') forwardWebhook(req.body); // sin await: no frena la respuesta a Meta

    const message = req.body.entry?.[0]?.changes[0]?.value?.messages?.[0];
    const recipientPhone = req.body.entry?.[0]?.changes[0]?.value?.metadata?.phone_number_id;
    // Solo responde si el mensaje es para el número de este bot
    if (recipientPhone !== process.env.BUSINESS_PHONE) {
      return res.sendStatus(200); // Ignora el mensaje
    }

    const senderInfo = req.body.entry?.[0]?.changes[0]?.value?.contacts?.[0];
    res.sendStatus(200); // Meta reintenta si se tarda; Gemini puede tardar segundos
    if (message) await this.dispatch(message, senderInfo);
  }

  /**
   * Evento del CRM (modo gateway): el CRM ya guardó el mensaje y comprobó que
   * el bot está activo. Se reconstruye el mensaje con el formato de Meta y se
   * entra por la misma lógica de siempre.
   */
  async handleCrmEvent(event) {
    if (event.event !== 'message.received' || !event.message) return;
    // Si el bot tiene BUSINESS_PHONE, solo atiende su número (el CRM ya filtra por "Atiende", esto es doble seguro).
    if (process.env.BUSINESS_PHONE && event.integration?.phoneNumberId && event.integration.phoneNumberId !== process.env.BUSINESS_PHONE) return;
    const { message, senderInfo } = toMetaMessage(event);
    await this.dispatch(message, senderInfo);
  }

  /** La lógica original de handleIncoming, sin cambios, reutilizada por los dos caminos. */
  async dispatch(message, senderInfo) {
    try {
      // v4.1: el cliente ve "escribiendo…" mientras el bot prepara la respuesta.
      inicioDeTurno(message?.from, message?.id, message?.type);
      // v4.0: todo (texto, botones, listas, carrito, comprobantes) entra por el mismo lugar; la compra de
      // cada cliente vive en su sesión (antes el carrito se guardaba en variables globales compartidas).
      await messageHandler.handleIncomingMessage(message, senderInfo, null, null, datosSorteo);
    } catch (error) {
      // v3.5.4: sin volcar el objeto completo de axios (trae la clave X-Bot-Key en los headers)
      console.error('Error procesando el mensaje:', error.message, error.response ? JSON.stringify(error.response.data) : '', error.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
      // v3.4: la falla aparece en el CRM, en el chat de este cliente, con su log.
      reportarFalla(error, { to: message?.from, waMessageId: message?.id, step: 'atender el mensaje del cliente', entrada: entradaDe(message) });
    }
  }

async handleFlow(req, res) {
    if (!privateKey) {
      throw new Error(
        'Private key is empty. Please check your env variable "PRIVATE_KEY".'
      );
    }
    
    if(!isRequestSignatureValid(req)) {
      return res.status(432).send();
    }
    let decryptedRequest = null;
    try {
      decryptedRequest = decryptRequest(req.body, privateKey, config.PASSPHRASE);
    } catch (err) {
      console.error(err);
      reportarFalla(err, { step: 'Flow con endpoint: descifrar la solicitud (PRIVATE_KEY / PASSPHRASE)', level: err?.statusCode === 421 ? 'warning' : 'error' });
      if (err instanceof FlowEndpointException) {
        return res.status(err.statusCode).send();
      }
      return res.status(500).send();
    }
    
    const { aesKeyBuffer, initialVectorBuffer, decryptedBody } = decryptedRequest;
    
    let screenResponse;
    
    try {
      if (decryptedBody.action === "data_exchange" || decryptedBody.action === "ping") {
        screenResponse = await getNextScreen(decryptedBody);
      }
      ventana = decryptedBody.screen
    if (ventana === "FINALIZAR") {
      datosSorteo["datos"] = decryptedBody.data
    }
  
      res.send(encryptResponse(screenResponse, aesKeyBuffer, initialVectorBuffer));
    } catch (error) {
      console.error("Error en handleFlow:", error);
      reportarFalla(error, { step: 'Flow con endpoint (handleFlow)' });
      res.status(500).json({ error: error.message });
    }
  };

  async handleEvent(req, res) {
    try {
      const event = req.body;
      // v4.0: con WOMPI_EVENTS_SECRET se valida que el evento lo firmó Wompi (antes cualquiera podía simular un pago).
      if (!eventoWompiValido(event)) {
        console.warn('[wompi] evento con firma inválida: se ignora');
        return res.status(401).send('Firma inválida');
      }
      res.status(200).send('Evento recibido');
      if (event && event.data && event.data.transaction) {
        await messageHandler.handleWompiEvent(event.data.transaction);
      }
      return;
    } catch (error) {
      console.error("Error procesando evento de Wompi:", error);
      reportarFalla(error, { step: 'evento de pago de Wompi' });
      if (!res.headersSent) res.status(500).send('Error procesando evento');
    }
  }

  verifyWebhook(req, res) {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === config.WEBHOOK_VERIFY_TOKEN) {
      res.status(200).send(challenge);
      console.log('Webhook verified successfully!');
    } else {
      res.sendStatus(403);
    }
  }
}

export default new WebhookController();