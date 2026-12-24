import type { DemoItem } from './content.ts'

/** Title and text, then the title and text that AI made of it. */
type Past = [string, string, string?, string?]

/** Short news of the past two weeks, so that lists, search and statistics have something to work with. */
const past: Record<string, Past[]> = {
  'hafenpost.example': [
    [
      'The market hall reopens with half the stalls and twice the seats',
      'The repairs took three years. Fishmongers and bakers are back, the car park is not.',
    ],
    [
      'City counts its trees and finds 12,000 more than expected',
      'Most of them stand in back yards. The list is public and shows the kind and age of every tree.',
    ],
    [
      'Harbour cranes learn to share one power line',
      'They now take turns lifting. That saves the port a second connection worth four million euros.',
    ],
    [
      'Night buses run every twenty minutes from January',
      'Four lines are cut in return. Drivers had asked for the change for two years.',
    ],
    [
      'A school swaps homework for an extra hour',
      'After one year the marks are the same and fewer pupils drop out. Two more schools will follow.',
    ],
    [
      'Old tram depot becomes a swimming pool',
      'The rails stay in the floor. The first swimmers are expected in autumn.',
    ],
    [
      'Bridge closed for a weekend, neighbours hold a dinner on it',
      'Four hundred people came. The city now wants to close the bridge twice a year.',
    ],
    [
      'The last lamp lighter hands over his ladder',
      'The 214 gas lamps in the old town keep their light but get electric starters.',
    ],
  ],
  'meridian.example': [
    [
      'Why three capitals are moving their ministries out of town',
      'Rents are only half of the reason. The other half is a map of who applies for government jobs.',
    ],
    [
      'The strait where ships wait eleven days',
      'Low water and a broken lock have turned a shortcut into the longest queue at sea.',
    ],
    [
      'Border villages keep two clocks and one bakery',
      'Six villages live across a time zone. They have found rules that no ministry wrote down.',
    ],
    [
      'Island state sells its internet ending for 80 million a year',
      'The money pays for schools. The contract runs until 2031 and has no plan for what comes after.',
    ],
    [
      'Elections by post reach a record in nine countries',
      'Counting takes longer, but complaints have gone down. Two countries want to go back anyway.',
    ],
    [
      'A desert town grows wheat with fog',
      'Nets on the hills catch 9,000 litres on a good morning. It is enough for eleven fields.',
    ],
    [
      'The road that took forty years to agree on',
      'It is 31 kilometres long, crosses one river and needed the consent of four governments.',
    ],
    [
      'Fishing fleets agree to stay in port in April',
      'Seven countries sign, two watch. Researchers expect the first effect in three years.',
    ],
  ],
  'nikko.example': [
    [
      '銭湯、夜はコワーキングスペースに',
      '東京の銭湯が閉店後の脱衣所を貸し出す。利用料は一晩八百円。',
      'Bathhouses rent out their changing rooms as offices at night',
      'A night at a desk in Tokyo costs 800 yen. Owners pay a third of their gas bill with it.',
    ],
    [
      '紙の時刻表、最後の一冊',
      '地方の鉄道会社が印刷をやめる。愛好家は列を作った。',
      'The last printed timetable sells out in an hour',
      'A regional railway stops printing. Fans queued before sunrise for the final issue.',
    ],
    [
      '猫の駅長、三代目が就任',
      '乗客は一年で二割増えた。',
      'A small station gets its third cat as station master',
      'Passengers went up by a fifth in the year of the second one.',
    ],
    [
      '豆腐店、廃業を前に製法を公開',
      '後継者のいない店主が動画で手順を残す。',
      'Tofu maker without an heir publishes his recipe',
      'Forty short videos show every step. Three people have already opened shops with them.',
    ],
    [
      '台風に強い屋根、伝統工法を再評価',
      '古い瓦の葺き方が実験で新工法を上回った。',
      'Old way of laying roof tiles beats the new one in storm tests',
      'The tiles may move a little instead of breaking. Insurers are now interested.',
    ],
    [
      '通学路の横断歩道が光る',
      '夜間の事故が半分に減った。',
      'Glowing crossings halve accidents on the way to school',
      'The paint stores daylight and needs no power. Twelve more towns have ordered it.',
    ],
    [
      '小さな島に書店が戻る',
      '住民三百人が出資した。',
      'A small island gets its bookshop back',
      'All 300 residents put money in. It opens three days a week, when the ferry comes.',
    ],
  ],
  'tagwerk.example': [
    [
      'Handwerker bilden jetzt gemeinsam aus',
      'Vier Betriebe teilen sich zwölf Lehrlinge. Jeder lernt, was der andere nicht kann.',
      'Four workshops share twelve apprentices',
      'None of them could train alone. The apprentices change shops every three months.',
    ],
    [
      'Warum Sanierungen selten so teuer werden wie befürchtet',
      'Eine Auswertung von 900 Häusern zeigt, wo das Geld wirklich hingeht.',
      'Renovations rarely cost as much as owners fear',
      'A look at 900 houses shows that scaffolding, not insulation, eats the budget.',
    ],
    [
      'Genossenschaft kauft das eigene Dorfgasthaus',
      'Hundertvierzig Mitglieder, ein Koch, keine Pacht.',
      'Village buys its own inn',
      '140 members paid 500 euros each. The cook was already there.',
    ],
    [
      'Die Rückkehr des Lastenrads im Großhandel',
      'Lieferungen in der Innenstadt sind schneller als mit dem Transporter.',
      'Wholesalers go back to cargo bikes',
      'In the city centre they are faster than vans, mostly because they can stop anywhere.',
    ],
    [
      'Baustellen melden sich selbst',
      'Sensoren zeigen, wo wirklich gearbeitet wird.',
      'Building sites now report whether anyone is working',
      'Sensors showed that a third of the closed lanes were empty. Two were reopened within a week.',
    ],
    [
      'Ein Stuhl, der fünfzig Jahre hält',
      'Die Firma nimmt jeden zurück und repariert ihn.',
      'The chair that is made to last fifty years',
      'The maker takes every one back and repairs it. The first are now 22 years old.',
    ],
    [
      'Ziegel aus Abbruch sparen die Hälfte',
      'Noch fehlt eine Norm.',
      'Bricks from old houses halve the footprint of new ones',
      'They pass every test. What is missing is a standard that lets builders use them.',
    ],
  ],
  'ledger.example': [
    [
      'Container prices fall below their level of last spring',
      'There are now more ships than goods. Two lines have started to slow down on purpose.',
    ],
    [
      'A bank without branches opens one',
      'It has four chairs and no counter. Customers over sixty had asked for it.',
    ],
    [
      'The quiet boom in repair insurance',
      'Seven in ten buyers never use it. The other three keep whole workshops alive.',
    ],
    [
      'Cotton is cheap, so why are shirts not?',
      'Rent, returns and advertising take four fifths of the price. The cloth is the smallest part.',
    ],
    [
      'Pension funds discover small water utilities',
      'The returns are low and steady. Mayors are pleased and worried at the same time.',
    ],
    [
      'Four-day week: what 61 companies did afterwards',
      'Most kept it, but changed which day is free. Eight went back within a year.',
    ],
    [
      'Cocoa harvest is better than feared',
      'Prices fell by six percent in two days. It will take until summer to reach the shops.',
    ],
    [
      'Why airlines like your seat choice more than your ticket',
      'Extras bring in a third of the profit on short routes.',
    ],
  ],
  'kernelweekly.example': [
    [
      'The scheduler patch that nobody wanted to review',
      'It is 4,000 lines long and makes builds nine percent faster. A look at how it got in anyway.',
    ],
    [
      'Old laptops get another three years of updates',
      'The long-term branch is extended after two companies offered to pay for testing.',
    ],
    [
      'Suspend and resume, explained with a kettle',
      'Why your machine sometimes wakes up hot, and the one setting that helps.',
    ],
    [
      'Seven small tools that replaced a big one',
      'A reader rebuilt their backup with programs that each do one thing. The script fits on a page.',
    ],
    [
      'A driver written in a weekend, maintained for nine years',
      'Its author hands it over and writes down what they would do differently.',
    ],
    [
      'What a filesystem check really checks',
      'And what it quietly assumes. With three experiments you can repeat at home.',
    ],
    [
      'The desktop that starts in 1.8 seconds',
      'No new hardware, just fewer things. Here is the list of what was removed.',
    ],
    [
      'Sound on Linux is boring now, and that is good',
      'Ten years after the last big change, the bug list is shorter than ever.',
    ],
  ],
  'cluster-notes.example': [
    [
      'Three dashboards are enough',
      'We deleted 41. Nobody complained, and the night shift finds problems faster.',
    ],
    [
      'How we cut our cloud bill by turning things off',
      'Test systems now sleep at night. That was 38 percent.',
    ],
    [
      'Writing an incident report people read to the end',
      'One page, no names, one question at the top. An example is included.',
    ],
    [
      'Database upgrades without a night shift',
      'Two copies, one switch and a way back. The switch took eleven seconds.',
    ],
    [
      'Alerts that call you should be rare and right',
      'We went from 60 a week to 4. These are the rules we kept.',
    ],
    [
      'The case for boring deployments',
      'Small, often and always the same way. What we gave up to get there.',
    ],
  ],
  'patchwork.example': [
    [
      'Router maker closes a hole that was open for six years',
      'Eleven models get an update. Three older ones do not and should be replaced.',
    ],
    [
      'Browser update stops sites from reading the clipboard',
      'Pages now have to ask. Some online editors need a change to keep working.',
    ],
    [
      'Two-factor codes by text message are on their way out',
      'Three large banks switch to passkeys by summer. What customers have to do.',
    ],
    [
      'Library with 40 million downloads changes hands',
      'The new owner is known and has published a plan. Pin your versions anyway.',
    ],
    [
      'A week of updates for office printers',
      'The flaw lets anyone on the network read the last printed page.',
    ],
    [
      'Company finds an intruder by its electricity bill',
      'The attackers used idle servers to compute. The invoice gave them away.',
    ],
    [
      'How to retire a server without leaving a door open',
      'Forgotten names in DNS are the most common trap. A short checklist.',
    ],
  ],
  'nightdesk.example': [
    [
      'Call centre fraud: how the script works',
      'We read forty pages of instructions. The most important sentence is “stay on the line”.',
    ],
    [
      'Police take down a market for stolen logins',
      'The operators sold access to 80,000 accounts. Victims are being told by email.',
    ],
    [
      'The negotiator who talks to extortionists',
      'Most cases end without payment, mainly because backups exist after all.',
    ],
    [
      'Ship trackers show vessels on dry land',
      'False position signals confuse whole harbours. Pilots go back to looking out of the window.',
    ],
    [
      'Small towns share one security team',
      'Nineteen town halls, five people, one phone number. The first year in figures.',
    ],
    [
      'Voice copies: a family agrees on a password',
      'It costs nothing and works better than any software. How to choose a good one.',
    ],
  ],
  'orbitreport.example': [
    [
      'Lunar rover survives its second night',
      'It was built for one. The team now plans a drive to the crater rim.',
    ],
    [
      'Why rockets are painted less and less',
      'Paint is heavy. Leaving it off saves 270 kilograms.',
    ],
    [
      'A map of every known object near Earth',
      'It has 37,000 entries and grows by eight a day. None is on its way here.',
    ],
    [
      'Solar storm expected on Friday, northern lights possible',
      'Best seen away from cities before midnight. Power grids are prepared.',
    ],
    [
      'Dust on Mars tells the time',
      'Layers near the pole record seasons like tree rings. The oldest is two million years old.',
    ],
    [
      'Space station gets a new window',
      'It is 80 centimetres wide. The old one had 1,400 small scratches.',
    ],
    [
      'First radio picture of a planet being born',
      'It took 64 antennas and two nights without wind.',
    ],
    [
      'What satellites see when a glacier lets go',
      'The ice moved nine metres in a day. The valley below had been empty for a week.',
    ],
  ],
}

/** The share of older articles that were opened. It makes the statistics worth a look. */
export const interest: Record<string, number> = {
  'hafenpost.example': 0.5,
  'meridian.example': 0.4,
  'nikko.example': 0.3,
  'tagwerk.example': 0.3,
  'ledger.example': 0.01,
  'kernelweekly.example': 0.9,
  'cluster-notes.example': 0.7,
  'patchwork.example': 0.6,
  'nightdesk.example': 0.2,
  'orbitreport.example': 0,
}

const goods =
  'Copper, Cocoa, Wheat, Cotton, Steel, Olive oil, Timber, Sugar, Tin, Aluminium, Oats, Wool, Rubber'.split(
    ', ',
  )

/** What a business paper sends all day long. One feed like this fills the lists, and Statistics tells about it. */
const ticker = Array.from({ length: 130 }, (_, index): DemoItem => {
  const change = (((index * 37) % 29) + 1) / 10
  return {
    age: 40 + index * 3.7,
    title: `${goods[index % goods.length]} closes ${change} percent ${index % 3 ? 'higher' : 'lower'}`,
    text: [`Traders expected ${((index * 11) % 23) / 10} percent.`],
  }
})

/** Spread over the weeks before the articles in content.ts. */
export const pastItems = (host: string, lang: string): DemoItem[] => [
  ...shortNews(host, lang),
  ...(host === 'ledger.example' ? ticker : []),
]

const shortNews = (host: string, lang: string): DemoItem[] =>
  (past[host] ?? []).map(([title, text, aiTitle, aiText], index) => ({
    age: 38 + index * 37 + ((index * 7 + host.length * 5) % 19),
    title,
    text: [text],
    ...(aiTitle && {
      ai: {
        title: aiTitle,
        excerpt: aiText,
        reason: lang === 'ja' ? 'Rewritten from Japanese' : 'Rewritten from German',
      },
    }),
  }))
