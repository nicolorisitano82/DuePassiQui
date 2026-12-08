// Esempio: la "Pizzeria Fornoverde" saluta con la promozione del giorno (immagine), manda il menu
// in PDF e prende ordini da asporto con una piccola conversazione guidata.
//
//   node examples/pizzeria.mjs
//
// Prove in locale (nessun dato sui server pubblici):
//   docker run -d --rm --name dpq-relay -p 7777:8080 scsibug/nostr-rs-relay:0.8.13
//   node scripts/dev-blossom.mjs
//   BOT_RELAY=ws://localhost:7777 BOT_BLOSSOM=http://localhost:3300 node examples/pizzeria.mjs
import { Bot } from '../dist/index.js'

const asset = (f) => new URL(`./assets/${f}`, import.meta.url).pathname

const PIZZE = { margherita: 7, marinara: 6, diavola: 8.5, capricciosa: 9.5, fornoverde: 11, 'bufala e datterini': 12 }
const euro = (n) => `${n.toFixed(2).replace('.', ',')} €`

const bot = new Bot({
  dataDir: new URL('./.pizzeria-data', import.meta.url).pathname,
  business: {
    name: 'Pizzeria Fornoverde',
    description: 'Pizza al forno a legna, impasto a 48 ore. Anche da asporto.',
    kind: 'food',
    address: 'Via del Forno 3',
    hours: '18:30–23, chiuso martedì',
    tags: ['pizza', 'asporto', 'senza glutine'],
  },
  location: { lat: Number(process.env.BOT_LAT ?? 45.4655), lon: Number(process.env.BOT_LON ?? 9.1885) },
  radiusKm: 5,
  relays: process.env.BOT_RELAY ? [process.env.BOT_RELAY] : undefined,
  blossom: process.env.BOT_BLOSSOM ? [process.env.BOT_BLOSSOM] : undefined,
  // Il menu come PDF (si apre nel telefono del cliente); potrebbe essere anche un'immagine.
  menuFile: asset('menu.pdf'),
  quickReplies: ['Menu', 'Ordina da asporto', 'Orari', 'Dove siete'],
  // Offerta lampo: in evidenza in "Attività in zona" e notificata a chi segue la pizzeria.
  offer: { text: 'Margherita da asporto a 5 €', until: todayAt(15, 0) },
  appUrl: process.env.BOT_APP_URL, // per le prove in locale: http://localhost:5173/
  // Saluto con immagine promozionale prima del testo.
  greeting: (chat) => ({
    image: asset('promo.jpg'),
    text: `Ciao ${chat.name}! 🍕 Benvenuto da Fornoverde. Questa settimana: 2×1 sulle margherite da asporto. Cosa ti preparo?`,
  }),
})

// Ordini in corso: cliente → { step, items }.
const orders = new Map()

bot
  .hears(['menu', 'listino', 'prezzi'], async (chat) => {
    await chat.sendMenu()
    await chat.reply('Ecco il menu. Vuoi ordinare da asporto?', { quick: ['Ordina da asporto', 'Orari'] })
  })
  .hears(['orari', 'aperti', 'chiuso'], (chat) => chat.reply('Siamo aperti dalle 18:30 alle 23, chiusi il martedì.'))
  .hears(['dove', 'indirizzo'], async (chat) => {
    await chat.reply('Via del Forno 3. Ti mando la posizione:')
    await chat.sendLocation({ minutes: 120 })
  })
  .hears(['ordina', 'asporto', 'ordine'], (chat) => {
    orders.set(chat.pubkey, { step: 'items', items: [] })
    return chat.reply('Perfetto! Quale pizza? Una alla volta, poi tocca "Fatto".', { quick: ['Margherita', 'Diavola', 'Capricciosa', 'Fornoverde', 'Fatto'] })
  })

bot.on('message', async (chat, msg) => {
  if (msg.kind !== 'text') return chat.reply('Ricevuto 👍')
  const order = orders.get(chat.pubkey)
  const text = msg.text.trim().toLowerCase()

  if (order?.step === 'items') {
    if (text === 'fatto') {
      if (!order.items.length) return chat.reply('Non hai ancora scelto niente. Quale pizza?')
      order.step = 'time'
      return chat.reply('A che ora passi a ritirare?', { quick: ['19:00', '19:30', '20:00', '20:30'] })
    }
    const pizza = Object.keys(PIZZE).find((p) => text.includes(p))
    if (!pizza) return chat.reply('Non la trovo nel menu. Scegline una o tocca "Fatto".')
    order.items.push(pizza)
    const conto = order.items.reduce((s, p) => s + PIZZE[p], 0)
    return chat.reply(`Aggiunta: ${pizza} (totale ${euro(conto)}). Altro?`, { quick: ['Margherita', 'Diavola', 'Fornoverde', 'Fatto'] })
  }

  if (order?.step === 'time') {
    if (!/^\d{1,2}[:.]\d{2}$/.test(text)) return chat.reply('Scrivi l’ora così: 20:15')
    orders.delete(chat.pubkey)
    const margherite = order.items.filter((p) => p === 'margherita').length
    const conto = order.items.reduce((s, p) => s + PIZZE[p], 0) - Math.floor(margherite / 2) * PIZZE.margherita
    console.log(`ORDINE da ${chat.name}: ${order.items.join(', ')} alle ${text} — ${euro(conto)}`)
    return chat.reply(`Ordine confermato: ${order.items.join(', ')}. Pronto alle ${text}, totale ${euro(conto)}. A dopo! 👋`)
  }

  return chat.reply('Posso mandarti il menu, prendere un ordine da asporto o dirti gli orari.')
})

bot.on('chat', (chat) => console.log(`nuovo cliente: ${chat.name}`))
bot.on('closed', (chat) => orders.delete(chat.pubkey))
bot.on('error', (e) => console.error('errore:', e))

await bot.start()
// Il link (e il QR in qr.svg) apre la chat anche da lontano: da stampare per tavoli e vetrina.
console.log(`QR per i tavoli: ${bot.link()}`)

// Alle 18 parte l'happy hour: cambia l'offerta, chi segue la pizzeria ed è in zona riceve un avviso.
const at18 = todayAt(18, 0) - Date.now()
if (at18 > 0) setTimeout(() => bot.setOffer('Happy hour: birra + pizza 10 €', todayAt(20, 0)), at18)
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await bot.stop()
    process.exit(0)
  })
}

/** Oggi alle hh:mm; se è già passato, domani. */
function todayAt(h, m) {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
  return d.getTime()
}
