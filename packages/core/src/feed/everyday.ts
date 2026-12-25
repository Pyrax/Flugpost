import { type CatalogFeed, list } from './topics.ts'

/** What people do at home and in their free time. A part of the catalog. */
export const everyday: CatalogFeed[] = [
  ...list('Cooking', 'en', [
    ['The Guardian Food', 'https://www.theguardian.com/food/rss', 'Recipes and stories about food'],
    ['Good Food', 'https://www.bbcgoodfood.com/feed', 'Tested recipes for every day'],
    ['Smitten Kitchen', 'https://smittenkitchen.com/feed/', 'Home cooking from a small kitchen'],
    ['Budget Bytes', 'https://www.budgetbytes.com/feed/', 'Good meals for little money'],
    ['RecipeTin Eats', 'https://www.recipetineats.com/feed/', 'Easy dinners from many countries'],
    ['King Arthur Baking', 'https://www.kingarthurbaking.com/blog/feed', 'Baking bread and cakes'],
  ]),
  ...list('Cooking', 'de', [
    [
      'Chefkoch',
      'https://www.chefkoch.de/magazin/new-rss/new-articles',
      'Tipps zum Kochen und Backen',
    ],
    ['Essen & Trinken', 'https://www.essen-und-trinken.de/feed/rss/', 'Rezepte und Menüs'],
    ['Emmi kocht einfach', 'https://emmikochteinfach.de/feed/', 'Einfache Rezepte für jeden Tag'],
    ['Eat this!', 'https://www.eat-this.org/feed/', 'Vegan kochen'],
    ['Plötzblog', 'https://www.ploetzblog.de/feed/', 'Brot backen'],
  ]),
  ...list('Cooking', 'fr', [
    ['Marmiton', 'https://www.marmiton.org/feed', 'Recettes et astuces de cuisine'],
    [
      'Le Monde Recettes',
      'https://www.lemonde.fr/les-recettes-du-monde/rss_full.xml',
      'Les recettes du quotidien Le Monde',
    ],
    ['Chef Simon', 'https://chefsimon.com/news_rss.xml', 'Recettes et techniques de cuisine'],
    ['Hervé Cuisine', 'https://www.hervecuisine.com/feed/', 'Recettes simples et gourmandes'],
    [
      'Un déjeuner de soleil',
      'https://www.undejeunerdesoleil.com/feed',
      "Cuisine d'Italie et d'ailleurs",
    ],
  ]),
  ...list('Cooking', 'es', [
    ['Directo al Paladar', 'https://www.directoalpaladar.com/atom.xml', 'Recetas y gastronomía'],
    ['De Rechupete', 'https://www.recetasderechupete.com/feed/', 'Recetas de cocina caseras'],
    ['Bon Viveur', 'https://bonviveur.com/es/rss', 'Recetas y trucos de cocina'],
    ['PequeRecetas', 'https://www.pequerecetas.com/feed/', 'Recetas para toda la familia'],
    ['Webos fritos', 'https://webosfritos.es/feed/', 'Cocina casera paso a paso'],
  ]),
  ...list('Health', 'en', [
    ['BBC Health', 'https://feeds.bbci.co.uk/news/health/rss.xml', 'Health news from the BBC'],
    ['NPR Health', 'https://feeds.npr.org/1128/rss.xml', 'Health news from US public radio'],
    [
      'The Guardian Wellbeing',
      'https://www.theguardian.com/lifeandstyle/health-and-wellbeing/rss',
      'Living healthier, from sleep to sport',
    ],
    [
      'The Conversation Health',
      'https://theconversation.com/uk/health/articles.atom',
      'Health, explained by researchers',
    ],
    ['KFF Health News', 'https://kffhealthnews.org/feed/', 'Reporting on health care in the US'],
  ]),
  ...list('Health', 'de', [
    [
      'tagesschau Gesundheit',
      'https://www.tagesschau.de/wissen/gesundheit/index~rss2.xml',
      'Gesundheit und Medizin bei der ARD',
    ],
    [
      'ZEIT Gesundheit',
      'https://newsfeed.zeit.de/gesundheit/index',
      'Medizin, Psyche und Ernährung',
    ],
    [
      'SPIEGEL Gesundheit',
      'https://www.spiegel.de/gesundheit/index.rss',
      'Gesund leben und Medizin verstehen',
    ],
    [
      'Deutsches Ärzteblatt',
      'https://www.aerzteblatt.de/rss/news',
      'Nachrichten aus Medizin und Politik',
    ],
  ]),
  ...list('Health', 'fr', [
    ['France Info Santé', 'https://www.franceinfo.fr/sante.rss', "L'actualité de la santé"],
    ['Le Monde Santé', 'https://www.lemonde.fr/sante/rss_full.xml', 'Médecine et santé publique'],
    ['Destination Santé', 'https://destinationsante.com/feed', 'Conseils et prévention'],
    [
      'The Conversation Santé',
      'https://theconversation.com/fr/sante/articles.atom',
      'La santé expliquée par des chercheurs',
    ],
  ]),
  ...list('Health', 'es', [
    ['EFE Salud', 'https://efesalud.com/feed/', 'Noticias de salud de la agencia EFE'],
    [
      'El País Salud',
      'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/salud-y-bienestar/portada',
      'Salud y bienestar',
    ],
    ['CuídatePlus', 'https://cuidateplus.marca.com/feed', 'Consejos de salud y prevención'],
    ['Vitónica', 'https://www.vitonica.com/atom.xml', 'Deporte, nutrición y salud'],
  ]),
  ...list('Travel', 'en', [
    [
      'The Guardian Travel',
      'https://www.theguardian.com/uk/travel/rss',
      'Ideas for holidays and short trips',
    ],
    ['BBC Travel', 'https://www.bbc.com/travel/feed.rss', 'Stories about places and people'],
    [
      'Atlas Obscura',
      'https://www.atlasobscura.com/feeds/latest',
      'Curious places around the world',
    ],
    ['Condé Nast Traveler', 'https://www.cntraveler.com/feed/rss', 'Cities, hotels and journeys'],
    ['Nomadic Matt', 'https://www.nomadicmatt.com/feed/', 'Travelling longer for less money'],
  ]),
  ...list('Travel', 'de', [
    [
      'SPIEGEL Reise',
      'https://www.spiegel.de/reise/index.rss',
      'Reiseziele und Ideen für unterwegs',
    ],
    ['FAZ Reise', 'https://www.faz.net/rss/aktuell/reise/', 'Reportagen aus aller Welt'],
    ['Reisedepeschen', 'https://www.reisedepeschen.de/feed/', 'Geschichten von Reisenden'],
    ['22places', 'https://www.22places.de/feed/', 'Reisetipps mit vielen Fotos'],
    ['Wandermagazin', 'https://wandermagazin.de/feed/', 'Wandern und Natur'],
  ]),
  ...list('Travel', 'fr', [
    [
      'GEO Voyage',
      'https://feed.prismamediadigital.com/v1/geo/rss?limit=20&categories=voyage',
      'Destinations et idées de voyage',
    ],
    ['Le Monde Voyage', 'https://www.lemonde.fr/m-voyage/rss_full.xml', 'Escapades et reportages'],
    ['Novo-Monde', 'https://www.novo-monde.com/feed/', 'Récits et conseils de deux voyageurs'],
    ['Votre Tour du Monde', 'https://www.votretourdumonde.com/feed/', 'Préparer un grand voyage'],
  ]),
  ...list('Travel', 'es', [
    [
      'El Viajero',
      'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/elviajero/portada',
      'Viajes y escapadas en El País',
    ],
    [
      'Diario del Viajero',
      'https://www.diariodelviajero.com/atom.xml',
      'Destinos y consejos para viajar',
    ],
    ['Condé Nast Traveler España', 'https://www.traveler.es/feed/rss', 'Ciudades, hoteles y rutas'],
    [
      'Viajeros Callejeros',
      'https://www.viajeroscallejeros.com/feed/',
      'Guías para viajar por libre',
    ],
  ]),
  ...list('Family', 'en', [
    [
      'The Guardian Family',
      'https://www.theguardian.com/lifeandstyle/family/rss',
      'Life with children, partners and parents',
    ],
    [
      'Child Mind Institute',
      'https://childmind.org/feed/',
      'How children feel, and how parents can help',
    ],
    ['Motherly', 'https://mother.ly/feed/', 'Pregnancy and life with small children'],
    ['Cup of Jo', 'https://cupofjo.com/feed/', 'Everyday life, children and relationships'],
  ]),
  ...list('Family', 'de', [
    ['ELTERN', 'https://www.eltern.de/feed/all/', 'Schwangerschaft, Babys und Familie'],
    ['Leben und erziehen', 'https://www.leben-und-erziehen.de/rss.xml', 'Ratgeber für Eltern'],
    ['Stadt Land Mama', 'https://www.stadtlandmama.de/feed', 'Geschichten aus dem Familienalltag'],
    ['Papammunity', 'https://papammunity.de/feed/', 'Erfahrungen und Tipps für Väter'],
    ['News4teachers', 'https://www.news4teachers.de/feed/', 'Schule und Bildung'],
  ]),
  ...list('Family', 'fr', [
    ['Parents', 'https://www.parents.fr/feeds/rss', 'Grossesse, bébés et enfants'],
    ['Papa positive', 'https://papapositive.fr/feed/', 'Éduquer avec bienveillance'],
    ['Apprendre à éduquer', 'https://apprendreaeduquer.fr/feed/', 'Comprendre les enfants'],
    ['Neufmois', 'https://www.neufmois.fr/feed', 'Grossesse et premiers mois'],
  ]),
  ...list('Family', 'es', [
    ['Bebés y Más', 'https://www.bebesymas.com/atom.xml', 'Embarazo, bebés e infancia'],
    [
      'Mamas & Papas',
      'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/mamas-papas/portada',
      'Crianza y educación en El País',
    ],
    ['Ser Padres', 'https://www.serpadres.es/feed', 'Embarazo, niños y familia'],
  ]),
  ...list('Gardening', 'en', [
    [
      'Gardeners’ World',
      'https://www.gardenersworld.com/feed',
      'What to do in the garden each month',
    ],
    [
      'The Guardian Gardens',
      'https://www.theguardian.com/lifeandstyle/gardens/rss',
      'Ideas and advice for gardens',
    ],
    [
      'Gardening Know How',
      'https://www.gardeningknowhow.com/feeds.xml',
      'Growing plants, explained for everybody',
    ],
    ['Savvy Gardening', 'https://savvygardening.com/feed/', 'Vegetables, herbs and flowers'],
    ['Fine Gardening', 'https://www.finegardening.com/feed', 'Plants and how to combine them'],
  ]),
  ...list('Gardening', 'de', [
    ['Wurzelwerk', 'https://www.wurzelwerk.net/feed/', 'Gemüse im eigenen Garten'],
    ['Plantura', 'https://www.plantura.garden/feed', 'Pflanzen und ihre Pflege'],
    ['Gartenjournal', 'https://www.gartenjournal.net/feed', 'Ratgeber für Garten und Balkon'],
    ['Berlingarten', 'https://www.berlingarten.de/feed/', 'Tagebuch aus einem Garten in Berlin'],
  ]),
  ...list('Gardening', 'fr', [
    ['Gerbeaud', 'https://www.gerbeaud.com/rss.xml', 'Jardin, potager et plantes'],
    ['Au Jardin', 'https://static.aujardin.info/cache/rss.xml', 'Conseils de jardinage'],
    ['Détente Jardin', 'https://www.detentejardin.com/feeds/rss', 'Idées pour le jardin'],
    ['Jardiner Malin', 'https://www.jardiner-malin.fr/feed', 'Le jardin au fil des saisons'],
  ]),
  ...list('Gardening', 'es', [
    ['La Huertina de Toni', 'https://www.lahuertinadetoni.es/feed/', 'Cultivar un huerto en casa'],
    [
      'Hogarmania Jardinería',
      'https://www.hogarmania.com/rss/category/section/50168/',
      'Cuidado de plantas y jardines',
    ],
    ['El Huerto Urbano', 'https://www.elhuertourbano.net/feed/', 'Huertos en terrazas y balcones'],
    ['Verde es Vida', 'https://www.verdeesvida.es/rss', 'Plantas para el jardín y la casa'],
  ]),
  ...list('Do it yourself', 'en', [
    [
      'Family Handyman',
      'https://www.familyhandyman.com/feed/',
      'Repairs and projects around the house',
    ],
    ['iFixit', 'https://www.ifixit.com/News/rss', 'Repairing things instead of replacing them'],
    ['Bob Vila', 'https://www.bobvila.com/feed/', 'Home improvement, step by step'],
    ['Make', 'https://makezine.com/feed/', 'Things to build, also with electronics'],
    ['Popular Woodworking', 'https://www.popularwoodworking.com/feed/', 'Working with wood'],
  ]),
  ...list('Do it yourself', 'de', [
    ['smarticular', 'https://www.smarticular.net/feed/', 'Selber machen statt kaufen'],
    ['diybook', 'https://diybook.de/rss.xml', 'Anleitungen für Haus und Garten'],
    ['HANDMADE Kultur', 'https://www.handmadekultur.de/feed', 'Nähen, Stricken und Basteln'],
    ['HolzWerken', 'https://www.holzwerken.net/feed', 'Arbeiten mit Holz'],
    ['Make Magazin', 'https://www.heise.de/make/feed.xml', 'Basteln mit Elektronik'],
  ]),
  ...list('Do it yourself', 'fr', [
    ['Maison & Travaux', 'https://www.maison-travaux.fr/feed', 'Bricolage, travaux et décoration'],
    [
      'Bricoleur du Dimanche',
      'https://www.bricoleurdudimanche.com/feed',
      'Idées et conseils de bricolage',
    ],
    [
      "L'Air du Bois",
      'https://www.lairdubois.fr/creations/feed.xml',
      'Créations en bois de passionnés',
    ],
  ]),
  ...list('Do it yourself', 'es', [
    ['Bricolaje10', 'https://bricolaje10.com/feed/', 'Ideas y trucos de bricolaje'],
    [
      'Decoesfera',
      'https://decoracion.trendencias.com/atom.xml',
      'Decoración e ideas para la casa',
    ],
    ['EcoInventos', 'https://ecoinventos.com/feed/', 'Inventos que ahorran energía'],
  ]),
  ...list('Photography', 'en', [
    ['PetaPixel', 'https://petapixel.com/feed/', 'News about cameras and pictures'],
    [
      'Digital Photography School',
      'https://digital-photography-school.com/feed/',
      'Tips for better pictures',
    ],
    ['DPReview', 'https://www.dpreview.com/feed/', 'Cameras and lenses, tested'],
    ['Photography Life', 'https://photographylife.com/feed', 'Guides written by photographers'],
    ['Fstoppers', 'https://fstoppers.com/feed', 'Learning from professionals'],
  ]),
  ...list('Photography', 'de', [
    ['photoscala', 'https://www.photoscala.de/feed/', 'Nachrichten aus der Fotografie'],
    ['heise Foto', 'https://www.heise.de/foto/feed.xml', 'Kameras, Technik und Praxis'],
    ['Photografix', 'https://www.photografix-magazin.de/feed/', 'Neue Kameras und Objektive'],
    ['gwegner.de', 'https://gwegner.de/feed/', 'Fotografieren in der Natur und auf Reisen'],
    ['DOCMA', 'https://www.docma.info/feed', 'Bilder bearbeiten'],
  ]),
  ...list('Photography', 'fr', [
    ['Phototrend', 'https://phototrend.fr/feed/', 'Actualités et tests photo'],
    [
      'Apprendre la photo',
      'https://apprendre-la-photo.fr/feed/',
      'Conseils pour débuter et progresser',
    ],
    ['Blind', 'https://www.blind-magazine.com/fr/feed/', 'La photographie et ses histoires'],
    ['9 Lives Magazine', 'https://www.9lives-magazine.com/feed/', 'Photographes et expositions'],
  ]),
  ...list('Photography', 'es', [
    ['dzoom', 'https://www.dzoom.org.es/feed/', 'Aprender fotografía paso a paso'],
    ['Photolari', 'https://photolari.com/feed/', 'Noticias y pruebas de cámaras'],
    [
      'Clavoardiendo',
      'https://clavoardiendo-magazine.com/feed/',
      'Fotógrafos, libros y exposiciones',
    ],
  ]),
  ...list('Games', 'en', [
    ['Eurogamer', 'https://www.eurogamer.net/feed', 'Video games for every device', 20],
    ['Rock Paper Shotgun', 'https://www.rockpapershotgun.com/feed', 'Games for the computer'],
    ['Nintendo Life', 'https://www.nintendolife.com/feeds/latest', 'Everything about Nintendo', 20],
    ['Meeple Mountain', 'https://www.meeplemountain.com/feed/', 'Board games, reviewed'],
    ['ChessBase', 'https://en.chessbase.com/feed', 'Chess news, games and players'],
  ]),
  ...list('Games', 'de', [
    ['Eurogamer.de', 'https://www.eurogamer.de/feed', 'Videospiele für alle Geräte'],
    [
      'Golem.de Spiele',
      'https://rss.golem.de/rss.php?ms=games&feed=ATOM1.0',
      'Computerspiele und Konsolen',
    ],
    ['Spiel des Jahres', 'https://www.spiel-des-jahres.de/feed/', 'Brettspiele, die sich lohnen'],
    ['Reich der Spiele', 'https://www.reich-der-spiele.de/feed', 'Brettspiele und Kartenspiele'],
    ['ChessBase', 'https://de.chessbase.com/feed', 'Schach: Turniere und Partien'],
  ]),
  ...list('Games', 'fr', [
    ['Gamekult', 'https://www.gamekult.com/feed.xml', 'Actualités et tests de jeux vidéo'],
    ['Canard PC', 'https://www.canardpc.com/feed/', 'Le jeu vidéo avec humour'],
    [
      'Le Monde Jeux vidéo',
      'https://www.lemonde.fr/jeux-video/rss_full.xml',
      'Les jeux vidéo et leur culture',
    ],
    ['Gus & Co', 'https://gusandco.net/feed/', 'Jeux de société'],
  ]),
  ...list('Games', 'es', [
    ['Vida Extra', 'https://www.vidaextra.com/atom.xml', 'Noticias y guías de videojuegos'],
    ['AnaitGames', 'https://www.anaitgames.com/feed', 'Opinión y análisis de videojuegos'],
    ['Misut Meeple', 'https://misutmeeple.com/feed/', 'Juegos de mesa'],
    ['ChessBase', 'https://es.chessbase.com/feed', 'Noticias de ajedrez'],
  ]),
  ...list('Trains', 'en', [
    ['RailAdvent', 'https://www.railadvent.co.uk/feed', 'British trains, old and new'],
    ['Rail Magazine', 'https://www.railmagazine.com/rss.xml', 'News from the British railway'],
    [
      'International Railway Journal',
      'https://www.railjournal.com/feed/',
      'Railways around the world',
    ],
    [
      'Heritage Railway',
      'https://www.heritagerailway.co.uk/feed/',
      'Steam engines and historic trains',
    ],
    ['Jon Worth', 'https://jonworth.eu/rss/', 'Crossing the borders of Europe by train'],
  ]),
  ...list('Trains', 'de', [
    ['Bahnblogstelle', 'https://bahnblogstelle.com/feed/', 'Nachrichten rund um die Bahn'],
    [
      'Zughalt',
      'https://www.eisenbahnjournal-zughalt.de/feed/',
      'Züge und Bahnverkehr in der Region',
    ],
    [
      'Allianz pro Schiene',
      'https://www.allianz-pro-schiene.de/feed/',
      'Verband für mehr Verkehr auf der Schiene',
    ],
  ]),
  ...list('Trains', 'fr', [
    ['La Vie du Rail', 'https://www.laviedurail.com/feed/', 'Le magazine des trains'],
    [
      'Ville, Rail et Transports',
      'https://www.ville-rail-transports.com/feed/',
      'Trains, tramways et métros',
    ],
  ]),
  ...list('Trains', 'es', [
    ['Railin', 'https://www.railin.net/es/feed/', 'Noticias y viajes en tren'],
  ]),
]
