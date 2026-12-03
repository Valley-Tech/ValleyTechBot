import sendToWhatsApp from "../services/httpRequest/sendToWhatsApp.js";

class WhatsAppService {
  async sendMessage(to, body, messageId) {
    // v3.5.4: nunca enviar un texto vacío (el CRM y Meta lo rechazan con 400)
    if (typeof body !== 'string' || !body.trim()) {
      console.warn(`[whatsapp] ${to}: texto vacío, no se envía`);
      return null;
    }
    const data = {
      messaging_product: 'whatsapp',
      to,
      text: { body },
    };

    return sendToWhatsApp(data);
  }

  async sendInteractiveButtons(to, bodyText, buttons) {
    const data = {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: "button",
        body: { text: bodyText },
        action: {
          buttons: buttons,
        },
      },
    };

    return sendToWhatsApp(data);
  }

  async sendMenu(to, template) {
    try {
      const data = {
        recipient_type: 'individual',
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: template
      };
  
    await sendToWhatsApp(data);
    } catch (error) {
      console.log("Error: ", error);
    }
  }
  
  async sendUrl(to, action) {
    const data = {
      recipient_type: 'individual',
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: "flow",
        header: {
          type: "text",
          text: "SORTEO CHATBOT 🏆"
        },
        body: { 
          text: "Haz clic en el botón 👇 para participar" 
        },
        action
      },
    };

    await sendToWhatsApp(data);
  }

  async sendMediaMessage(to, type, mediaUrl, caption) {
    const mediaObject = {};

    switch (type) {
      case 'image':
        mediaObject.image = { link: mediaUrl, caption: caption };
        break;
      case 'audio':
        mediaObject.audio = { link: mediaUrl };
        break;
      case 'video':
        mediaObject.video = { link: mediaUrl, caption: caption };
        break;
      case 'document':
        mediaObject.document = { link: mediaUrl, caption: caption, filename: 'chatbot.pdf' };
        break;
      default:
        throw new Error('Not Supported Media Type');
    }

    const data = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: type,
      ...mediaObject,
    };

    await sendToWhatsApp(data);
  }

  /** v4.0: botón que abre un enlace (el link de pago de Wompi: "Pagar ahora"). */
  async sendCtaUrl(to, { body, buttonText, url, header = null, footer = null }) {
    const interactive = {
      type: 'cta_url',
      body: { text: String(body).slice(0, 1024) },
      action: { name: 'cta_url', parameters: { display_text: String(buttonText).slice(0, 20), url } },
    };
    if (header) interactive.header = { type: 'text', text: String(header).slice(0, 60) };
    if (footer) interactive.footer = { text: String(footer).slice(0, 60) };
    return sendToWhatsApp({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive', interactive });
  }

  /** v4.0: lista (hasta 10 filas): los planes con su precio. */
  async sendListMessage(to, { header = null, body, footer = null, button, sections }) {
    const interactive = { type: 'list', body: { text: String(body).slice(0, 1024) }, action: { button: String(button).slice(0, 20), sections } };
    if (header) interactive.header = { type: 'text', text: String(header).slice(0, 60) };
    if (footer) interactive.footer = { text: String(footer).slice(0, 60) };
    return sendToWhatsApp({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive', interactive });
  }

  /** v4.0: plantilla aprobada (el aviso a tu WhatsApp personal fuera de la ventana de 24 h). */
  async sendTemplate(to, { name, language = 'es_CO', components = [] }) {
    return sendToWhatsApp({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name, language: { code: language }, components } });
  }

  async markAsRead(messageId) {
    const data = {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    };

    await sendToWhatsApp(data);
  }

  async sendContactMessage(to, contact) {
    const data = {
      messaging_product: 'whatsapp',
      to,
      type: 'contacts',
      contacts: [contact],
    };

    await sendToWhatsApp(data);
  }

  async sendLocationMessage(to, latitude, longitude, name, address) {
    const data = {
      messaging_product: 'whatsapp',
      to,
      type: 'location',
      location: {
        latitude: latitude,
        longitude: longitude,
        name: name,
        address: address
      }
    };
    
    await sendToWhatsApp(data);
  }


}

export default new WhatsAppService();