/**
 * Small gazetteers used by the heuristic entity extractor and geographic navigation.
 * Format: code | region | aliases (English, French, Arabic – "," separated)
 * Matching is done on normalised text (lower-case, de-accented, Arabic letter-folded).
 */
const COUNTRY_ROWS = `
US|north-america|united states,usa,u s,american,washington,etats unis,états-unis,امريكا,الولايات المتحده,امريكي
CA|north-america|canada,canadian,canadien,كندا
MX|north-america|mexico,mexican,mexique,المكسيك
BR|south-america|brazil,brazilian,bresil,brésil,البرازيل
AR|south-america|argentina,argentine,الارجنتين
CO|south-america|colombia,colombie,كولومبيا
VE|south-america|venezuela,fenezuela,فنزويلا
CL|south-america|chile,chili,تشيلي
PE|south-america|peru,perou,بيرو
GB|europe|united kingdom,britain,british,england,london,uk,royaume uni,المملكه المتحده,بريطانيا,لندن
FR|europe|france,french,paris,francais,فرنسا,باريس
DE|europe|germany,german,berlin,allemagne,المانيا,برلين
IT|europe|italy,italian,rome,italie,ايطاليا,روما
ES|europe|spain,spanish,madrid,espagne,اسبانيا
PT|europe|portugal,lisbon,البرتغال
NL|europe|netherlands,dutch,pays bas,هولندا
BE|europe|belgium,brussels,belgique,بلجيكا
CH|europe|switzerland,swiss,suisse,سويسرا
SE|europe|sweden,swedish,suede,السويد
NO|europe|norway,norwegian,norvege,النرويج
PL|europe|poland,polish,pologne,بولندا
UA|europe|ukraine,ukrainian,kyiv,kiev,ukrainien,اوكرانيا,كييف
RU|europe|russia,russian,moscow,kremlin,russie,روسيا,موسكو,الكرملين
GR|europe|greece,greek,athens,grece,اليونان
TR|middle-east|turkey,turkish,ankara,turquie,تركيا,انقره
IL|middle-east|israel,israeli,tel aviv,jerusalem,اسرائيل,اسرائيلي,القدس
PS|middle-east|palestine,palestinian,gaza,west bank,palestinien,cisjordanie,فلسطين,غزه,الضفه الغربيه,فلسطيني
LB|middle-east|lebanon,lebanese,beirut,liban,لبنان,بيروت
SY|middle-east|syria,syrian,damascus,syrie,سوريا,دمشق
IQ|middle-east|iraq,iraqi,baghdad,irak,العراق,بغداد
IR|middle-east|iran,iranian,tehran,teheran,ايران,طهران
SA|middle-east|saudi arabia,saudi,riyadh,arabie saoudite,السعوديه,الرياض
AE|middle-east|united arab emirates,uae,emirates,dubai,abu dhabi,emirats,الامارات,دبي,ابوظبي
QA|middle-east|qatar,doha,قطر,الدوحه
YE|middle-east|yemen,houthi,houthis,yemen,اليمن,الحوثي,الحوثيين
JO|middle-east|jordan,amman,jordanie,الاردن,عمان
KW|middle-east|kuwait,koweit,الكويت
EG|africa|egypt,egyptian,cairo,egypte,مصر,القاهره,مصري
LY|africa|libya,libyan,libye,ليبيا
TN|africa|tunisia,tunisian,tunisie,تونس
DZ|africa|algeria,algerian,algerie,الجزائر
MA|africa|morocco,moroccan,maroc,المغرب,الرباط
SD|africa|sudan,sudanese,soudan,khartoum,السودان,الخرطوم
ET|africa|ethiopia,ethiopian,ethiopie,اثيوبيا
NG|africa|nigeria,nigerian,nigeria,نيجيريا
ZA|africa|south africa,south african,afrique du sud,جنوب افريقيا
KE|africa|kenya,kenyan,nairobi,كينيا
CD|africa|democratic republic of congo,drc,dr congo,rdc,congo kinshasa,الكونغو
SO|africa|somalia,somali,somalie,الصومال
ML|africa|mali,malian,مالي
CN|asia|china,chinese,beijing,chine,الصين,بكين,صيني
JP|asia|japan,japanese,tokyo,japon,اليابان,طوكيو
KR|asia|south korea,korean,seoul,coree du sud,كوريا الجنوبيه,سيول
KP|asia|north korea,pyongyang,coree du nord,كوريا الشماليه
IN|asia|india,indian,delhi,mumbai,inde,الهند,نيودلهي
PK|asia|pakistan,pakistani,islamabad,باكستان
AF|asia|afghanistan,afghan,kabul,taliban,افغانستان,طالبان
BD|asia|bangladesh,dhaka,بنغلاديش
ID|asia|indonesia,indonesian,jakarta,indonesie,اندونيسيا
PH|asia|philippines,manila,filipino,الفلبين
VN|asia|vietnam,vietnamese,hanoi,فيتنام
TH|asia|thailand,thai,bangkok,thailande,تايلاند
MM|asia|myanmar,burma,birmanie,ميانمار
TW|asia|taiwan,taipei,taiwanese,تايوان
SG|asia|singapore,singapour,سنغافوره
AU|oceania|australia,australian,sydney,canberra,australie,استراليا
NZ|oceania|new zealand,zealand,nouvelle zelande,نيوزيلندا
`;

export interface CountryInfo {
  code: string;
  region: string;
  aliases: string[];
}

export const COUNTRIES: CountryInfo[] = COUNTRY_ROWS.trim()
  .split("\n")
  .map((row) => {
    const [code, region, aliases] = row.split("|");
    return { code, region, aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean) };
  });

export const COUNTRY_REGION: Record<string, string> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c.region]));

/** Canonical English display names (for non-translated UI use via Intl.DisplayNames at runtime). */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export const KNOWN_ORGANIZATIONS = [
  "United Nations", "UN", "NATO", "European Union", "EU", "WHO", "World Health Organization", "IMF", "World Bank", "OPEC", "WTO", "UNICEF",
  "UNHCR", "ICC", "Red Cross", "Amnesty International", "Human Rights Watch", "G7", "G20", "BRICS", "FIFA", "UEFA", "NASA", "ESA", "SpaceX",
  "Google", "Microsoft", "Apple", "Amazon", "Meta", "OpenAI", "Nvidia", "Tesla", "Intel", "Samsung", "Huawei", "TikTok", "Anthropic", "Netflix",
  "Reuters", "Interpol", "FBI", "CIA", "Pentagon", "Hamas", "Hezbollah", "Federal Reserve", "ECB",
  "الأمم المتحدة", "الاتحاد الأوروبي", "حلف الناتو", "منظمة الصحة العالمية", "صندوق النقد الدولي", "الجامعة العربية",
  "Nations unies", "Union européenne", "OMS", "OTAN", "FMI", "Banque mondiale",
];

export const KNOWN_TECHNOLOGIES = [
  "artificial intelligence", "AI", "machine learning", "chatbot", "ChatGPT", "LLM", "quantum", "blockchain", "bitcoin", "ethereum", "5G", "6G",
  "robot", "drone", "semiconductor", "chip", "cloud", "ransomware", "malware", "phishing", "zero-day", "encryption", "satellite", "electric vehicle",
  "solar", "battery", "hydrogen", "Linux", "Android", "iOS", "Windows", "Chrome", "Kubernetes", "open source",
  "intelligence artificielle", "apprentissage automatique", "puce", "satellite", "الذكاء الاصطناعي", "الذكاء الإصطناعي", "الروبوت", "البلوكتشين", "فيروس", "برمجيات خبيثة",
];

export const INDUSTRIES: Record<string, string[]> = {
  energy: ["oil", "gas", "opec", "energy", "pipeline", "نفط", "غاز", "طاقه", "petrole", "energie"],
  finance: ["bank", "stocks", "inflation", "interest rate", "bourse", "banque", "بنك", "اسهم", "تضخم"],
  healthcare: ["hospital", "vaccine", "drug", "outbreak", "hopital", "vaccin", "مستشفى", "لقاح", "وباء"],
  defense: ["military", "missile", "troops", "army", "armee", "militaire", "جيش", "صواريخ", "قوات"],
  transport: ["airline", "flight", "railway", "shipping", "vol", "avion", "طيران", "شحن"],
  technology: ["software", "startup", "chip", "app", "logiciel", "تطبيق", "برمجيات"],
  agriculture: ["farm", "crop", "wheat", "agriculture", "ble", "زراعه", "قمح"],
};
