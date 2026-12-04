/**
 * Città per la modalità viaggio: nome e centro (coordinate pubbliche, approssimate).
 * L'annuncio di viaggio porta solo la zona della città (cella geohash a 5 caratteri, ~5 km).
 */
export type City = { id: string; name: string; lat: number; lon: number }

export const CITIES: City[] = [
  ['milano', 'Milano', 45.4642, 9.19], ['roma', 'Roma', 41.9028, 12.4964], ['napoli', 'Napoli', 40.8518, 14.2681],
  ['torino', 'Torino', 45.0703, 7.6869], ['bologna', 'Bologna', 44.4949, 11.3426], ['firenze', 'Firenze', 43.7696, 11.2558],
  ['genova', 'Genova', 44.4056, 8.9463], ['palermo', 'Palermo', 38.1157, 13.3615], ['bari', 'Bari', 41.1171, 16.8719],
  ['venezia', 'Venezia', 45.4408, 12.3155], ['padova', 'Padova', 45.4064, 11.8768], ['verona', 'Verona', 45.4384, 10.9916],
  ['catania', 'Catania', 37.5079, 15.083], ['pisa', 'Pisa', 43.7228, 10.4017], ['trieste', 'Trieste', 45.6495, 13.7768],
  ['cagliari', 'Cagliari', 39.2238, 9.1217], ['perugia', 'Perugia', 43.1107, 12.3908], ['trento', 'Trento', 46.0748, 11.1217],
  ['lecce', 'Lecce', 40.3515, 18.175], ['parma', 'Parma', 44.8015, 10.3279], ['siena', 'Siena', 43.3188, 11.3308],
  ['bergamo', 'Bergamo', 45.6983, 9.6773], ['brescia', 'Brescia', 45.5416, 10.2118], ['rimini', 'Rimini', 44.0678, 12.5695],
  ['messina', 'Messina', 38.1938, 15.554], ['parigi', 'Parigi', 48.8566, 2.3522], ['londra', 'Londra', 51.5072, -0.1276],
  ['berlino', 'Berlino', 52.52, 13.405], ['madrid', 'Madrid', 40.4168, -3.7038], ['barcellona', 'Barcellona', 41.3874, 2.1686],
  ['amsterdam', 'Amsterdam', 52.3676, 4.9041], ['lisbona', 'Lisbona', 38.7223, -9.1393], ['vienna', 'Vienna', 48.2082, 16.3738],
  ['praga', 'Praga', 50.0755, 14.4378], ['monaco', 'Monaco di Baviera', 48.1351, 11.582], ['bruxelles', 'Bruxelles', 50.8503, 4.3517],
  ['atene', 'Atene', 37.9838, 23.7275], ['dublino', 'Dublino', 53.3498, -6.2603], ['zurigo', 'Zurigo', 47.3769, 8.5417],
].map(([id, name, lat, lon]) => ({ id: id as string, name: name as string, lat: lat as number, lon: lon as number }))

export const cityById = (id: string) => CITIES.find((c) => c.id === id)
