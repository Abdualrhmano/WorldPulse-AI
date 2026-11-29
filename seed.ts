/**
 * First-run seed: category hierarchy (names in en/ar/fr + classifier vocabulary) and a conservative
 * registry of legitimate public RSS feeds. Runs once (flag `seeded_v1`); afterwards everything is
 * managed from the admin dashboard. No articles are ever seeded – content comes only from collection.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, sources } from "@/db/schema";
import { getRaw, setRaw } from "./settings";

type Child = [slug: string, en: string, ar: string, fr: string, kw: string, sensitive?: boolean];
interface Parent {
  slug: string;
  names: [string, string, string];
  kw: string;
  children: Child[];
}

const TREE: Parent[] = [
  {
    slug: "world", names: ["World News", "أخبار العالم", "Monde"],
    kw: "world,global,international,united nations,summit,mondial,monde,عالمي,دولي,العالم",
    children: [
      ["international-relations", "International Relations", "العلاقات الدولية", "Relations internationales", "foreign minister,foreign policy,bilateral,relations,sanctions,treaty,relations internationales,sanctions,علاقات,عقوبات,معاهدة"],
      ["diplomacy", "Diplomacy", "الدبلوماسية", "Diplomatie", "diplomat,diplomacy,ambassador,embassy,talks,negotiations,diplomatie,ambassadeur,negociations,دبلوماسي,سفير,سفاره,مفاوضات,محادثات"],
      ["global-conflicts", "Global Conflicts", "النزاعات العالمية", "Conflits mondiaux", "war,attack,airstrike,air strike,missile,troops,ceasefire,invasion,militant,shelling,killed in,guerre,frappe,cessez le feu,armee,tues,حرب,غارة,هجوم,وقف اطلاق النار,قصف,صواريخ,مقتل,جيش", true],
      ["humanitarian-affairs", "Humanitarian Affairs", "الشؤون الإنسانية", "Affaires humanitaires", "humanitarian,refugee,famine,aid,displaced,asylum,migrants,humanitaire,refugies,famine,aide,migrants,انساني,لاجئ,مجاعه,مساعدات,نازحين,مهاجرين"],
      ["international-organizations", "International Organizations", "المنظمات الدولية", "Organisations internationales", "united nations,un security council,nato,european union,who,imf,world bank,unesco,nations unies,conseil de securite,otan,الامم المتحده,مجلس الامن,الناتو,الاتحاد الاوروبي,اليونسكو"],
      ["major-global-events", "Major Global Events", "أحداث عالمية كبرى", "Grands événements mondiaux", "summit,olympics,world cup,cop,g20,g7,davos,expo,sommet,jeux olympiques,قمه,اولمبياد,كاس العالم"],
    ],
  },
  {
    slug: "politics", names: ["Politics", "سياسة", "Politique"],
    kw: "politics,political,parliament,minister,president,government,party,vote,politique,gouvernement,parlement,سياسه,سياسي,حكومه,برلمان,وزير,رئيس",
    children: [
      ["united-states", "United States", "الولايات المتحدة", "États-Unis", "white house,congress,senate,republican,democrat,trump,biden,supreme court,washington,maison blanche,congres,البيت الابيض,الكونغرس,ترامب,بايدن"],
      ["europe", "Europe", "أوروبا", "Europe", "european parliament,brussels,eu leaders,macron,scholz,starmer,downing street,elysee,parlement europeen,bruxelles,البرلمان الاوروبي,بروكسل,ماكرون"],
      ["middle-east", "Middle East", "الشرق الأوسط", "Moyen-Orient", "middle east,gulf,arab league,knesset,erdogan,moyen orient,golfe,الشرق الاوسط,الخليج,الجامعه العربيه,اردوغان"],
      ["asia", "Asia", "آسيا", "Asie", "beijing,xi jinping,modi,asean,kremlin asia,pekin,asie,بكين,شي جينبينغ,مودي,اسيا"],
      ["africa", "Africa", "أفريقيا", "Afrique", "african union,sahel,ecowas,afrique,union africaine,cedeao,الاتحاد الافريقي,الساحل,افريقيا"],
      ["elections", "Elections", "الانتخابات", "Élections", "election,vote,ballot,polls,candidate,referendum,campaign,election,scrutin,candidat,انتخابات,اقتراع,مرشح,استفتاء,حمله انتخابيه", true],
      ["governments", "Governments", "الحكومات", "Gouvernements", "government,cabinet,prime minister,minister,coalition,legislation,gouvernement,premier ministre,حكومه,رئيس الوزراء,وزير,ائتلاف"],
      ["political-analysis", "Political Analysis", "تحليل سياسي", "Analyse politique", "analysis,opinion,explainer,what we know,analyse,tribune,تحليل,رأي,قراءه"],
    ],
  },
  {
    slug: "technology", names: ["Technology", "تكنولوجيا", "Technologie"],
    kw: "technology,tech,software,digital,internet,innovation,technologie,numerique,تكنولوجيا,تقنيه,رقمي,انترنت",
    children: [
      ["artificial-intelligence", "Artificial Intelligence", "الذكاء الاصطناعي", "Intelligence artificielle", "artificial intelligence,ai,machine learning,chatgpt,openai,llm,chatbot,neural,generative,intelligence artificielle,الذكاء الاصطناعي,تعلم الاله,شات جي بي تي"],
      ["software-development", "Software Development", "تطوير البرمجيات", "Développement logiciel", "software,developer,programming,open source,github,linux,api,framework,logiciel,developpeur,برمجيات,مطور,برمجه,مفتوح المصدر"],
      ["hardware", "Hardware", "العتاد", "Matériel informatique", "chip,processor,gpu,semiconductor,laptop,nvidia,intel,amd,tsmc,puce,processeur,معالج,شريحه,رقائق,اشباه الموصلات"],
      ["robotics", "Robotics", "الروبوتات", "Robotique", "robot,robotics,drone,autonomous,humanoid,robotique,روبوت,طائره مسيره,ذاتي القياده"],
      ["cloud-computing", "Cloud Computing", "الحوسبة السحابية", "Cloud computing", "cloud,aws,azure,data center,kubernetes,serverless,datacenter,informatique en nuage,الحوسبه السحابيه,مركز بيانات"],
      ["consumer-technology", "Consumer Technology", "تقنية المستهلك", "Technologie grand public", "smartphone,iphone,android,gadget,wearable,headphones,tablet,review,galaxy,pixel,هاتف ذكي,ايفون,اندرويد,سماعات"],
      ["startups", "Startups", "الشركات الناشئة", "Startups", "startup,venture capital,funding round,seed round,unicorn,series a,levee de fonds,شركه ناشئه,تمويل,رأس المال الجريء"],
      ["telecommunications", "Telecommunications", "الاتصالات", "Télécommunications", "5g,6g,telecom,broadband,spectrum,satellite internet,starlink,operator,telecommunications,fibre,اتصالات,نطاق عريض,ستارلينك"],
    ],
  },
  {
    slug: "cybersecurity", names: ["Cybersecurity", "الأمن السيبراني", "Cybersécurité"],
    kw: "cybersecurity,cyber,hackers,hacked,security researchers,infosec,cybersecurite,pirates,cyber,الامن السيبراني,سيبراني,قراصنه,اختراق",
    children: [
      ["vulnerabilities", "Vulnerabilities", "الثغرات", "Vulnérabilités", "vulnerability,cve,zero-day,zero day,patch,exploit,flaw,remote code execution,vulnerabilite,faille,correctif,ثغره,تحديث امني,استغلال"],
      ["cyberattacks", "Cyberattacks", "الهجمات السيبرانية", "Cyberattaques", "cyberattack,ddos,ransomware attack,state-sponsored,apt,hacktivist,cyberattaque,هجوم سيبراني,هجمات الكترونيه"],
      ["malware", "Malware", "البرمجيات الخبيثة", "Logiciels malveillants", "malware,trojan,botnet,spyware,infostealer,backdoor,virus,logiciel malveillant,برمجيات خبيثه,فيروس,تروجان"],
      ["data-breaches", "Data Breaches", "تسريبات البيانات", "Fuites de données", "data breach,leak,leaked,stolen data,exposed database,credentials,fuite de donnees,violation de donnees,تسريب بيانات,بيانات مسربه,اختراق بيانات"],
      ["network-security", "Network Security", "أمن الشبكات", "Sécurité réseau", "firewall,vpn,router,network security,intrusion,wi-fi,securite reseau,جدار حمايه,امن الشبكات"],
      ["cloud-security", "Cloud Security", "أمن السحابة", "Sécurité du cloud", "cloud security,misconfiguration,s3 bucket,iam,saas security,securite cloud,امن سحابي"],
      ["security-research", "Security Research", "أبحاث الأمن", "Recherche en sécurité", "researchers,security research,proof of concept,bug bounty,disclosure,chercheurs en securite,باحثون امنيون,ابحاث"],
      ["threat-intelligence", "Threat Intelligence", "استخبارات التهديدات", "Renseignement sur les menaces", "threat actor,threat intelligence,campaign,ioc,lazarus,apt28,apt29,fin7,acteur malveillant,جهه تهديد,استخبارات التهديد"],
      ["digital-privacy", "Digital Privacy", "الخصوصية الرقمية", "Vie privée numérique", "privacy,surveillance,tracking,gdpr,encryption,tor,vie privee,chiffrement,خصوصيه,مراقبه,تشفير"],
    ],
  },
  {
    slug: "business", names: ["Business & Finance", "أعمال ومال", "Économie & Finance"],
    kw: "business,economy,economic,finance,company,market,companies,economie,entreprise,marche,اقتصاد,اعمال,شركه,شركات,سوق",
    children: [
      ["global-economy", "Global Economy", "الاقتصاد العالمي", "Économie mondiale", "inflation,gdp,recession,central bank,interest rate,growth,imf,unemployment,croissance,recession,banque centrale,تضخم,ركود,نمو,بنك مركزي,معدل الفائده"],
      ["stock-markets", "Stock Markets", "أسواق الأسهم", "Marchés boursiers", "stocks,shares,wall street,nasdaq,dow,ftse,index,bourse,cac 40,اسهم,بورصه,وول ستريت,مؤشر"],
      ["cryptocurrency", "Cryptocurrency", "العملات الرقمية", "Cryptomonnaies", "bitcoin,ethereum,crypto,cryptocurrency,token,stablecoin,binance,blockchain,cryptomonnaie,بيتكوين,عملات رقميه,ايثريوم,بلوكتشين"],
      ["banking", "Banking", "البنوك", "Banque", "bank,lender,mortgage,loan,credit,banking,banque,pret,بنك,بنوك,قرض,ائتمان"],
      ["investments", "Investments", "الاستثمار", "Investissements", "investment,investor,fund,private equity,ipo,dividend,acquisition,investissement,investisseur,استثمار,مستثمر,صندوق,اكتتاب"],
      ["international-trade", "International Trade", "التجارة الدولية", "Commerce international", "tariff,trade deal,exports,imports,wto,trade war,supply chain,droits de douane,exportations,commerce,رسوم جمركيه,تجاره,صادرات,واردات"],
      ["companies", "Companies", "الشركات", "Entreprises", "earnings,ceo,profit,revenue,layoffs,merger,quarterly results,bankruptcy,bénéfices,resultats,faillite,ارباح,الرئيس التنفيذي,ايرادات,افلاس,استحواذ"],
      ["financial-technology", "Financial Technology", "التكنولوجيا المالية", "Fintech", "fintech,payments,digital bank,paypal,stripe,neobank,mobile money,paiement,مدفوعات,تكنولوجيا ماليه,بنك رقمي"],
    ],
  },
  {
    slug: "science", names: ["Science", "علوم", "Science"],
    kw: "science,scientists,researchers,study,discovery,laboratory,scientifique,etude,decouverte,علماء,علوم,دراسه,اكتشاف,باحثون",
    children: [
      ["space-exploration", "Space Exploration", "استكشاف الفضاء", "Exploration spatiale", "space,nasa,esa,rocket,moon,mars,astronaut,telescope,satellite launch,spacex,orbit,espace,fusee,lune,فضاء,ناسا,صاروخ,القمر,المريخ,رائد فضاء,مسبار"],
      ["physics", "Physics", "الفيزياء", "Physique", "physics,quantum,particle,cern,black hole,gravity,physique,particule,فيزياء,كم,جسيمات,ثقب اسود"],
      ["biology", "Biology", "الأحياء", "Biologie", "biology,species,genome,dna,evolution,fossil,cells,biologie,espece,genome,احياء,جينوم,تطور,حفريات"],
      ["medical-research", "Medical Research", "البحوث الطبية", "Recherche médicale", "clinical trial,study finds,cancer,treatment,researchers found,drug trial,essai clinique,traitement,تجربه سريريه,سرطان,علاج"],
      ["chemistry", "Chemistry", "الكيمياء", "Chimie", "chemistry,molecule,chemical,compound,catalyst,chimie,molecule,كيمياء,جزيء,مركب"],
      ["scientific-discoveries", "Scientific Discoveries", "اكتشافات علمية", "Découvertes scientifiques", "discovery,discovered,breakthrough,new species,archaeology,ancient,decouverte,percee,اكتشاف,اكتشف,اختراق علمي,اثار"],
    ],
  },
  {
    slug: "environment", names: ["Environment", "بيئة", "Environnement"],
    kw: "environment,environmental,nature,ecosystem,pollution,environnement,بيئه,بيئي,تلوث",
    children: [
      ["climate-change", "Climate Change", "تغير المناخ", "Changement climatique", "climate,global warming,emissions,carbon,cop29,cop30,greenhouse,climat,rechauffement,emissions,مناخ,احتباس حراري,انبعاثات,كربون"],
      ["renewable-energy", "Renewable Energy", "الطاقة المتجددة", "Énergies renouvelables", "renewable,solar,wind farm,hydrogen,battery storage,clean energy,energie renouvelable,eolien,طاقه متجدده,شمسيه,رياح,هيدروجين"],
      ["natural-disasters", "Natural Disasters", "الكوارث الطبيعية", "Catastrophes naturelles", "earthquake,flood,hurricane,typhoon,wildfire,tsunami,drought,volcano,cyclone,tornado,seisme,inondation,incendie,séisme,زلزال,فيضان,اعصار,حرائق,تسونامي,جفاف,بركان", true],
      ["wildlife", "Wildlife", "الحياة البرية", "Faune sauvage", "wildlife,endangered,species,elephant,whale,poaching,biodiversity,faune,espece menacee,حياه برية,حيوانات,انقراض,تنوع بيولوجي"],
      ["environmental-protection", "Environmental Protection", "حماية البيئة", "Protection de l'environnement", "conservation,recycling,plastic,deforestation,protected area,protection de l'environnement,recyclage,حمايه البيئه,تدوير,بلاستيك,ازاله الغابات"],
    ],
  },
  {
    slug: "sports", names: ["Sports", "رياضة", "Sports"],
    kw: "sport,sports,match,tournament,championship,league,athlete,coach,score,rencontre,championnat,رياضه,مباراه,بطوله,دوري,لاعب",
    children: [
      ["football", "Football", "كرة القدم", "Football", "football,soccer,premier league,champions league,la liga,fifa,uefa,goal,striker,messi,ronaldo,mbappe,ligue 1,كره القدم,دوري ابطال,هدف,ميسي,رونالدو,صلاح"],
      ["basketball", "Basketball", "كرة السلة", "Basketball", "basketball,nba,lebron,euroleague,dunk,كره السله"],
      ["tennis", "Tennis", "التنس", "Tennis", "tennis,wimbledon,roland garros,us open,atp,wta,djokovic,nadal,alcaraz,grand slam,التنس,ويمبلدون"],
      ["formula-1", "Formula 1", "الفورمولا 1", "Formule 1", "formula 1,f1,grand prix,verstappen,hamilton,ferrari,mclaren,pole position,formule 1,فورمولا 1,جائزه كبرى"],
      ["boxing", "Boxing", "الملاكمة", "Boxe", "boxing,boxer,heavyweight,knockout,wbc,wba,ufc,boxe,ملاكمه,ملاكم"],
      ["other-sports", "Other Sports", "رياضات أخرى", "Autres sports", "cricket,rugby,golf,athletics,cycling,tour de france,olympic,swimming,handball,volleyball,cyclisme,natation,كريكت,جولف,العاب القوى,سباحه"],
    ],
  },
  {
    slug: "entertainment", names: ["Entertainment", "ترفيه", "Divertissement"],
    kw: "entertainment,celebrity,festival,show,culture,divertissement,celebrite,ترفيه,مشاهير,مهرجان",
    children: [
      ["movies", "Movies", "أفلام", "Cinéma", "film,movie,box office,oscar,cinema,director,actor,actress,hollywood,cannes,cinema,acteur,realisateur,فيلم,سينما,اوسكار,ممثل,مخرج"],
      ["music", "Music", "موسيقى", "Musique", "album,singer,concert,song,grammy,band,tour,rapper,musique,chanteur,chanson,موسيقى,مغني,حفل,البوم,اغنيه"],
      ["gaming", "Gaming", "ألعاب الفيديو", "Jeux vidéo", "video game,gaming,playstation,xbox,nintendo,steam,esports,gamer,jeu video,ألعاب فيديو,العاب,بلايستيشن"],
      ["television", "Television", "تلفزيون", "Télévision", "tv series,television,netflix,streaming,episode,season finale,sitcom,serie,television,مسلسل,تلفزيون,نتفليكس,حلقه"],
      ["digital-entertainment", "Digital Entertainment", "الترفيه الرقمي", "Divertissement numérique", "youtube,tiktok,influencer,podcast,streamer,viral,social media,influenceur,يوتيوب,تيك توك,مؤثر,بودكاست"],
    ],
  },
  {
    slug: "health", names: ["Health", "صحة", "Santé"],
    kw: "health,medical,hospital,doctors,patients,disease,sante,medecin,hopital,maladie,صحه,طبي,مستشفى,مرضى,مرض",
    children: [
      ["medical-research", "Medical Research", "البحوث الطبية", "Recherche médicale", "clinical trial,study,cancer,treatment,therapy,vaccine trial,essai,traitement,تجربه سريريه,علاج,دراسه طبيه"],
      ["public-health", "Public Health", "الصحة العامة", "Santé publique", "outbreak,epidemic,pandemic,virus,vaccination,who warns,cholera,measles,bird flu,mpox,epidemie,pandemie,vaccin,choléra,وباء,جائحه,لقاح,كوليرا,انفلونزا الطيور", true],
      ["healthcare-technology", "Healthcare Technology", "تكنولوجيا الرعاية الصحية", "Technologie de santé", "digital health,telemedicine,medical device,health app,wearable health,sante numerique,telemedecine,صحه رقميه,جهاز طبي"],
      ["health-policy", "Health Policy", "السياسة الصحية", "Politique de santé", "health policy,nhs,medicare,health insurance,drug prices,health minister,politique de sante,assurance maladie,سياسه صحيه,تامين صحي,وزير الصحه"],
    ],
  },
];

/** [key, name, feedUrl, websiteUrl, region, country, language, categorySlug, reliability] */
type SrcRow = [string, string, string, string, string, string | null, string, string, string];
const SOURCES: SrcRow[] = [
  ["bbc-world", "BBC News – World", "https://feeds.bbci.co.uk/news/world/rss.xml", "https://www.bbc.com/news/world", "europe", "GB", "en", "world", "high"],
  ["bbc-business", "BBC News – Business", "https://feeds.bbci.co.uk/news/business/rss.xml", "https://www.bbc.com/news/business", "europe", "GB", "en", "business", "high"],
  ["bbc-technology", "BBC News – Technology", "https://feeds.bbci.co.uk/news/technology/rss.xml", "https://www.bbc.com/news/technology", "europe", "GB", "en", "technology", "high"],
  ["bbc-science", "BBC News – Science & Environment", "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml", "https://www.bbc.com/news/science_and_environment", "europe", "GB", "en", "science", "high"],
  ["bbc-health", "BBC News – Health", "https://feeds.bbci.co.uk/news/health/rss.xml", "https://www.bbc.com/news/health", "europe", "GB", "en", "health", "high"],
  ["bbc-entertainment", "BBC News – Entertainment & Arts", "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml", "https://www.bbc.com/news/entertainment_and_arts", "europe", "GB", "en", "entertainment", "high"],
  ["bbc-sport", "BBC Sport", "https://feeds.bbci.co.uk/sport/rss.xml", "https://www.bbc.com/sport", "europe", "GB", "en", "sports", "high"],
  ["bbc-arabic", "BBC News عربي", "https://feeds.bbci.co.uk/arabic/rss.xml", "https://www.bbc.com/arabic", "middle-east", "GB", "ar", "world", "high"],
  ["aljazeera-en", "Al Jazeera English", "https://www.aljazeera.com/xml/rss/all.xml", "https://www.aljazeera.com", "middle-east", "QA", "en", "world", "medium"],
  ["france24-en", "France 24 (English)", "https://www.france24.com/en/rss", "https://www.france24.com/en/", "europe", "FR", "en", "world", "high"],
  ["france24-fr", "France 24 (Français)", "https://www.france24.com/fr/rss", "https://www.france24.com/fr/", "europe", "FR", "fr", "world", "high"],
  ["france24-ar", "فرانس 24", "https://www.france24.com/ar/rss", "https://www.france24.com/ar/", "europe", "FR", "ar", "world", "high"],
  ["un-news-en", "UN News (English)", "https://news.un.org/feed/subscribe/en/news/all/rss.xml", "https://news.un.org/en/", "global", null, "en", "world", "high"],
  ["un-news-fr", "ONU Info (Français)", "https://news.un.org/feed/subscribe/fr/news/all/rss.xml", "https://news.un.org/fr/", "global", null, "fr", "world", "high"],
  ["un-news-ar", "أخبار الأمم المتحدة", "https://news.un.org/feed/subscribe/ar/news/all/rss.xml", "https://news.un.org/ar/", "global", null, "ar", "world", "high"],
  ["dw-en", "Deutsche Welle", "https://rss.dw.com/rdf/rss-en-all", "https://www.dw.com/en/", "europe", "DE", "en", "world", "high"],
  ["guardian-world", "The Guardian – World", "https://www.theguardian.com/world/rss", "https://www.theguardian.com/world", "europe", "GB", "en", "world", "high"],
  ["npr-news", "NPR News", "https://feeds.npr.org/1001/rss.xml", "https://www.npr.org/sections/news/", "north-america", "US", "en", "world", "high"],
  ["rfi-fr", "RFI (Français)", "https://www.rfi.fr/fr/rss", "https://www.rfi.fr/fr/", "europe", "FR", "fr", "world", "high"],
  ["lemonde-fr", "Le Monde – À la une", "https://www.lemonde.fr/rss/une.xml", "https://www.lemonde.fr", "europe", "FR", "fr", "world", "high"],
  ["ars-technica", "Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "https://arstechnica.com", "north-america", "US", "en", "technology", "high"],
  ["the-hacker-news", "The Hacker News", "https://feeds.feedburner.com/TheHackersNews", "https://thehackernews.com", "global", null, "en", "cybersecurity", "medium"],
  ["krebs", "Krebs on Security", "https://krebsonsecurity.com/feed/", "https://krebsonsecurity.com", "north-america", "US", "en", "cybersecurity", "high"],
  ["bleepingcomputer", "BleepingComputer", "https://www.bleepingcomputer.com/feed/", "https://www.bleepingcomputer.com", "north-america", "US", "en", "cybersecurity", "medium"],
  ["nasa", "NASA", "https://www.nasa.gov/feed/", "https://www.nasa.gov", "north-america", "US", "en", "science", "high"],
];

export async function ensureSeed(): Promise<void> {
  if (await getRaw<boolean>("seeded_v1", false)) return;
  await db.transaction(async (tx) => {
    let order = 0;
    for (const p of TREE) {
      const [row] = await tx
        .insert(categories)
        .values({ slug: p.slug, names: { en: p.names[0], ar: p.names[1], fr: p.names[2] }, keywords: p.kw.split(","), sortOrder: order++ })
        .onConflictDoNothing()
        .returning({ id: categories.id });
      const parentId = row?.id ?? (await tx.select({ id: categories.id }).from(categories).where(eq(categories.slug, p.slug)).limit(1))[0]?.id;
      if (!parentId) continue;
      let c = 0;
      for (const [slug, en, ar, fr, kw, sensitive] of p.children) {
        await tx
          .insert(categories)
          .values({ parentId, slug, names: { en, ar, fr }, keywords: kw.split(","), sensitive: Boolean(sensitive), sortOrder: c++ })
          .onConflictDoNothing();
      }
    }
    for (const [key, name, feedUrl, websiteUrl, region, country, language, category, reliability] of SOURCES) {
      await tx.insert(sources).values({ key, name, feedUrl, websiteUrl, region, country, language, category, reliability, type: "rss" }).onConflictDoNothing();
    }
  });
  await setRaw("seeded_v1", true);
}
