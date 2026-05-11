require('dotenv').config();
const express = require('express');
const axios = require('axios');
const xmlrpc = require('xmlrpc');

const app = express();
app.use(express.json());

const { WHATSAPP_TOKEN, VERIFY_TOKEN, PHONE_NUMBER_ID,
        ODOO_URL, ODOO_DB, ODOO_USERNAME, ODOO_API_KEY } = process.env;

const sessions = {};

// Enviar mensaje de WhatsApp
async function sendMessage(to, text) {
  try {
    await axios.post(
      `https://graph.facebook.com/v19.0/${PHONE_NUMBER_ID}/messages`,
      { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } },
      { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } }
    );
  } catch (err) {
    console.error('Error enviando mensaje:', err.response?.data || err.message);
  }
}

// Crear lead en Odoo
async function createOdooLead(leadData) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(ODOO_URL);
    const opts = { host: urlObj.hostname, port: 443, path: '/xmlrpc/2/common' };
    const common = xmlrpc.createSecureClient(opts);

    common.methodCall('authenticate', [ODOO_DB, ODOO_USERNAME, ODOO_API_KEY, {}], (err, uid) => {
      if (err || !uid) return reject(err || 'Error de autenticación en Odoo');

      const models = xmlrpc.createSecureClient({ ...opts, path: '/xmlrpc/2/object' });
      models.methodCall('execute_kw', [
        ODOO_DB, uid, ODOO_API_KEY, 'crm.lead', 'create',
        [{
          name: `WhatsApp - ${leadData.name}`,
          contact_name: leadData.name,
          email_from: leadData.email,
          phone: leadData.phone,
          description: `Contacto vía WhatsApp Bot\nFecha preferida: ${leadData.date}\nTeléfono WhatsApp: ${leadData.waPhone}`
        }]
      ], (err, result) => {
        if (err) return reject(err);
        resolve(result);
      });
    });
  });
}

// Lógica del bot
async function handleMessage(from, text) {
  const msg = text.trim().toLowerCase();
  if (!sessions[from]) sessions[from] = { step: 'inicio' };
  const session = sessions[from];

  if (session.step === 'inicio') {
    session.step = 'cliente_o_no';
    return sendMessage(from, '👋 ¡Hola! Soy el asistente virtual de *Exoneris Abogados*.\n\n¿Eres cliente nuestro?\n\nResponde *SÍ* o *NO*');
  }

  if (session.step === 'cliente_o_no') {
    if (msg.includes('si') || msg.includes('sí')) {
      session.step = 'cliente_nombre';
      return sendMessage(from, '¿Cuál es tu nombre completo para buscar tu expediente?');
    } else if (msg.includes('no')) {
      session.step = 'nuevo_nombre';
      return sendMessage(from, 'Perfecto, estaremos encantados de atenderte 😊\n\n¿Cuál es tu nombre completo?');
    } else {
      return sendMessage(from, 'Por favor responde *SÍ* o *NO* 🙏');
    }
  }

  // Cliente existente
  if (session.step === 'cliente_nombre') {
    await sendMessage(from, `Gracias, *${text}* 📋\n\nUn abogado revisará el estado de tu expediente y se pondrá en contacto contigo a la brevedad.\n\n¡Hasta pronto! 👋`);
    delete sessions[from];
    return;
  }

  // Nuevo cliente
  if (session.step === 'nuevo_nombre') {
    session.data = { name: text, waPhone: from };
    session.step = 'nuevo_email';
    return sendMessage(from, `Encantado, *${text}* 😊\n\n¿Cuál es tu correo electrónico?`);
  }

  if (session.step === 'nuevo_email') {
    session.data.email = text;
    session.step = 'nuevo_telefono';
    return sendMessage(from, '¿Cuál es tu número de teléfono de contacto?');
  }

  if (session.step === 'nuevo_telefono') {
    session.data.phone = text;
    session.step = 'nuevo_fecha';
    return sendMessage(from, '¿Tienes alguna fecha preferida para una primera consulta?\n\nIndica una fecha o escribe *sin preferencia*');
  }

  if (session.step === 'nuevo_fecha') {
    session.data.date = text;
    await sendMessage(from, '⏳ Registrando tu solicitud, un momento...');
    try {
      await createOdooLead(session.data);
      await sendMessage(from, `✅ ¡Todo listo, *${session.data.name}*!\n\nHemos registrado tu consulta. Un abogado de *Exoneris* se pondrá en contacto contigo pronto.\n\n¡Muchas gracias! 🙏`);
    } catch (err) {
      console.error('Error Odoo:', err);
      await sendMessage(from, `✅ ¡Gracias, *${session.data.name}*!\n\nHemos recibido tu solicitud. Un abogado te contactará pronto 🙏`);
    }
    delete sessions[from];
  }
}

// Verificación del webhook (Meta lo requiere)
app.get('/webhook', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Webhook verificado');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// Recibir mensajes entrantes
app.post('/webhook', async (req, res) => {
  res.sendStatus(200);
  try {
    const message = req.body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!message?.text?.body) return;
    await handleMessage(message.from, message.text.body);
  } catch (err) {
    console.error('Error en webhook:', err);
  }
});

app.get('/', (req, res) => res.send('Bot Exoneris funcionando ✅'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Bot corriendo en puerto ${PORT}`));