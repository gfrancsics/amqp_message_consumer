const express = require('express');
const amqp = require('amqplib');
const mongoose = require('mongoose');
const result = require('dotenv').config();
const { sendNotificationEmail } = require('./services/mailsenderService');
const { ErrorClassificationService } = require('./services/errorClassificationService');

const app = express();


if (result.error) {
    console.error("❌ Hiba az .env fájl beolvasásakor:", result.error);
} else {
    console.log("✅ .env fájl sikeresen beolvasva.");
    // Csak ellenőrzésképpen, ne a titkos kulcsokat logold ki:
    console.log("Regisztrált EMAIL_USER:", process.env.EMAIL_USER ? "IGEN" : "NEM");
}

const PORT = 3400;
// const CLOUDAMQP_URL = 'amqps://vpwdmwwi:5WAHg6cVzwB0duCEeznFHl_W0eqfyF27@cow.rmq2.cloudamqp.com/vpwdmwwi';
const CLOUDAMQP_URL = process.env.CLOUDAMQP_URL;
const EXCHANGE_NAME = 'email';
const QUEUE_NAME = 'hibajelentesek_sora';
// const MONGO_URI = 'mongodb+srv://francsicsg_db_user:f0UBM8gnByvvfdax@cluster0.pnxpsjr.mongodb.net/contact?appName=Cluster0';
const MONGO_URI = process.env.MONGO_URI;

mongoose.connect(MONGO_URI)
    .then(() => console.log("🍃 MongoDB kapcsolat kész."))
    .catch(err => console.error("❌ MongoDB hiba:", err));

const ContactSchema = new mongoose.Schema({
    id: String,
    topic: String,
    status: {
        type: String,
        default: 'uj'
    },
    firstName: String,
    lastName: String,
    email: String,
    phone: String,
    subject: String,
    message: String,
    urgent: Boolean,
    timestamp: { type: Date, default: Date.now },
    category: { type: String, default: null },
    classifiedAt: { type: Date, default: null },
    classificationSource: { type: String, default: null }
});
const Contact = mongoose.model('Contact', ContactSchema);

const classifier = new ErrorClassificationService();

// --- RABBITMQ CONSUMER LOGIKA ---
let isConsuming = false;

async function startConsumer() {
    if (isConsuming) return; // Ne indítsuk el többször

    try {
        const connection = await amqp.connect(CLOUDAMQP_URL);
        const channel = await connection.createChannel();

        // Struktúra biztosítása
        await channel.assertExchange(EXCHANGE_NAME, 'fanout', { durable: true });
        await channel.assertQueue(QUEUE_NAME, { durable: true, autoDelete: false });
        await channel.bindQueue(QUEUE_NAME, EXCHANGE_NAME, '');

        console.log("📥 RabbitMQ figyelés elindult...");
        isConsuming = true;

        channel.consume(QUEUE_NAME, async (msg) => {
            if (msg !== null) {
                try {
                    const data = JSON.parse(msg.content.toString());

                    const ujContact = new Contact(data);
                    await ujContact.save();

                    console.log("✅ Mentve a DB-be:", data.topic);
                    channel.ack(msg);
                } catch (err) {
                    console.error("❌ Feldolgozási hiba:", err.message);
                    // Hiba esetén nem ack-olunk, így az üzenet a sorban marad
                }
            }
        }, { noAck: false });

        connection.on("close", () => { isConsuming = false; });

    } catch (error) {
        console.error("❌ RabbitMQ hiba a Consumerben:", error.message);
        isConsuming = false;
    }
}

async function sendMail(res) {
    try {
        // 1. Lekérdezzük a MongoDB-ből azokat a hibákat, amik:
        // topic: 'activkom' ÉS status: 'új'
        const hibaLista = await Contact.find({
            topic: 'activcom',
            $or: [
                { status: 'uj' },
                { status: { $exists: false } } // Megtalálja a régi rekordokat is
            ]
        });

        if (hibaLista.length === 0) {
            return res.status(200).json({ message: "Nincs küldendő új Activcom hiba." });
        }

        // 2. Végig megyünk a listán és egyenként küldjük
        let sikeresKuldések = 0;
        for (const hiba of hibaLista) {
            const siker = await sendNotificationEmail(hiba);

            if (siker) {
                // Csak akkor állítjuk át a státuszt, ha az email tényleg elment
                hiba.status = 'elkuldott';
                await hiba.save();
                sikeresKuldések++;
            }
        }
        res.status(200).send(`Folyamat kész. Talált hibák: ${hibaLista.length}, Sikeresen elküldve: ${sikeresKuldések}`);

    } catch (error) {
        console.error("Hiba a /send endpointon:", error);
        res.status(500).send("Szerverhiba történt.");
    }
}

// Middleware a token ellenőrzéséhez
const authenticate = (req, res, next) => {
    const userToken = req.headers['x-api-key']; // Itt várjuk a tokent
    const secretToken = process.env.API_SECRET_TOKEN;

    if (!userToken || userToken !== secretToken) {
        console.warn(`🚫 Illetéktelen hozzáférési kísérlet! IP: ${req.ip}`);
        return res.status(401).json({ error: 'Unauthorized: Hibás vagy hiányzó API token!' });
    }
    next(); // Ha minden oké, mehet tovább a kérés a végponthoz
};

// --- EXPRESS VÉGPONTOK ---

// Manuális vagy automatikus trigger
app.get('/trigger', authenticate, async (req, res) => {
    await startConsumer();
    res.status(200).send("A feldolgozó felébresztve, a sor ellenőrzése zajlik.");
});

// Új endpoint: GET /send
app.get('/send', authenticate, async (req, res) => {
    await sendMail(res);
});

// Új endpoint: GET /analyse - nem klasszifikált hibák Gemini-vel történő besorolása
app.get('/analyse', authenticate, async (req, res) => {
    try {
        // 1. Keressük azokat a rekordokat, akiknek még nincs kategóriája
        // (hiányzó mező, null, vagy üres string is számít klasszifikálatlannak)
        const unclassified = await Contact.find({
            $or: [
                { category: { $exists: false } },
                { category: null },
                { category: '' },
                { classificationSource: 'error' }
            ]
        }).sort({ timestamp: 1 });

        if (unclassified.length === 0) {
            return res.status(200).json({
                message: 'Minden hiba már klasszifikálva van.',
                processed: 0,
                results: []
            });
        }

        // 2. Klasszifikáljuk őket egy-egyet
        const results = await classifier.classifyUnclassified(unclassified);

        res.status(200).json({
            message: `${results.length} hiba sikeresen klasszifikálva.`,
            processed: results.length,
            results: results
        });

    } catch (error) {
        console.error('Hiba a /analyse endpointon:', error);
        res.status(500).json({ error: 'Szerverhiba történt a klasszifikáció során.' });
    }
});

// Health check a Render számára
app.get('/health', (req, res) => {
    res.status(200).json({ status: "ok", consuming: isConsuming });
});

app.listen(PORT, () => {
    console.log(`🚀 Consumer Web Service fut a ${PORT} porton.`);
    // Induláskor is ránézünk a sorra
    startConsumer();
});