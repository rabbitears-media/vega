// Vega's Hermes has no Intl.DisplayNames, which @rabbit-ears/core/format builds
// as it loads, so this must be imported before anything that imports it.
// shortcut: English language names only, from the codes below; other codes
// show in capitals (core's fallback). Replace if Hermes gains DisplayNames.
// prettier-ignore
const NAMES: Record<string, string> = {
  ar: 'Arabic', ara: 'Arabic',
  bg: 'Bulgarian', bul: 'Bulgarian',
  cs: 'Czech', ces: 'Czech', cze: 'Czech',
  da: 'Danish', dan: 'Danish',
  de: 'German', deu: 'German', ger: 'German',
  el: 'Greek', ell: 'Greek', gre: 'Greek',
  en: 'English', eng: 'English',
  es: 'Spanish', spa: 'Spanish',
  fi: 'Finnish', fin: 'Finnish',
  fr: 'French', fra: 'French', fre: 'French',
  he: 'Hebrew', heb: 'Hebrew',
  hi: 'Hindi', hin: 'Hindi',
  hr: 'Croatian', hrv: 'Croatian',
  hu: 'Hungarian', hun: 'Hungarian',
  id: 'Indonesian', ind: 'Indonesian',
  is: 'Icelandic', isl: 'Icelandic', ice: 'Icelandic',
  it: 'Italian', ita: 'Italian',
  ja: 'Japanese', jpn: 'Japanese',
  ko: 'Korean', kor: 'Korean',
  nl: 'Dutch', nld: 'Dutch', dut: 'Dutch',
  no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian Bokmål', nob: 'Norwegian Bokmål',
  pl: 'Polish', pol: 'Polish',
  pt: 'Portuguese', por: 'Portuguese',
  ro: 'Romanian', ron: 'Romanian', rum: 'Romanian',
  ru: 'Russian', rus: 'Russian',
  sk: 'Slovak', slk: 'Slovak', slo: 'Slovak',
  sl: 'Slovenian', slv: 'Slovenian',
  sr: 'Serbian', srp: 'Serbian',
  sv: 'Swedish', swe: 'Swedish',
  th: 'Thai', tha: 'Thai',
  tr: 'Turkish', tur: 'Turkish',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  vi: 'Vietnamese', vie: 'Vietnamese',
  zh: 'Chinese', zho: 'Chinese', chi: 'Chinese',
};

class LanguageNames {
  of(code: string): string | undefined {
    return NAMES[code.toLowerCase()];
  }
}

const g = globalThis as unknown as {Intl?: Record<string, unknown>};
g.Intl ??= {};
g.Intl.DisplayNames ??= LanguageNames;

export {};
