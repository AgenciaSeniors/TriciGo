// The countries a card can be from, and the one a phone number says (TG-491).
//
// NETOPIA asks for the billing country of every payment, as an ISO number. Until TG-491 we sent
// Romania for everybody. Now it is the one the person chose or, from an app that does not ask yet,
// the one of the phone their account confirmed.
//
// COPIED in supabase/functions/_shared/billing-country.ts (Deno does not import this package), all
// of it after this comment. billing-country.test.ts compares the two texts: change them together.
//
// Data: ISO 3166-1 (iso-codes), CLDR names, calling codes and area codes of libphonenumber. The six
// territories nobody lives in are left out. The apps need the names here: Hermes has no Intl.DisplayNames.

/** alpha-2 | ISO 3166-1 numeric | calling code | English | Spanish | Portuguese.
 *  No calling code: it shares another country's, see countryOfPhone. */
const TABLE = `
AD|020|376|Andorra|Andorra|Andorra
AE|784|971|United Arab Emirates|Emiratos Árabes Unidos|Emirados Árabes Unidos
AF|004|93|Afghanistan|Afganistán|Afeganistão
AG|028||Antigua & Barbuda|Antigua y Barbuda|Antígua e Barbuda
AI|660||Anguilla|Anguila|Anguila
AL|008|355|Albania|Albania|Albânia
AM|051|374|Armenia|Armenia|Armênia
AO|024|244|Angola|Angola|Angola
AR|032|54|Argentina|Argentina|Argentina
AS|016||American Samoa|Samoa Americana|Samoa Americana
AT|040|43|Austria|Austria|Áustria
AU|036|61|Australia|Australia|Austrália
AW|533|297|Aruba|Aruba|Aruba
AX|248||Åland Islands|Islas Aland|Ilhas Aland
AZ|031|994|Azerbaijan|Azerbaiyán|Azerbaijão
BA|070|387|Bosnia & Herzegovina|Bosnia y Herzegovina|Bósnia e Herzegovina
BB|052||Barbados|Barbados|Barbados
BD|050|880|Bangladesh|Bangladés|Bangladesh
BE|056|32|Belgium|Bélgica|Bélgica
BF|854|226|Burkina Faso|Burkina Faso|Burquina Faso
BG|100|359|Bulgaria|Bulgaria|Bulgária
BH|048|973|Bahrain|Baréin|Barein
BI|108|257|Burundi|Burundi|Burundi
BJ|204|229|Benin|Benín|Benin
BL|652||St. Barthélemy|San Bartolomé|São Bartolomeu
BM|060||Bermuda|Bermudas|Bermudas
BN|096|673|Brunei|Brunéi|Brunei
BO|068|591|Bolivia|Bolivia|Bolívia
BQ|535||Caribbean Netherlands|Caribe neerlandés|Países Baixos Caribenhos
BR|076|55|Brazil|Brasil|Brasil
BS|044||Bahamas|Bahamas|Bahamas
BT|064|975|Bhutan|Bután|Butão
BW|072|267|Botswana|Botsuana|Botsuana
BY|112|375|Belarus|Bielorrusia|Bielorrússia
BZ|084|501|Belize|Belice|Belize
CA|124||Canada|Canadá|Canadá
CC|166||Cocos (Keeling) Islands|Islas Cocos|Ilhas Cocos (Keeling)
CD|180|243|Democratic Republic of the Congo|República Democrática del Congo|República Democrática do Congo
CF|140|236|Central African Republic|República Centroafricana|República Centro-Africana
CG|178|242|Republic of the Congo|República del Congo|República do Congo
CH|756|41|Switzerland|Suiza|Suíça
CI|384|225|Côte d'Ivoire|Côte d'Ivoire|Costa do Marfim
CK|184|682|Cook Islands|Islas Cook|Ilhas Cook
CL|152|56|Chile|Chile|Chile
CM|120|237|Cameroon|Camerún|Camarões
CN|156|86|China|China|China
CO|170|57|Colombia|Colombia|Colômbia
CR|188|506|Costa Rica|Costa Rica|Costa Rica
CU|192|53|Cuba|Cuba|Cuba
CV|132|238|Cape Verde|Cabo Verde|Cabo Verde
CW|531|599|Curaçao|Curazao|Curaçao
CX|162||Christmas Island|Isla de Navidad|Ilha Christmas
CY|196|357|Cyprus|Chipre|Chipre
CZ|203|420|Czechia|Chequia|Tchéquia
DE|276|49|Germany|Alemania|Alemanha
DJ|262|253|Djibouti|Yibuti|Djibuti
DK|208|45|Denmark|Dinamarca|Dinamarca
DM|212||Dominica|Dominica|Dominica
DO|214||Dominican Republic|República Dominicana|República Dominicana
DZ|012|213|Algeria|Argelia|Argélia
EC|218|593|Ecuador|Ecuador|Equador
EE|233|372|Estonia|Estonia|Estônia
EG|818|20|Egypt|Egipto|Egito
EH|732||Western Sahara|Sáhara Occidental|Saara Ocidental
ER|232|291|Eritrea|Eritrea|Eritreia
ES|724|34|Spain|España|Espanha
ET|231|251|Ethiopia|Etiopía|Etiópia
FI|246|358|Finland|Finlandia|Finlândia
FJ|242|679|Fiji|Fiyi|Fiji
FK|238|500|Falkland Islands|Islas Malvinas|Ilhas Malvinas
FM|583|691|Micronesia|Micronesia|Micronésia
FO|234|298|Faroe Islands|Islas Feroe|Ilhas Faroé
FR|250|33|France|Francia|França
GA|266|241|Gabon|Gabón|Gabão
GB|826|44|United Kingdom|Reino Unido|Reino Unido
GD|308||Grenada|Granada|Granada
GE|268|995|Georgia|Georgia|Geórgia
GF|254|594|French Guiana|Guayana Francesa|Guiana Francesa
GG|831||Guernsey|Guernesey|Guernsey
GH|288|233|Ghana|Ghana|Gana
GI|292|350|Gibraltar|Gibraltar|Gibraltar
GL|304|299|Greenland|Groenlandia|Groenlândia
GM|270|220|Gambia|Gambia|Gâmbia
GN|324|224|Guinea|Guinea|Guiné
GP|312|590|Guadeloupe|Guadalupe|Guadalupe
GQ|226|240|Equatorial Guinea|Guinea Ecuatorial|Guiné Equatorial
GR|300|30|Greece|Grecia|Grécia
GT|320|502|Guatemala|Guatemala|Guatemala
GU|316||Guam|Guam|Guam
GW|624|245|Guinea-Bissau|Guinea-Bisáu|Guiné-Bissau
GY|328|592|Guyana|Guyana|Guiana
HK|344|852|Hong Kong|Hong Kong|Hong Kong
HN|340|504|Honduras|Honduras|Honduras
HR|191|385|Croatia|Croacia|Croácia
HT|332|509|Haiti|Haití|Haiti
HU|348|36|Hungary|Hungría|Hungria
ID|360|62|Indonesia|Indonesia|Indonésia
IE|372|353|Ireland|Irlanda|Irlanda
IL|376|972|Israel|Israel|Israel
IM|833||Isle of Man|Isla de Man|Ilha de Man
IN|356|91|India|India|Índia
IO|086|246|British Indian Ocean Territory|Territorio Británico del Océano Índico|Território Britânico do Oceano Índico
IQ|368|964|Iraq|Irak|Iraque
IR|364|98|Iran|Irán|Irã
IS|352|354|Iceland|Islandia|Islândia
IT|380|39|Italy|Italia|Itália
JE|832||Jersey|Jersey|Jersey
JM|388||Jamaica|Jamaica|Jamaica
JO|400|962|Jordan|Jordania|Jordânia
JP|392|81|Japan|Japón|Japão
KE|404|254|Kenya|Kenia|Quênia
KG|417|996|Kyrgyzstan|Kirguistán|Quirguistão
KH|116|855|Cambodia|Camboya|Camboja
KI|296|686|Kiribati|Kiribati|Quiribati
KM|174|269|Comoros|Comoras|Comores
KN|659||St. Kitts & Nevis|San Cristóbal y Nieves|São Cristóvão e Névis
KP|408|850|North Korea|Corea del Norte|Coreia do Norte
KR|410|82|South Korea|Corea del Sur|Coreia do Sul
KW|414|965|Kuwait|Kuwait|Kuwait
KY|136||Cayman Islands|Islas Caimán|Ilhas Cayman
KZ|398||Kazakhstan|Kazajistán|Cazaquistão
LA|418|856|Laos|Laos|Laos
LB|422|961|Lebanon|Líbano|Líbano
LC|662||St. Lucia|Santa Lucía|Santa Lúcia
LI|438|423|Liechtenstein|Liechtenstein|Liechtenstein
LK|144|94|Sri Lanka|Sri Lanka|Sri Lanka
LR|430|231|Liberia|Liberia|Libéria
LS|426|266|Lesotho|Lesoto|Lesoto
LT|440|370|Lithuania|Lituania|Lituânia
LU|442|352|Luxembourg|Luxemburgo|Luxemburgo
LV|428|371|Latvia|Letonia|Letônia
LY|434|218|Libya|Libia|Líbia
MA|504|212|Morocco|Marruecos|Marrocos
MC|492|377|Monaco|Mónaco|Mônaco
MD|498|373|Moldova|Moldavia|Moldávia
ME|499|382|Montenegro|Montenegro|Montenegro
MF|663||St. Martin|San Martín|São Martinho
MG|450|261|Madagascar|Madagascar|Madagascar
MH|584|692|Marshall Islands|Islas Marshall|Ilhas Marshall
MK|807|389|North Macedonia|Macedonia del Norte|Macedônia do Norte
ML|466|223|Mali|Mali|Mali
MM|104|95|Myanmar (Burma)|Myanmar (Birmania)|Mianmar (Birmânia)
MN|496|976|Mongolia|Mongolia|Mongólia
MO|446|853|Macao|Macao|Macau
MP|580||Northern Mariana Islands|Islas Marianas del Norte|Ilhas Marianas do Norte
MQ|474|596|Martinique|Martinica|Martinica
MR|478|222|Mauritania|Mauritania|Mauritânia
MS|500||Montserrat|Montserrat|Montserrat
MT|470|356|Malta|Malta|Malta
MU|480|230|Mauritius|Mauricio|Maurício
MV|462|960|Maldives|Maldivas|Maldivas
MW|454|265|Malawi|Malaui|Malaui
MX|484|52|Mexico|México|México
MY|458|60|Malaysia|Malasia|Malásia
MZ|508|258|Mozambique|Mozambique|Moçambique
NA|516|264|Namibia|Namibia|Namíbia
NC|540|687|New Caledonia|Nueva Caledonia|Nova Caledônia
NE|562|227|Niger|Níger|Níger
NF|574|672|Norfolk Island|Isla Norfolk|Ilha Norfolk
NG|566|234|Nigeria|Nigeria|Nigéria
NI|558|505|Nicaragua|Nicaragua|Nicarágua
NL|528|31|Netherlands|Países Bajos|Países Baixos
NO|578|47|Norway|Noruega|Noruega
NP|524|977|Nepal|Nepal|Nepal
NR|520|674|Nauru|Nauru|Nauru
NU|570|683|Niue|Niue|Niue
NZ|554|64|New Zealand|Nueva Zelanda|Nova Zelândia
OM|512|968|Oman|Omán|Omã
PA|591|507|Panama|Panamá|Panamá
PE|604|51|Peru|Perú|Peru
PF|258|689|French Polynesia|Polinesia Francesa|Polinésia Francesa
PG|598|675|Papua New Guinea|Papúa Nueva Guinea|Papua-Nova Guiné
PH|608|63|Philippines|Filipinas|Filipinas
PK|586|92|Pakistan|Pakistán|Paquistão
PL|616|48|Poland|Polonia|Polônia
PM|666|508|St. Pierre & Miquelon|San Pedro y Miquelón|São Pedro e Miquelão
PN|612||Pitcairn Islands|Islas Pitcairn|Ilhas Pitcairn
PR|630||Puerto Rico|Puerto Rico|Porto Rico
PS|275|970|Palestinian Territories|Territorios Palestinos|Territórios palestinos
PT|620|351|Portugal|Portugal|Portugal
PW|585|680|Palau|Palaos|Palau
PY|600|595|Paraguay|Paraguay|Paraguai
QA|634|974|Qatar|Catar|Catar
RE|638|262|Réunion|Reunión|Reunião
RO|642|40|Romania|Rumanía|Romênia
RS|688|381|Serbia|Serbia|Sérvia
RU|643|7|Russia|Rusia|Rússia
RW|646|250|Rwanda|Ruanda|Ruanda
SA|682|966|Saudi Arabia|Arabia Saudí|Arábia Saudita
SB|090|677|Solomon Islands|Islas Salomón|Ilhas Salomão
SC|690|248|Seychelles|Seychelles|Seicheles
SD|729|249|Sudan|Sudán|Sudão
SE|752|46|Sweden|Suecia|Suécia
SG|702|65|Singapore|Singapur|Singapura
SH|654|290|St. Helena|Santa Elena|Santa Helena
SI|705|386|Slovenia|Eslovenia|Eslovênia
SJ|744||Svalbard & Jan Mayen|Svalbard y Jan Mayen|Svalbard e Jan Mayen
SK|703|421|Slovakia|Eslovaquia|Eslováquia
SL|694|232|Sierra Leone|Sierra Leona|Serra Leoa
SM|674|378|San Marino|San Marino|San Marino
SN|686|221|Senegal|Senegal|Senegal
SO|706|252|Somalia|Somalia|Somália
SR|740|597|Suriname|Surinam|Suriname
SS|728|211|South Sudan|Sudán del Sur|Sudão do Sul
ST|678|239|São Tomé & Príncipe|Santo Tomé y Príncipe|São Tomé e Príncipe
SV|222|503|El Salvador|El Salvador|El Salvador
SX|534||Sint Maarten|Sint Maarten|Sint Maarten
SY|760|963|Syria|Siria|Síria
SZ|748|268|Eswatini|Esuatini|Essuatíni
TC|796||Turks & Caicos Islands|Islas Turcas y Caicos|Ilhas Turcas e Caicos
TD|148|235|Chad|Chad|Chade
TG|768|228|Togo|Togo|Togo
TH|764|66|Thailand|Tailandia|Tailândia
TJ|762|992|Tajikistan|Tayikistán|Tadjiquistão
TK|772|690|Tokelau|Tokelau|Tokelau
TL|626|670|Timor-Leste|Timor-Leste|Timor-Leste
TM|795|993|Turkmenistan|Turkmenistán|Turcomenistão
TN|788|216|Tunisia|Túnez|Tunísia
TO|776|676|Tonga|Tonga|Tonga
TR|792|90|Türkiye|Turquía|Turquia
TT|780||Trinidad & Tobago|Trinidad y Tobago|Trinidad e Tobago
TV|798|688|Tuvalu|Tuvalu|Tuvalu
TW|158|886|Taiwan|Taiwán|Taiwan
TZ|834|255|Tanzania|Tanzania|Tanzânia
UA|804|380|Ukraine|Ucrania|Ucrânia
UG|800|256|Uganda|Uganda|Uganda
US|840|1|United States|Estados Unidos|Estados Unidos
UY|858|598|Uruguay|Uruguay|Uruguai
UZ|860|998|Uzbekistan|Uzbekistán|Uzbequistão
VA|336||Vatican City|Ciudad del Vaticano|Cidade do Vaticano
VC|670||St. Vincent & Grenadines|San Vicente y las Granadinas|São Vicente e Granadinas
VE|862|58|Venezuela|Venezuela|Venezuela
VG|092||British Virgin Islands|Islas Vírgenes Británicas|Ilhas Virgens Britânicas
VI|850||U.S. Virgin Islands|Islas Vírgenes de EE. UU.|Ilhas Virgens Americanas
VN|704|84|Vietnam|Vietnam|Vietnã
VU|548|678|Vanuatu|Vanuatu|Vanuatu
WF|876|681|Wallis & Futuna|Wallis y Futuna|Wallis e Futuna
WS|882|685|Samoa|Samoa|Samoa
YE|887|967|Yemen|Yemen|Iêmen
YT|175||Mayotte|Mayotte|Mayotte
ZA|710|27|South Africa|Sudáfrica|África do Sul
ZM|894|260|Zambia|Zambia|Zâmbia
ZW|716|263|Zimbabwe|Zimbabue|Zimbábue
`;

export type CountryLanguage = 'en' | 'es' | 'pt';

export interface BillingCountry {
  /** ISO 3166-1 alpha-2: what the apps send. */
  code: string;
  /** ISO 3166-1 numeric: what NETOPIA asks for. */
  numeric: number;
  name: Record<CountryLanguage, string>;
}

const BY_CODE = new Map<string, BillingCountry>();
const BY_CALLING_CODE = new Map<string, string>();
for (const row of TABLE.trim().split('\n')) {
  const [code = '', numeric = '', calling = '', en = '', es = '', pt = ''] = row.split('|');
  BY_CODE.set(code, { code, numeric: Number(numeric), name: { en, es, pt } });
  if (calling) BY_CALLING_CODE.set(calling, code);
}

/** Every country a card can be from. */
export const BILLING_COUNTRIES: readonly BillingCountry[] = [...BY_CODE.values()];

/** The country with this alpha-2 code, or null: nothing else is one, "cu" and 192 included. */
export function billingCountry(code: unknown): BillingCountry | null {
  return typeof code === 'string' ? BY_CODE.get(code) ?? null : null;
}

/** The numbers that start with 1 and are not from the United States, by area code. */
const NORTH_AMERICA: Record<string, string> = {
  CA: '204 226 236 249 250 257 263 273 289 306 343 354 365 367 368 382 403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581 584 587 600 604 613 622 633 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942',
  BS: '242',
  BB: '246',
  AI: '264',
  AG: '268',
  VG: '284',
  VI: '340',
  KY: '345',
  BM: '441',
  GD: '473',
  TC: '649',
  JM: '658 876',
  MS: '664',
  MP: '670',
  GU: '671',
  AS: '684',
  SX: '721',
  LC: '758',
  DM: '767',
  VC: '784',
  PR: '787 939',
  DO: '809 829 849',
  TT: '868',
  KN: '869',
};
const BY_AREA = new Map(Object.entries(NORTH_AMERICA).flatMap(([code, areas]) => areas.split(' ').map((area) => [area, code] as const)));

/** The territories with numbers of their own inside the code of another country: how those numbers start. */
const TERRITORIES: [string, string[]][] = [
  ['GG', ['441481', '447781', '447839', '4479111', '4479117']],
  ['IM', ['441624', '447524', '447624', '447924', '4474576']],
  ['JE', ['441534', '447509', '447797', '447829', '447937', '4477003', '4477007', '4477008']],
  ['YT', ['262269', '262639']],
  ['BQ', ['5993', '5994', '5997']],
];
/** Guadeloupe, St. Barthélemy and St. Martin have the same mobile numbers: nothing says which one it is. */
const UNTOLD = ['590'];

/**
 * The country of a phone number, as an alpha-2 code, or null when the number does not say it.
 *
 * Reads "+5355550101", the same without the "+" (as GoTrue keeps it), and a Cuban number with no code
 * (8 digits, 2 to 7 first). The territories that share the code of another country are told apart by the
 * digits that follow (TERRITORIES, 1 and 7). The mobile numbers of Åland, Svalbard, the Vatican, Western
 * Sahara, Christmas, Cocos and Pitcairn are plain numbers of Finland, Norway, Italy, Morocco, Australia
 * and New Zealand, and count as theirs.
 */
export function countryOfPhone(phone: string | null | undefined): string | null {
  const text = (phone ?? '').trim();
  const digits = text.replace(/\D/g, '');
  if (!text.startsWith('+') && /^[2-7]\d{7}$/.test(digits)) return 'CU';
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  if (digits.startsWith('1')) return digits.length === 11 ? BY_AREA.get(digits.slice(1, 4)) ?? 'US' : null;
  if (digits.startsWith('77')) return 'KZ';
  if (UNTOLD.some((start) => digits.startsWith(start))) return null;
  const territory = TERRITORIES.find(([, starts]) => starts.some((start) => digits.startsWith(start)));
  if (territory) return territory[0];
  for (const length of [3, 2, 1]) {
    const code = BY_CALLING_CODE.get(digits.slice(0, length));
    if (code) return code;
  }
  return null;
}

/**
 * The phone that whoever pays with a card wrote, in E.164 (the + and the code of the country), or null. NETOPIA's page
 * asks the person for a phone when none comes (sandbox, 2027-01-02). It can be any phone they answer, a landline too:
 * not the rule of a contact, which has to get an SMS. A Cuban number has eight digits after the 53, and the page takes
 * 15 characters at most.
 */
export function typedPhone(raw: unknown): string | null {
  const phone = typeof raw === 'string' ? raw.replace(/[\s().-]/g, '') : '';
  return /^\+(?:53[2-7]\d{7}|(?!53)[1-9]\d{7,13})$/.test(phone) ? phone : null;
}
