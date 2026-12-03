# ValleyTechBot v4.0 · Compras, pagos y avisos

## Cómo compra un cliente

El cliente puede entrar a la compra de cuatro formas:
- Toca **Planes y precios** y elige un plan de la lista.
- Envía el carrito con un plan del catálogo.
- Escribe, por ejemplo, "quiero el plan growth".
- Escribe "quiero comprar un bot". Como no dice cuál, el bot le muestra los planes.

Después la compra sigue estos pasos:

1. **Resumen.** El bot muestra el plan, la mensualidad y el onboarding, que se cobra una sola vez. Con eso calcula el **total del primer pago**.
2. **Datos.** El bot solo pide lo que le falta:
   - el nombre, si el perfil de WhatsApp no lo trae;
   - el nombre del negocio y de qué es;
   - la ciudad. Si el cliente la escribe junto al negocio ("Black Station, restaurante en La Loma"), no se pregunta.
3. **¿Cómo quieres pagar?**
   - 💳 **Pagar en línea:** un botón **Pagar ahora** abre Wompi (PSE, Nequi, Bancolombia o tarjeta). Cuando el pago se aprueba, el bot lo confirma al cliente y te avisa.
   - 🏦 **Transferencia:** el bot envía las cuentas de `src/config/negocio.js`, con cada número aparte para copiarlo fácil. Además te avisa para que le envíes la **Solicitud de pago** desde la app de WhatsApp Business. Cuando el cliente manda la captura, el bot le confirma que la recibió y te avisa.
4. **Recordatorios.** Si el cliente no termina, recibe hasta 2 recordatorios, uno cada `RECORDATORIO_MIN`. Si después de eso sigue sin responder, el bot te avisa con sus datos y le dice al cliente que el asesor le escribirá.

Cada movimiento queda como una fila en la hoja de pedidos, en la pestaña del día, copiada de `ORIGINAL`. Las columnas son:

| Columna | Dato |
|---|---|
| A | WhatsApp |
| B | Nombre |
| C | Compra |
| D | Celular |
| E | Negocio · ciudad |
| F | Pago |
| G | Fecha |
| H | Total |
| I | Estado |
| J | Referencia |

## Los planes
Los planes salen del CRM, por la misma ruta que usa la página web (`GET {CRM_BASE_URL}/api/public/plans`). Si cambias un precio en el CRM (**Suscripciones → Planes y precios**), el bot lo dice igual. Si el CRM no responde, el bot usa los precios de respaldo: Starter 149.000, Growth 249.000 y Pro 449.000, más el onboarding de 249.000.

Cuando un plan llega por el carrito, el bot lo reconoce en este orden:
1. `PRODUCTOS_PLANES=idDelProducto:starter,idDelProducto:growth,idDelProducto:pro`. El id es el "Identificador de contenido" de Commerce Manager. Es la forma más segura.
2. El nombre del producto en `docs/catalogo-meta-valleytech.csv`, el CSV exportado de Meta.
3. El precio, si coincide con la mensualidad o con mensualidad + onboarding.

## Plantilla para tus avisos (créala en el CRM → Plantillas)
Meta solo deja enviar texto libre a tu WhatsApp si tú le escribiste al número de ValleyTech en las últimas 24 h. Para que el aviso llegue siempre, crea esta plantilla:

- **Nombre:** `aviso_compra_valleytech`
- **Categoría:** Utilidad
- **Idioma:** Español (Colombia), `es_CO`
- **Cuerpo:**

```
Nuevo movimiento en ValleyTech: {{1}}
Cliente: {{2}}
WhatsApp: {{3}}
Negocio: {{4}}
Compra: {{5}}
Qué hacer: {{6}}
```

- **Ejemplos para Meta:**

| Variable | Ejemplo |
|---|---|
| {{1}} | Pagará por TRANSFERENCIA |
| {{2}} | Daniel Pérez |
| {{3}} | +573001234567 |
| {{4}} | Black Station, restaurante · La Loma |
| {{5}} | Plan Growth · $498.000 |
| {{6}} | Envíale la Solicitud de pago desde la app de WhatsApp Business |

Cuando Meta la apruebe, pon `PLANTILLA_AVISO=aviso_compra_valleytech` en Railway. Mientras tanto, el aviso sale como texto. Si el texto no se puede entregar, la falla aparece en el CRM.

## Variables nuevas (Railway)
| Variable | Valor |
|---|---|
| `NOTIFY_NUMBERS` | `573161763710`. A quién avisar; para varios números, sepáralos con comas. |
| `PLANTILLA_AVISO` | Vacía hasta que Meta apruebe la plantilla. |
| `PLANTILLA_AVISO_IDIOMA` | `es_CO` |
| `RECORDATORIO_MIN` / `RECORDATORIO_MAX` | `10` / `2` |
| `WOMPI_EVENTS_SECRET` | "Secreto de eventos" de Wompi (Desarrolladores → Secretos). Valida que el aviso de pago lo envió Wompi. |
| `WOMPI_INTEGRITY_SECRET` | Recomendada. Ver la nota de abajo. |
| `SPREADSHEETID_PEDIDOS` | Si no la pones, se usa la hoja de pedidos que ya tenías. |
| `PRODUCTOS_PLANES` | Opcional. Ver "Los planes". |
| `COBRAR_ONBOARDING` | `true`. Con `false`, el primer pago es solo la mensualidad. |
| `MEMORIA_IA` / `MEMORIA_HORAS` | `true` / `12` |
| `SITE_URL` | `https://valleytech.up.railway.app` |

### ¿Cómo sabe el bot que el cliente pagó?
Wompi envía los avisos de pago (eventos) a **una sola URL** por cuenta. Si esa URL es la del CRM (por las suscripciones de la página), los avisos no le llegan al bot. Hay dos caminos:

- **Recomendado: `WOMPI_INTEGRITY_SECRET`** ("Secreto de integridad" de Wompi).
  - El botón **Pagar ahora** usa el Web Checkout con nuestra referencia (`VT-…`).
  - El bot consulta el pago él mismo durante unos 2 horas, así que no depende de la URL de eventos.
- **Sin esa variable:** el bot usa el link de pago como antes. Entonces la URL de eventos de Wompi debe apuntar a `https://<tu-bot>/wompi`.
