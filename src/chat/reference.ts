/**
 * Countries and currencies for pickers: codes, English names and each country's main currency.
 * Names come from Intl so they need no upkeep; the country → currency map is ours.
 */

/** ISO 3166-1 alpha-2 → ISO 4217 main currency. Antarctica is left out. */
const COUNTRY_CURRENCY: Record<string, string> = Object.fromEntries(
  `AD:EUR AE:AED AF:AFN AG:XCD AI:XCD AL:ALL AM:AMD AO:AOA AR:ARS AS:USD AT:EUR AU:AUD AW:AWG
  AX:EUR AZ:AZN BA:BAM BB:BBD BD:BDT BE:EUR BF:XOF BG:EUR BH:BHD BI:BIF BJ:XOF BL:EUR BM:BMD
  BN:BND BO:BOB BQ:USD BR:BRL BS:BSD BT:BTN BV:NOK BW:BWP BY:BYN BZ:BZD CA:CAD CC:AUD CD:CDF
  CF:XAF CG:XAF CH:CHF CI:XOF CK:NZD CL:CLP CM:XAF CN:CNY CO:COP CR:CRC CU:CUP CV:CVE CW:XCG
  CX:AUD CY:EUR CZ:CZK DE:EUR DJ:DJF DK:DKK DM:XCD DO:DOP DZ:DZD EC:USD EE:EUR EG:EGP EH:MAD
  ER:ERN ES:EUR ET:ETB FI:EUR FJ:FJD FK:FKP FM:USD FO:DKK FR:EUR GA:XAF GB:GBP GD:XCD GE:GEL
  GF:EUR GG:GBP GH:GHS GI:GIP GL:DKK GM:GMD GN:GNF GP:EUR GQ:XAF GR:EUR GS:GBP GT:GTQ GU:USD
  GW:XOF GY:GYD HK:HKD HM:AUD HN:HNL HR:EUR HT:HTG HU:HUF ID:IDR IE:EUR IL:ILS IM:GBP IN:INR
  IO:USD IQ:IQD IR:IRR IS:ISK IT:EUR JE:GBP JM:JMD JO:JOD JP:JPY KE:KES KG:KGS KH:KHR KI:AUD
  KM:KMF KN:XCD KP:KPW KR:KRW KW:KWD KY:KYD KZ:KZT LA:LAK LB:LBP LC:XCD LI:CHF LK:LKR LR:LRD
  LS:LSL LT:EUR LU:EUR LV:EUR LY:LYD MA:MAD MC:EUR MD:MDL ME:EUR MF:EUR MG:MGA MH:USD MK:MKD
  ML:XOF MM:MMK MN:MNT MO:MOP MP:USD MQ:EUR MR:MRU MS:XCD MT:EUR MU:MUR MV:MVR MW:MWK MX:MXN
  MY:MYR MZ:MZN NA:NAD NC:XPF NE:XOF NF:AUD NG:NGN NI:NIO NL:EUR NO:NOK NP:NPR NR:AUD NU:NZD
  NZ:NZD OM:OMR PA:PAB PE:PEN PF:XPF PG:PGK PH:PHP PK:PKR PL:PLN PM:EUR PN:NZD PR:USD PS:ILS
  PT:EUR PW:USD PY:PYG QA:QAR RE:EUR RO:RON RS:RSD RU:RUB RW:RWF SA:SAR SB:SBD SC:SCR SD:SDG
  SE:SEK SG:SGD SH:SHP SI:EUR SJ:NOK SK:EUR SL:SLE SM:EUR SN:XOF SO:SOS SR:SRD SS:SSP ST:STN
  SV:USD SX:XCG SY:SYP SZ:SZL TC:USD TD:XAF TF:EUR TG:XOF TH:THB TJ:TJS TK:NZD TL:USD TM:TMT
  TN:TND TO:TOP TR:TRY TT:TTD TV:AUD TW:TWD TZ:TZS UA:UAH UG:UGX UM:USD US:USD UY:UYU UZ:UZS
  VA:EUR VC:XCD VE:VES VG:USD VI:USD VN:VND VU:VUV WF:XPF WS:WST XK:EUR YE:YER YT:EUR ZA:ZAR
  ZM:ZMW ZW:ZWG`
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => pair.split(':') as [string, string]),
);

const regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'code' });

export interface Country {
  code: string;
  name: string;
  currency: string;
}

export const COUNTRIES: Country[] = Object.entries(COUNTRY_CURRENCY)
  .map(([code, currency]) => ({ code, name: regionNames.of(code)!, currency }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

const countryByCode = new Map(COUNTRIES.map((c) => [c.code, c]));

export const findCountry = (code: string): Country | undefined => countryByCode.get(code);

/** Names people use that Intl doesn't give, mapped to codes. Lower case. */
export const COUNTRY_ALIASES: Record<string, string> = {
  uk: 'GB',
  'great britain': 'GB',
  britain: 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  'northern ireland': 'GB',
  usa: 'US',
  us: 'US',
  america: 'US',
  'united states of america': 'US',
  uae: 'AE',
  emirates: 'AE',
  dubai: 'AE',
  'abu dhabi': 'AE',
  ksa: 'SA',
  saudi: 'SA',
  naija: 'NG',
  'ivory coast': 'CI',
  'south korea': 'KR',
  'north korea': 'KP',
  holland: 'NL',
  'czech republic': 'CZ',
  turkey: 'TR',
  drc: 'CD',
  'dr congo': 'CD',
};

/** The currencies we offer: the main currency of every country in the list. */
export const CURRENCY_CODES: string[] = [...new Set(Object.values(COUNTRY_CURRENCY))].sort();
const currencySet = new Set(CURRENCY_CODES);

export const isCurrency = (code: string): boolean => currencySet.has(code);

export const currencyName = (code: string): string => currencyNames.of(code) ?? code;

/** "₦" for NGN, "£" for GBP; undefined when the only symbol is the code itself. */
export function currencySymbol(code: string): string | undefined {
  const part = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: code,
    currencyDisplay: 'narrowSymbol',
  })
    .formatToParts(0)
    .find((p) => p.type === 'currency')?.value;
  return part && part !== code ? part : undefined;
}

/** "British Pound (£)", "Nigerian Naira (₦)", "CFA Franc BCEAO" … */
export function currencyLabel(code: string): string {
  const symbol = currencySymbol(code);
  return symbol ? `${currencyName(code)} (${symbol})` : `${currencyName(code)} (${code})`;
}

/** Words people use for currencies, mapped to codes. Lower case. */
export const CURRENCY_ALIASES: Record<string, string> = {
  naira: 'NGN',
  '₦': 'NGN',
  dollar: 'USD',
  dollars: 'USD',
  'us dollars': 'USD',
  $: 'USD',
  pound: 'GBP',
  pounds: 'GBP',
  sterling: 'GBP',
  '£': 'GBP',
  euro: 'EUR',
  euros: 'EUR',
  '€': 'EUR',
  riyal: 'SAR',
  riyals: 'SAR',
  dirham: 'AED',
  dirhams: 'AED',
  cedi: 'GHS',
  cedis: 'GHS',
  rand: 'ZAR',
  cfa: 'XOF',
};
