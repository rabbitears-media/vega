// Vega's Hermes has no Intl.DisplayNames; core's format builds one as it loads.
test('core’s language names load and read without Intl.DisplayNames', () => {
  const intl = Intl as unknown as Record<string, unknown>;
  const real = intl.DisplayNames;
  delete intl.DisplayNames;
  try {
    jest.isolateModules(() => {
      require('../src/player/intl');
      const {language} = require('@rabbit-ears/core/format');
      expect(language('eng')).toBe('English');
      expect(language('fre')).toBe('French');
      expect(language('xx')).toBe('XX');
    });
  } finally {
    intl.DisplayNames = real;
  }
});
