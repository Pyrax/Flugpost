/** What the AI of the demo makes of one article, on demand. */
export const demoRewrites = [
  {
    title: 'Night trains return to eleven European cities',
    points: `- Night trains connect eleven cities again from March, among them Berlin, Paris, Vienna and Milan.
- The railways need 640,000 passengers in the first year to break even.
- Beds in a shared compartment start at 49 euros, private ones at 139 euros. Sales open on 12 January.
- New cars will not arrive before 2029, so 78 used ones are being refitted.
- Two countries have not decided yet whether they lower their track fees.`,
    shorter: `From March, night trains will connect eleven European cities again, among them Berlin, Paris, Vienna and Milan. Beds start at 49 euros, private compartments at 139 euros. Sales open on 12 January.

## Used cars first

The railways bought 78 used cars and are refitting them. New cars will not arrive before 2029.

Whether the lines last depends on track fees. Three countries have lowered them, two have not decided yet. The railways need 640,000 passengers in the first year to break even.`,
  },
]

/** The outlets and articles of the demo are invented. The photos are real, their licenses are in photos/LICENSES.md. */
export interface DemoItem {
  /** Hours ago. */
  age: number
  title: string
  photo?: string
  text: string[]
  /** What it said before the outlet edited it. */
  before?: { title: string; text: string[] }
  /** What AI made of it. */
  ai?: { title?: string; excerpt?: string; reason?: string; content?: string }
  author?: string
}

interface DemoFeed {
  host: string
  title: string
  folder: string
  lang: string
  items: DemoItem[]
}

export const feeds: DemoFeed[] = [
  {
    host: 'hafenpost.example',
    title: 'Hafenpost',
    folder: 'World',
    lang: 'en',
    items: [
      {
        age: 0.9,
        title: 'Night trains return to eleven European cities',
        photo: 'train',
        author: 'Ines Halvorsen',
        text: [
          'The first line starts in March. Tickets go on sale in January, with beds from 49 euros.',
          'From March, sleeper trains will connect eleven cities again, among them Berlin, Paris, Vienna and Milan. Four railways share the cars and sell the tickets in one shop.',
          'A bed in a shared compartment starts at 49 euros, a private one at 139 euros. Sales open on 12 January. Bicycles travel for ten euros, dogs for free.',
          '<h2>Used cars first, new ones later</h2>',
          'The railways bought 78 used cars and are refitting them in two workshops. New cars are ordered, but will not arrive before 2029. Until then, two cars in every train come from the 1990s, with new beds and old windows.',
          '<blockquote>“People do not ask for luxury. They ask for a door that locks and a train that arrives.”</blockquote>',
          'Whether the lines last depends on track fees. Three countries have lowered them for night trains. Two have not decided yet, and one of them lies on the way to Milan.',
          'In the first year the railways expect 640,000 passengers. That would fill every second bed, which is what they need to break even.',
        ],
      },
      {
        age: 4.8,
        title: 'The library that stays open until midnight',
        photo: 'library',
        author: 'Jonas Reuter',
        text: [
          'Visits doubled after the longer hours. Most late readers are students and shift workers.',
          'At half past ten in the evening every seat under the round roof is taken. A year ago the city library closed at seven. Now it closes at midnight, six days a week, and has twice as many visitors as before.',
          'Two people from a security company watch the doors after eight. The librarians go home at the usual time. Borrowing works with a card, and so does the coffee machine.',
          'The longer hours cost 210,000 euros a year, about as much as eleven metres of the new ring road, as the director likes to point out.',
          'Not everything worked. The children’s corner had to move, because the reading lamps attracted sleepers. The city now plans a second late library on the other side of the river.',
        ],
      },
      {
        age: 6.7,
        title: 'Flamingos return to the salt lakes after nine dry years',
        photo: 'flamingos',
        text: [
          'Rangers counted 31,000 birds in one week.',
          'Heavy autumn rain filled the shallow lakes for the first time since 2017. Two weeks later the first flamingos landed. Now there are 31,000, more than in any count since the 1980s.',
          'The birds eat tiny shrimps whose eggs survive in dry salt for years. As soon as water comes, they hatch by the million.',
          'Rangers have closed one road and ask visitors to stay behind the dam. A single drone flight last week made 4,000 birds take off at once.',
        ],
      },
      {
        age: 7.4,
        title: 'New York tests subway trains without drivers',
        photo: 'subway',
        text: [
          'The tests run on one line, between one and four in the morning.',
          'For six months, trains on one line will drive, brake and stop by themselves at night. A driver sits in the cab and can take over. Passengers are not on board.',
          'The transport authority wants to know if trains can follow each other more closely. Today there is a gap of at least two minutes. Ninety seconds would be enough for eight more trains an hour.',
          'The union agrees with the test but not with the goal. It wants a guarantee that a person stays on every train.',
        ],
      },
      {
        age: 8.6,
        title: 'Volunteers get old windmills turning again',
        photo: 'windmills',
        text: [
          'Eight mills grind flour once a week.',
          'The youngest of the mills on the hill is 180 years old. Until last year none of them turned. Now eight do, every Saturday, if the wind allows it.',
          'About sixty people spent three summers on the project. The hardest part was not the wood but the paper: every mill is a monument, and every new shingle needs a permit.',
          'The flour sells out by noon. A baker in the village makes a bread from it that is, according to him, too heavy for tourists.',
        ],
      },
      {
        age: 27,
        title: 'Ferry company replaces its oldest ships with electric ones',
        text: [
          'Two of nine routes switch in summer. The crossing takes four minutes longer.',
          'The batteries of the new ferries charge while cars drive on and off. For the short routes that is enough. The long route to the outer islands stays with diesel for now.',
          'Tickets do not become more expensive in the first two years.',
        ],
      },
    ],
  },
  {
    host: 'nikko.example',
    title: 'Nikko Daily',
    folder: 'World',
    lang: 'ja',
    items: [
      {
        age: 1.7,
        title: '京都、混雑する寺院で時間帯別の入場制限へ',
        photo: 'kyoto',
        text: [
          '来春から時間帯別の予約制を導入。住民と修学旅行生はこれまで通り無料で入場できる。',
          '京都市は来年四月から、特に混雑する五つの寺院で時間帯別の入場予約制を始める。一時間あたりの入場者は最大八百人とし、予約は三十日前から受け付ける。',
          '市民と修学旅行の生徒は、これまで通り予約なしで入場できる。早朝の一時間は地元の人だけに開放する寺院もある。',
          '市の調査では、昨年の紅葉の季節に金閣寺周辺のバスは平均四十分遅れた。住民の六割が「日常生活に支障がある」と答えている。',
          '旅行会社の団体は反対している。予約が取れない観光客が別の寺院に集中するだけだという。市は一年後に効果を検証する。',
        ],
        ai: {
          title: 'Kyoto limits visitors at its busiest temples',
          excerpt:
            'Time slots start in spring at five temples, with at most 800 visitors an hour. Residents and school classes keep free access.',
          reason: 'Rewritten from Japanese',
          content: `From April, five of Kyoto's busiest temples will admit visitors only in booked time slots. At most 800 people can enter in one hour, and slots open 30 days ahead.

Residents and school classes still need no booking. Some temples also keep the first hour of the morning for locals.

The city wants to relieve its buses as much as its temples. During last year's autumn colours, buses around the Golden Pavilion ran 40 minutes late on average, and six in ten residents said the crowds disrupt their daily life.

Tour operators object: visitors without a slot will simply crowd into other temples. The city will check the results after one year.`,
        },
      },
      {
        age: 7.1,
        title: 'シンガポール、高層ビルを冷水の地下配管で冷房',
        photo: 'singapore',
        text: [
          '湾の地下にある一つの施設が、数千台のエアコンに代わる。',
          'シンガポール中心部の二十八棟のビルは、もう屋上に冷房設備を持っていない。湾の地下二十五メートルにある施設が水を五度まで冷やし、配管で各ビルに送る。',
          '電力消費は約四割減った。屋上は庭園や太陽光発電に使われている。',
          '二つ目の施設は二〇二九年に完成する予定だ。',
        ],
        ai: {
          title: 'Singapore cools its towers with cold water pipes',
          excerpt:
            'One plant under the bay replaces thousands of air conditioners and needs 40 percent less power.',
          reason: 'Rewritten from Japanese',
        },
      },
      {
        age: 21,
        title: '地方の小さな駅、図書室に生まれ変わる',
        text: [
          '利用者の減った無人駅十二か所に、住民が本棚を持ち込んだ。',
          '列車を待つ人が一冊借り、終点で返す。管理人はいない。半年でなくなった本は十一冊だけだという。',
        ],
        ai: {
          title: 'Small stations become libraries',
          excerpt:
            'Residents put bookshelves into twelve unstaffed stations. Only eleven books went missing in six months.',
          reason: 'Rewritten from Japanese',
        },
      },
    ],
  },
  {
    host: 'meridian.example',
    title: 'Meridian',
    folder: 'World',
    lang: 'en',
    items: [
      {
        age: 1.4,
        title: 'Sleeper trains link eleven cities, but tickets cost more than flights',
        photo: 'train',
        text: [
          'Night trains return to eleven European cities in March. On most routes a bed costs more than the cheapest flight.',
          'We compared prices for 40 dates. On 31 of them a flight was cheaper than the cheapest bed, by 22 euros on average. Add a hotel night, and the train wins on 36 dates.',
          'The railways say that the price of 49 euros applies to every fifth bed.',
        ],
      },
      {
        age: 5.1,
        title: 'Europe’s cities are getting darker at night, satellite images show',
        photo: 'earth',
        text: [
          'Night images show 14 percent less light over Europe’s cities than five years ago.',
          'Astronomers are happy, insects probably too. The police in two cities want some of the lamps back.',
        ],
      },
      {
        age: 9.8,
        title: 'The town that sells its rain',
        text: [
          'A mountain town stores rain in an old mine and supplies three valleys in summer.',
          'The mine closed in 1994. Since then it has filled with clean water. What was a problem for the miners is now worth 1.2 million euros a year.',
        ],
      },
      {
        age: 30,
        title: 'Postal services agree on one price for letters across borders',
        text: [
          'From July a letter costs the same in 23 countries. Parcels are not included.',
          'The talks took eleven years. The last open question was who pays for lost letters.',
        ],
      },
    ],
  },
  {
    host: 'tagwerk.example',
    title: 'Tagwerk',
    folder: 'Economy',
    lang: 'de',
    items: [
      {
        age: 2.6,
        title: 'Sanieren oder abreißen: Der Streit um die alten Wohnblöcke',
        photo: 'blocks',
        text: [
          'Eine Sanierung würde 61 Millionen Euro kosten, Neubauten 94 Millionen. Die Mieter wollen bleiben.',
          'Die Fassaden sind grau, die Fenster klein, die Mieten niedrig. In den vier Blöcken aus den siebziger Jahren leben 1.140 Menschen. Die Stadt will im Februar entscheiden, was aus ihnen wird.',
          'Ein Gutachten hält beide Wege für möglich. Neue Häuser hätten 300 Wohnungen mehr, würden aber doppelt so hohe Mieten brauchen. Eine Sanierung dauert vier Jahre und lässt die meisten Mieter in ihren Wohnungen.',
          'Bei einer Umfrage stimmten 81 Prozent der Bewohner für die Sanierung.',
        ],
        ai: {
          title: 'Repair or tear down: the fight over old housing blocks',
          excerpt:
            'Repairs would cost 61 million euros, new buildings 94 million. 81 percent of the tenants want to keep the blocks.',
          reason: 'Rewritten from German',
          content: `Grey facades, small windows, low rents: 1,140 people live in the four blocks from the seventies. In February the city will decide what becomes of them. Repairs would cost 61 million euros, new buildings 94 million.

An expert report considers both possible. New houses would add 300 flats, but would need rents twice as high. Repairs would take four years, and most tenants could stay.

In a survey, 81 percent of the residents voted for repairs.`,
        },
      },
      {
        age: 4.1,
        title: 'Frankfurt macht leere Bürotürme zu Wohnungen',
        photo: 'frankfurt',
        text: [
          '1.900 Wohnungen sind in elf Gebäuden geplant. Die ersten Mieter ziehen im Herbst ein.',
          'Jedes sechste Büro in der Innenstadt steht leer. Elf Türme werden nun umgebaut. Schwierig sind nicht die Wände, sondern das Licht: Viele Etagen sind so tief, dass in der Mitte kein Tageslicht ankommt.',
          'Die Architekten schneiden deshalb Höfe in die Gebäude. Das kostet ein Zehntel der Fläche.',
          'Ein Viertel der Wohnungen soll weniger als elf Euro pro Quadratmeter kosten.',
        ],
        ai: {
          title: 'Frankfurt turns empty office towers into flats',
          excerpt:
            '1,900 flats are planned in eleven buildings. The first tenants move in next autumn.',
          reason: 'Rewritten from German',
        },
      },
      {
        age: 7.8,
        title: 'Straßenlampen, die sich dimmen, wenn niemand fährt',
        photo: 'highway',
        text: [
          'Die Teststrecke brauchte in einem Winter 58 Prozent weniger Strom.',
          'Sensoren erkennen Autos, Fahrräder und Fußgänger 200 Meter im Voraus. Ist niemand da, leuchten die Lampen mit einem Zehntel ihrer Kraft.',
          'Unfälle gab es in dieser Zeit nicht mehr als sonst.',
        ],
        ai: {
          title: 'Street lights that dim when nobody drives by',
          excerpt:
            'The test road used 58 percent less power over one winter, without more accidents.',
          reason: 'Rewritten from German',
        },
      },
      {
        age: 8.9,
        title: 'Fahrräder sind in neun Städten schneller als Autos',
        photo: 'cyclists',
        text: [
          'Auf Wegen unter sechs Kilometern gewinnt morgens fast immer das Rad.',
          'Forscher haben 2,1 Millionen Fahrten zur Arbeit verglichen, von Tür zu Tür und mit Parkplatzsuche. In neun von zwölf Städten waren Fahrräder im Schnitt vier Minuten schneller.',
        ],
        ai: {
          title: 'Bikes beat cars on the way to work in nine cities',
          excerpt:
            'On trips under six kilometres bikes were four minutes faster on average, door to door.',
          reason: 'Rewritten from German',
        },
      },
    ],
  },
  {
    host: 'ledger.example',
    title: 'Ledger & Loom',
    folder: 'Economy',
    lang: 'en',
    items: [
      {
        age: 5.4,
        title: 'Coffee prices reach a 40-year high',
        photo: 'coffee',
        text: [
          'Two poor harvests and full warehouses in the wrong places push prices up.',
          'A kilo of raw coffee costs more than at any time since 1986. Frost destroyed part of the last harvest, drought the one before.',
          'There would be enough coffee for this winter. But a third of the stock lies in warehouses far from the roasters, and freight has become expensive.',
          'Large chains bought their beans a year ahead. Small roasters pay the full price now. Most of them expect to charge 40 cents more for a cup by spring.',
        ],
      },
      {
        age: 8.3,
        title: 'Business travel stays below its 2019 level',
        photo: 'airport',
        text: [
          'Video calls replace every fourth short trip.',
          'Companies spend as much on travel as in 2019, but for a quarter fewer trips. People travel less often and stay longer.',
          'Airlines have started to turn business seats into something in between.',
        ],
      },
      {
        age: 12,
        title: 'Eleven office towers in Frankfurt become homes',
        text: [
          'Frankfurt turns empty office towers into 1,900 flats. Investors get a tax break if a quarter of the flats stay cheap.',
          'Other cities are watching. The tax break costs the state about 70 million euros.',
        ],
      },
    ],
  },
  {
    host: 'kernelweekly.example',
    title: 'Kernel Weekly',
    folder: 'Tech',
    lang: 'en',
    items: [
      {
        age: 2.1,
        title: 'You won’t believe what this update does to your laptop',
        text: [
          'It looked like a small update. Then the messages started to come in.',
          'Since the latest Linux update, many laptops run up to eight percent shorter on battery. The cause is a power setting that is now off by default, because it made a few older devices freeze.',
          'You can switch it back on with one line in the config file:',
          '<pre><code>options power_save mode=balanced timeout=300 devices=audio,wifi,bluetooth,usb</code></pre>',
          'The developers plan a list of devices on which the setting stays on. It should be part of the next release in five weeks.',
        ],
        ai: {
          title: 'Linux update costs laptops eight percent battery life',
          excerpt:
            'A power setting is off by default. One line in the config file brings the old values back.',
          reason: 'The title held back the point',
          content: `Since the latest Linux update, many laptops run up to eight percent shorter on battery. A power setting is now off by default, because it made a few older devices freeze.

You can switch it back on with one line in the config file:

    options power_save mode=balanced timeout=300 devices=audio,wifi,bluetooth,usb

The developers plan a list of devices on which the setting stays on. It should be part of the next release in five weeks.`,
        },
      },
      {
        age: 15,
        title: 'What changed in this month’s file system patches',
        text: [
          'Faster checks after a crash, and an end to a ten-year-old bug.',
          'The most interesting patch is also the smallest: eleven lines that let the check after a crash skip everything that has not changed.',
        ],
      },
    ],
  },
  {
    host: 'cluster-notes.example',
    title: 'Cluster Notes',
    folder: 'Tech',
    lang: 'en',
    items: [
      {
        age: 5.6,
        title: 'What we learned from moving 400 services to one cluster',
        text: [
          'Quotas first, migrations second. The team would skip the shared database next time.',
          'It took us fourteen months to move everything. These are the things we would tell our former selves.',
          '<h2>Set limits before anyone moves in</h2>',
          'The first twenty services took everything they could get. We introduced quotas in month four, and it was the hardest month of all.',
          '<h2>Do not share the database</h2>',
          'One shared database looked cheap. It became the one thing nobody dared to touch.',
          '<ul><li>Quotas from the first day</li><li>One database for each team</li><li>A way back for every step</li></ul>',
        ],
      },
      {
        age: 26,
        title: 'A calm guide to certificates that never expire on a Sunday',
        text: [
          'Renew at half of the lifetime, on weekdays, before lunch.',
          'Most outages with certificates are not technical. Somebody left the company, and the reminder went with them.',
        ],
      },
    ],
  },
  {
    host: 'patchwork.example',
    title: 'Patchwork',
    folder: 'Security',
    lang: 'en',
    items: [
      {
        age: 0.4,
        title: 'Flaw in a popular image library lets attackers run code',
        photo: 'leds',
        author: 'Mara Lindqvist',
        text: [
          'Updates are out for all supported versions. Servers that create thumbnails are most at risk.',
          'A prepared picture is enough: when the library reads it, an attacker can run their own code. The flaw has the number CVE-2026-48291 and a severity of 9.8 out of 10.',
          'Servers that create small previews of uploaded pictures are most at risk. That includes many forums, shops and chat programs. Phones and browsers use another library and are not affected.',
          '<h2>What to do</h2>',
          '<ul><li>Install version 4.8.2 or 5.1.1.</li><li>If that is not possible today, switch off previews for uploads.</li><li>Look for picture files with a size of exactly 12,336 bytes. They were part of the first attacks.</li></ul>',
          'The first attacks were seen on Monday. The researchers who found the flaw will publish details in two weeks.',
        ],
      },
      {
        age: 18,
        title: 'Fake updates for a password manager spread through search adverts',
        text: [
          'The copied page looks real. The address has one letter too many.',
          'Get updates only inside the program or from the address you saved yourself. The adverts were online for nine hours.',
          'About 2,300 people downloaded the file. The maker now writes to all of them.',
          'Whoever has installed it should change the main password on another device, and then the passwords of the bank and the mailbox.',
        ],
        before: {
          title: 'Fake update for a password manager tops the search results',
          text: [
            'The copied page looks real. The address has one letter too many.',
            'Get updates only inside the program or from the address you saved yourself. The adverts are still online.',
            'It is not known yet how many people downloaded the file.',
            'Whoever has installed it should change the main password on another device, and then the passwords of the bank and the mailbox.',
          ],
        },
      },
    ],
  },
  {
    host: 'nightdesk.example',
    title: 'Night Desk',
    folder: 'Security',
    lang: 'en',
    items: [
      {
        age: 0.8,
        title: 'Image library flaw is already used to attack servers that create thumbnails',
        text: [
          'Attackers run code on servers through a flaw in a popular image library. Updates are out.',
          'We count at least 2,300 attacked servers since Monday. Most of them belong to small shops and forums.',
          'Changing passwords is not enough: check for new user accounts as well.',
        ],
      },
      {
        age: 23,
        title: 'Hospital was back online after nine hours thanks to paper plans',
        text: [
          'An attack locked the computers. Printed plans kept the emergency room running.',
          'The hospital practises the case twice a year, with the network cable pulled for real.',
        ],
        ai: {
          excerpt:
            'Printed plans and a drill twice a year kept the emergency room open while the computers were locked.',
          reason: 'The teaser told only half of it',
        },
      },
    ],
  },
  {
    host: 'orbitreport.example',
    title: 'Orbit Report',
    folder: 'Science',
    lang: 'en',
    items: [
      {
        age: 3.4,
        title: 'Night images show Europe’s cities getting darker',
        photo: 'earth',
        author: 'Noor Achterberg',
        text: [
          'Satellites measured 14 percent less light than five years ago. New street lamps are the main reason.',
          'For decades every new image of Europe at night was brighter than the last. That is over. Over 212 cities, satellites now measure 14 percent less light than five years ago.',
          'Modern lamps shine down instead of in all directions, and many are dimmed after eleven. Shop windows and adverts also go dark earlier since energy became expensive.',
          'The satellites see blue light poorly, so part of the change could be an illusion. The researchers corrected for that with 90 measuring points on the ground.',
          'Over the countryside nothing has changed. There, it was dark already.',
        ],
      },
      {
        age: 6.1,
        title: 'Saturn’s rings may be younger than the dinosaurs',
        photo: 'saturn',
        text: [
          'The ice is too clean to be old, a new look at the probe data says.',
          'Dust falls on Saturn’s rings all the time. After four billion years the ice should be dark. But it is almost as white as fresh snow.',
          'The new study puts the age at 100 to 400 million years. Perhaps a moon came too close and broke apart.',
          'Others disagree. The rings could also clean themselves, by losing the dust to the planet.',
        ],
      },
      {
        age: 20,
        title: 'A telescope the size of a suitcase finds its first planet',
        text: [
          'It watched one star for 71 days and saw it dim three times.',
          'The telescope cost less than one night at the largest observatories. Four more are being built.',
        ],
      },
    ],
  },
]

export const demoSummary = `Night trains and a serious security flaw dominated the day. Most outlets agree on the facts, but not on whether the trains are good value.

## Transport
- Sleeper trains will link eleven European cities from March, with beds from 49 euros. Hafenpost calls it a return, while Meridian found that a flight was cheaper on 31 of 40 dates, unless you count the hotel night. {{Hafenpost:Night trains}} {{Meridian:Sleeper trains}}
- New York lets subway trains drive without drivers, at night and without passengers. The union accepts the test, not the goal. {{Hafenpost:New York}}

## Security
- A prepared picture is enough to run code on servers that create thumbnails. Updates are out: 4.8.2 and 5.1.1. Night Desk counts 2,300 attacked servers since Monday. {{Patchwork:Flaw}} {{Night Desk:Image library}}

## Cities
- Frankfurt turns eleven empty office towers into 1,900 flats. Tagwerk describes the missing daylight as the hard part, Ledger & Loom looks at the tax break that pays for it. {{Tagwerk:Frankfurt}} {{Ledger & Loom:Eleven office}}
- Kyoto limits visitors at five temples to 800 an hour. {{Nikko Daily:Kyoto}}
- Europe’s cities are 14 percent darker at night than five years ago. {{Orbit Report:Night images}} {{Meridian:Europe}}

## Prices
- Coffee is more expensive than at any time since 1986. Small roasters expect 40 cents more for a cup by spring. {{Ledger & Loom:Coffee}}`

export const demoBriefing = `- **Update your servers today.** A flaw in a common image library is already being used in attacks. {{Patchwork:Flaw}}
- **Night trains lead the news.** Eleven cities get sleeper lines from March, with beds from 49 euros. {{Hafenpost:Night trains}}
- **Kyoto sells time slots.** Its five busiest temples limit visitors from spring. {{Nikko Daily:Kyoto}}
- **Coffee gets expensive.** Prices are at their highest since 1986. {{Ledger & Loom:Coffee}}`

/** What the demo says when someone compares outlets. Each belongs to one story that two of them report on. */
export const demoComparisons: { about: RegExp; query: string; text: string }[] = [
  {
    about: /night trains return|sleeper trains link/i,
    query: 'eleven cities trains',
    text: `Both agree on the facts: eleven cities, a start in March, beds from 49 euros.

- **Hafenpost** tells it as a return and asks if the lines will last. Its open question is the track fees.
- **Meridian** compares prices. On 31 of 40 dates a flight was cheaper than the cheapest bed, but with a hotel night the train wins on 36.

Only Meridian mentions that the price of 49 euros applies to every fifth bed.`,
  },
  {
    about: /image library/i,
    query: 'image library',
    text: `Both agree that a prepared picture is enough to run code on servers that create thumbnails, and that updates are out.

- **Patchwork** explains the flaw and what to do: install version 4.8.2 or 5.1.1, or switch off previews until then.
- **Night Desk** looks at the attacks: at least 2,300 servers since Monday, most of them small shops and forums.

Only Night Desk adds that you should also check for new user accounts.`,
  },
  {
    about: /cities (are )?getting darker/i,
    query: 'cities darker night',
    text: `Both report the same number: 14 percent less light over Europe’s cities than five years ago.

- **Orbit Report** looks at the satellite images behind it.
- **Meridian** asks who likes it: astronomers are happy, while the police in two cities want some lamps back.`,
  },
  {
    about: /leere Bürotürme|empty office towers|eleven office towers/i,
    query: 'Frankfurt',
    text: `Both agree on 1,900 flats in eleven towers.

- **Tagwerk** describes the building work. The hard part is daylight, so courtyards are cut into the towers, which costs a tenth of the space.
- **Ledger & Loom** follows the money: a tax break for investors who keep a quarter of the flats cheap, at about 70 million euros.`,
  },
]
