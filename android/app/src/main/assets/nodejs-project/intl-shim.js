'use strict';

// nodejs-mobile's V8 is built without ICU, so `Intl` is missing entirely.
// The CLI only needs locale formatting and grapheme segmentation; these
// deterministic fallbacks keep it running without pulling in a full ICU.
if (typeof globalThis.Intl === 'undefined') {
  const firstLocale = (locales) =>
    (Array.isArray(locales) ? locales[0] : locales) || 'en-US';
  const resolved = (locales, extra) =>
    Object.assign({ locale: firstLocale(locales) }, extra);
  const supported = (locales) => [].concat(locales || []);

  const isMark = (cp) =>
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) ||
    (cp >= 0x0610 && cp <= 0x061a) ||
    (cp >= 0x064b && cp <= 0x065f) ||
    (cp >= 0x0670 && cp <= 0x0670) ||
    (cp >= 0x06d6 && cp <= 0x06dc) ||
    (cp >= 0x06df && cp <= 0x06e4) ||
    (cp >= 0x06e7 && cp <= 0x06e8) ||
    (cp >= 0x06ea && cp <= 0x06ed) ||
    (cp >= 0x0900 && cp <= 0x0903) ||
    (cp >= 0x093a && cp <= 0x094f) ||
    (cp >= 0x0951 && cp <= 0x0957) ||
    (cp >= 0x0962 && cp <= 0x0963) ||
    (cp >= 0x0981 && cp <= 0x0983) ||
    (cp >= 0x09bc && cp <= 0x09cd) ||
    (cp >= 0x0e31 && cp <= 0x0e31) ||
    (cp >= 0x0e34 && cp <= 0x0e3a) ||
    (cp >= 0x0e47 && cp <= 0x0e4e) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    cp === 0x20e3;

  function graphemes(text) {
    const out = [];
    let current = '';
    let previousRegional = false;
    for (const ch of Array.from(text)) {
      const cp = ch.codePointAt(0);
      const regional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
      const join =
        current &&
        (isMark(cp) ||
          ch === '\u200d' ||
          current.endsWith('\u200d') ||
          (regional && previousRegional));
      if (join) current += ch;
      else {
        if (current) out.push(current);
        current = ch;
      }
      previousRegional = regional;
    }
    if (current) out.push(current);
    return out;
  }

  function Segmenter(locales, options) {
    if (!(this instanceof Segmenter)) return new Segmenter(locales, options);
    this.segment = (input) => {
      const text = String(input);
      const segments = [];
      let index = 0;
      for (const segment of graphemes(text)) {
        segments.push({ segment, index, input: text });
        index += segment.length;
      }
      segments.containing = (at) =>
        segments.find(
          (s) => at >= s.index && at < s.index + s.segment.length,
        ) || null;
      return segments;
    };
    this.resolvedOptions = () =>
      resolved(locales, {
        granularity: (options && options.granularity) || 'grapheme',
      });
  }
  Segmenter.supportedLocalesOf = supported;

  function DateTimeFormat(locales, options) {
    if (!(this instanceof DateTimeFormat))
      return new DateTimeFormat(locales, options);
    const toDate = (value) =>
      value === undefined
        ? new Date()
        : value instanceof Date
          ? value
          : new Date(value);
    const format = (value) => toDate(value).toISOString();
    this.format = format;
    this.formatToParts = (value) => [{ type: 'literal', value: format(value) }];
    this.formatRange = (start, end) => `${format(start)} – ${format(end)}`;
    this.resolvedOptions = () =>
      resolved(locales, {
        timeZone: 'UTC',
        calendar: 'gregory',
        numberingSystem: 'latn',
      });
  }
  DateTimeFormat.supportedLocalesOf = supported;

  function NumberFormat(locales, options) {
    if (!(this instanceof NumberFormat))
      return new NumberFormat(locales, options);
    const format = (value) => String(value);
    this.format = format;
    this.formatToParts = (value) => [{ type: 'integer', value: format(value) }];
    this.formatRange = (start, end) => `${format(start)} – ${format(end)}`;
    this.resolvedOptions = () =>
      resolved(locales, {
        style: (options && options.style) || 'decimal',
        numberingSystem: 'latn',
      });
  }
  NumberFormat.supportedLocalesOf = supported;

  function Collator(locales, options) {
    if (!(this instanceof Collator)) return new Collator(locales, options);
    this.compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    this.resolvedOptions = () => resolved(locales, {});
  }
  Collator.supportedLocalesOf = supported;

  function PluralRules(locales, options) {
    if (!(this instanceof PluralRules))
      return new PluralRules(locales, options);
    this.select = (value) => (Number(value) === 1 ? 'one' : 'other');
    this.resolvedOptions = () =>
      resolved(locales, {
        type: (options && options.type) || 'cardinal',
        pluralCategories: ['one', 'other'],
      });
  }
  PluralRules.supportedLocalesOf = supported;

  function ListFormat(locales, options) {
    if (!(this instanceof ListFormat)) return new ListFormat(locales, options);
    this.format = (items) => Array.from(items || []).join(', ');
    this.formatToParts = (items) => [
      { type: 'literal', value: this.format(items) },
    ];
    this.resolvedOptions = () =>
      resolved(locales, { type: 'conjunction', style: 'long' });
  }
  ListFormat.supportedLocalesOf = supported;

  function RelativeTimeFormat(locales, options) {
    if (!(this instanceof RelativeTimeFormat))
      return new RelativeTimeFormat(locales, options);
    this.format = (value, unit) =>
      `${value} ${unit}${Number(value) === 1 ? '' : 's'}`;
    this.formatToParts = (value, unit) => [
      { type: 'literal', value: this.format(value, unit) },
    ];
    this.resolvedOptions = () =>
      resolved(locales, { numeric: 'always', style: 'long' });
  }
  RelativeTimeFormat.supportedLocalesOf = supported;

  function Locale(tag) {
    if (!(this instanceof Locale)) return new Locale(tag);
    const value = String(tag || 'en-US');
    const parts = value.split('-');
    this.language = parts[0] || 'en';
    this.region = parts[1] || '';
    this.toString = () => value;
    this.maximize = () => this;
    this.minimize = () => this;
    this.getCalendars = () => ['gregory'];
    this.getNumberingSystems = () => ['latn'];
    this.resolvedOptions = () => ({ locale: value });
  }

  function DisplayNames(locales, options) {
    if (!(this instanceof DisplayNames))
      return new DisplayNames(locales, options);
    this.of = (code) => String(code);
    this.resolvedOptions = () =>
      resolved(locales, { type: (options && options.type) || 'language' });
  }
  DisplayNames.supportedLocalesOf = supported;

  function V8BreakIterator() {
    if (!(this instanceof V8BreakIterator)) return new V8BreakIterator();
    this.adoptText = () => {};
    this.first = () => 0;
    this.next = () => 0;
    this.current = () => 0;
    this.breakType = () => 'none';
  }

  globalThis.Intl = {
    Segmenter,
    DateTimeFormat,
    NumberFormat,
    Collator,
    PluralRules,
    ListFormat,
    RelativeTimeFormat,
    Locale,
    DisplayNames,
    v8BreakIterator: V8BreakIterator,
    getCanonicalLocales: (locales) => [].concat(locales || []),
    supportedValuesOf: () => [],
  };
}
