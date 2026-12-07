// Esempio: il bar "Caffè Aurora" risponde ai clienti in zona.
//
//   node examples/bar.mjs                          (relay pubblici: il bar compare davvero)
//   BOT_RELAY=ws://localhost:7777 node examples/bar.mjs   (prove con un relay locale)
//
// Posizione: BOT_LAT / BOT_LON (predefinita: Milano, piazza del Duomo).
import { Bot } from '../dist/index.js'

const bot = new Bot({
  dataDir: new URL('./.bar-data', import.meta.url).pathname,
  business: {
    name: 'Caffè Aurora',
    description: 'Colazioni, pranzi veloci e aperitivi. Tavoli all’aperto.',
    kind: 'bar',
    address: 'Via Esempio 12',
    hours: '7–20, chiuso lunedì',
    tags: ['colazione', 'aperitivo', 'wifi'],
  },
  location: { lat: Number(process.env.BOT_LAT ?? 45.4642), lon: Number(process.env.BOT_LON ?? 9.19) },
  radiusKm: 2,
  relays: process.env.BOT_RELAY ? [process.env.BOT_RELAY] : undefined,
  catalog: {
    title: 'Menu Caffè Aurora',
    sections: [
      {
        n: 'Caffetteria',
        items: [
          { n: 'Espresso', p: '1,20 €' },
          { n: 'Cappuccino', p: '1,60 €' },
          { n: 'Cornetto', p: '1,40 €', d: 'Vuoto, crema, marmellata o integrale al miele' },
        ],
      },
      {
        n: 'Pranzo',
        items: [
          { n: 'Panino del giorno', p: '6,00 €' },
          { n: 'Insalatona', p: '8,50 €', d: 'Chiedi le varianti del giorno' },
        ],
      },
      {
        n: 'Aperitivo',
        items: [
          { n: 'Spritz', p: '6,00 €' },
          { n: 'Analcolico della casa', p: '5,00 €' },
        ],
      },
    ],
    note: 'Prezzi IVA inclusa. Allergeni: chiedi al banco.',
  },
  quickReplies: ['Menu', 'Orari', 'Dove siete', 'Prenota un tavolo'],
  greeting: (chat) => `Ciao ${chat.name}! Sono il bot di Caffè Aurora ☕ Come posso aiutarti?`,
})

bot
  .hears(['menu', 'listino', 'prezzi'], (chat) => chat.sendCatalog())
  .hears(['orari', 'aperti', 'chiuso'], (chat) => chat.reply('Siamo aperti dalle 7 alle 20, chiusi il lunedì.'))
  .hears(['dove', 'indirizzo', 'posizione'], async (chat) => {
    await chat.reply('Via Esempio 12, di fronte alla fermata del tram. Ti mando la posizione:')
    await chat.sendLocation({ minutes: 60 })
  })
  .hears(['prenot', 'tavolo'], (chat) =>
    chat.reply('Per quante persone e a che ora?', { quick: ['2 persone', '4 persone', 'Più di 4'] }),
  )
  .hears(/\b(\d+|più di \d+) person/i, (chat, msg) =>
    chat.reply(`Perfetto, tavolo per ${msg.text.toLowerCase()} segnato. A che ora arrivate?`, { quick: false }),
  )

// Tutto il resto: qui si può collegare un gestionale, un operatore umano o un modello linguistico.
bot.on('message', async (chat, msg) => {
  if (msg.kind === 'text') {
    if (/\b\d{1,2}([:.]\d{2})?\b/.test(msg.text)) return chat.reply(`Ok, vi aspettiamo alle ${msg.text}! A presto 👋`)
    return chat.reply('Non ho capito, scegli una delle opzioni qui sotto o scrivi "menu".')
  }
  if (msg.kind === 'location') return chat.reply('Grazie! Siamo a pochi passi da te.')
  return chat.reply('Ricevuto 👍')
})

bot.on('chat', (chat) => console.log(`nuovo cliente: ${chat.name}`))
bot.on('closed', (chat) => console.log(`chat chiusa: ${chat.name}`))
bot.on('error', (e) => console.error('errore:', e))

await bot.start()
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await bot.stop()
    process.exit(0)
  })
}
