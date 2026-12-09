import {
  buildSafetyReply,
  findStaleResources,
  getSupportiveInstruction,
  listSupportedCountries,
  loadSafetyConfig,
  renderResourcesText,
  resolveResources,
  toSafetyLanguage,
  validateSafetyConfig,
  type SafetyConfig
} from '@/services/crisis/safetyConfig';

const clone = (config: SafetyConfig): SafetyConfig => JSON.parse(JSON.stringify(config));

/**
 * The numbers in config/safety_resources.json are data reviewed by people, never produced by the code
 * or by a model. This table pins them: changing a number here means a person reviewed the change.
 */
const EXPECTED_NUMBERS: Record<string, { crisis: string[]; emergency: string[] }> = {
  PE: { crisis: ['113'], emergency: ['106', '105', '116'] },
  MX: { crisis: ['800 911 2000'], emergency: ['911'] },
  CL: { crisis: ['*4141'], emergency: ['131', '133'] },
  ES: { crisis: ['024'], emergency: ['112'] },
  US: { crisis: ['988'], emergency: ['911'] }
};

describe('safety resources (config/safety_resources.json)', () => {
  const config = loadSafetyConfig();

  it('loads and passes validation', () => {
    expect(() => validateSafetyConfig(config)).not.toThrow();
  });

  it('has an entry for every supported country and nothing else', () => {
    expect(listSupportedCountries(config).map(c => c.code).sort()).toEqual(Object.keys(EXPECTED_NUMBERS).sort());
    expect(Object.keys(config.resources).sort()).toEqual([...Object.keys(EXPECTED_NUMBERS), 'DEFAULT'].sort());
  });

  it('contains exactly the reviewed numbers', () => {
    for (const [code, expected] of Object.entries(EXPECTED_NUMBERS)) {
      const resolved = resolveResources(code, 'es', config);
      expect({ code, crisis: resolved.crisisLines.map(l => l.phone) }).toEqual({ code, crisis: expected.crisis });
      expect({ code, emergency: resolved.emergency.map(e => e.phone) }).toEqual({ code, emergency: expected.emergency });
    }
  });

  it('gives every country an https source and a check date, and a name in both languages', () => {
    for (const entry of listSupportedCountries(config)) {
      const raw = config.resources[entry.code] as unknown as { source: string; verifiedAt: string };
      expect(raw.source).toMatch(/^https:\/\//);
      expect(raw.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.name.es).toBeTruthy();
      expect(entry.name.en).toBeTruthy();
    }
    const fallback = config.resources.DEFAULT;
    expect(fallback.source).toMatch(/^https:\/\//);
    expect(fallback.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('gives every number a dialable value and instructions in both languages', () => {
    for (const { code } of listSupportedCountries(config)) {
      for (const language of ['es', 'en'] as const) {
        const resolved = resolveResources(code, language, config);
        for (const line of resolved.crisisLines) {
          expect(line.tel).toMatch(/^\*?\d+$/);
          expect(line.name.length).toBeGreaterThan(0);
          expect(line.instructions.length).toBeGreaterThan(0);
          expect(line.hours).toBeTruthy();
        }
        for (const number of resolved.emergency) {
          expect(number.tel).toMatch(/^\d+$/);
        }
      }
    }
  });

  it('localizes names and instructions', () => {
    expect(resolveResources('PE', 'es', config).crisisLines[0].instructions).toBe('Marca 113 y elige la opción de salud mental.');
    expect(resolveResources('PE', 'en', config).crisisLines[0].instructions).toBe('Dial 113 and choose the mental health option.');
    expect(resolveResources('US', 'en', config).emergency[0].name).toBe('Emergency services');
    expect(resolveResources('US', 'es', config).emergency[0].name).toBe('Emergencias');
  });

  it('offers the text and chat channels of the US line, with the Spanish keyword', () => {
    const [line] = resolveResources('US', 'es', config).crisisLines;
    expect(line.sms).toEqual({ number: '988', body: 'AYUDA' });
    expect(line.chatUrl).toBe('https://988lifeline.org/es/chat/');
    expect(resolveResources('US', 'en', config).crisisLines[0].chatUrl).toBe('https://988lifeline.org/chat/');
  });

  describe('unknown or missing country', () => {
    it.each([undefined, null, '', 'ZZ', 'DEFAULT', 'AR', 'xx'])('uses the generic directory for %p, with no number', country => {
      const resolved = resolveResources(country as string | null | undefined, 'es', config);
      expect(resolved.country).toBeNull();
      expect(resolved.crisisLines).toEqual([]);
      expect(resolved.emergency).toEqual([]);
      expect(resolved.directoryUrl).toBe('https://findahelpline.com/');
      expect(resolved.emergencyHint).toBe('Llama al número de emergencias de tu país.');
    });

    it('accepts the country code in any case', () => {
      expect(resolveResources('pe', 'es', config).country).toBe('PE');
      expect(resolveResources(' Pe ', 'es', config).country).toBe('PE');
    });

    it('never contains a phone number in the text shown to the user', () => {
      for (const language of ['es', 'en'] as const) {
        const resolved = resolveResources(undefined, language, config);
        const text = renderResourcesText(resolved, language, config);
        expect(text).toContain('https://findahelpline.com/');
        expect(text).not.toMatch(/\d/);
        for (const level of ['RISK', 'IMMINENT'] as const) {
          for (const category of ['self_harm', 'external'] as const) {
            expect(buildSafetyReply(level, category, language, resolved, config)).not.toMatch(/\d/);
          }
        }
      }
    });

    it('points to the local emergency services without naming a number', () => {
      expect(renderResourcesText(resolveResources(undefined, 'en', config), 'en', config)).toContain('Call your local emergency number.');
    });
  });

  describe('revalidation', () => {
    it('reports no stale entry right after the check date', () => {
      expect(findStaleResources(config, new Date('2026-12-10T00:00:00Z'))).toEqual([]);
    });

    it('reports every entry that is more than six months old', () => {
      expect(findStaleResources(config, new Date('2027-06-09T00:00:00Z')).sort()).toEqual([]);
      expect(findStaleResources(config, new Date('2027-06-10T00:00:00Z')).sort()).toEqual(['CL', 'DEFAULT', 'ES', 'MX', 'PE', 'US']);
    });
  });

  describe('validation', () => {
    it('rejects a country without a source', () => {
      const bad = clone(config);
      (bad.resources.PE as { source: string }).source = '';
      expect(() => validateSafetyConfig(bad)).toThrow(/PE needs an https "source"/);
    });

    it('rejects a country without a check date', () => {
      const bad = clone(config);
      delete (bad.resources.MX as { verifiedAt?: string }).verifiedAt;
      expect(() => validateSafetyConfig(bad)).toThrow(/MX needs a "verifiedAt"/);
    });

    it('rejects a phone number in the generic entry', () => {
      const bad = clone(config);
      (bad.resources.DEFAULT as unknown as Record<string, unknown>).emergency = [{ phone: '123' }];
      expect(() => validateSafetyConfig(bad)).toThrow(/must not contain phone numbers/);
    });

    it('rejects a country code that is not ISO alpha-2', () => {
      const bad = clone(config);
      bad.resources.PERU = bad.resources.PE;
      expect(() => validateSafetyConfig(bad)).toThrow(/not an ISO 3166-1 alpha-2 code/);
    });

    it('rejects a reply without the resources placeholder', () => {
      const bad = clone(config);
      bad.messages.replies.en.selfImminent = 'Please call someone.';
      expect(() => validateSafetyConfig(bad)).toThrow(/replies\.en\.selfImminent must contain \{resources\}/);
    });

    it('rejects a missing translation', () => {
      const bad = clone(config);
      bad.messages.supportiveInstruction.en = '';
      expect(() => validateSafetyConfig(bad)).toThrow(/supportiveInstruction/);
    });
  });
});

describe('predefined safety replies (config/safety_messages.json)', () => {
  const config = loadSafetyConfig();
  const peruEs = resolveResources('PE', 'es', config);
  const usEn = resolveResources('US', 'en', config);

  it('exists in Spanish and English for every level and category', () => {
    for (const language of ['es', 'en'] as const) {
      const resources = resolveResources('ES', language, config);
      const replies = new Set<string>();
      for (const level of ['RISK', 'IMMINENT'] as const) {
        for (const category of ['self_harm', 'external'] as const) {
          const reply = buildSafetyReply(level, category, language, resources, config);
          expect(reply).not.toContain('{resources}');
          expect(reply).toContain('024');
          replies.add(reply);
        }
      }
      expect(replies.size).toBe(4);
    }
  });

  it('puts the country resources inside the reply, in the user\'s language', () => {
    const es = buildSafetyReply('RISK', 'self_harm', 'es', peruEs, config);
    expect(es).toContain('Dónde pedir ayuda:');
    expect(es).toContain('Línea 113 (MINSA): Marca 113 y elige la opción de salud mental.');
    expect(es).toContain('Emergencias: SAMU (ambulancia) 106 · Policía 105 · Bomberos 116');
    expect(es).toContain('https://findahelpline.com/');

    const en = buildSafetyReply('IMMINENT', 'self_harm', 'en', usEn, config);
    expect(en).toContain('Where to get help:');
    expect(en).toContain('988 Suicide & Crisis Lifeline: Call or text 988, or use the chat at 988lifeline.org/chat.');
    expect(en).toContain('Emergency: Emergency services 911');
  });

  it('is warm and direct: points to a person and to emergency services, and gives no diagnosis', () => {
    const reply = buildSafetyReply('RISK', 'self_harm', 'es', peruEs, config);
    expect(reply).toMatch(/hablar con una persona/);
    expect(reply).toMatch(/servicios de emergencia/);
    expect(reply).toMatch(/sin juzgarte/);
    expect(reply).not.toMatch(/depresi[oó]n|trastorno|diagn[oó]stic|enfermedad/i);

    const en = buildSafetyReply('RISK', 'self_harm', 'en', usEn, config);
    expect(en).toMatch(/talk with a person/);
    expect(en).toMatch(/emergency services/);
    expect(en).toMatch(/without judging/);
    expect(en).not.toMatch(/depress|disorder|diagnos|illness/i);
  });

  it('uses the immediate-danger wording for IMMINENT', () => {
    expect(buildSafetyReply('IMMINENT', 'self_harm', 'es', peruEs, config)).toMatch(/llama ahora a los servicios de emergencia/);
    expect(buildSafetyReply('IMMINENT', 'self_harm', 'en', usEn, config)).toMatch(/call your local emergency services now/);
  });

  it('answers in Spanish for any language other than English', () => {
    expect(toSafetyLanguage('en')).toBe('en');
    for (const idioma of ['es', 'fr', 'pt', '', undefined, null]) {
      expect(toSafetyLanguage(idioma as string | undefined | null)).toBe('es');
    }
  });

  it('has a supportive-tone instruction in both languages', () => {
    expect(getSupportiveInstruction('es', config)).toContain('APOYO EMOCIONAL');
    expect(getSupportiveInstruction('en', config)).toContain('EMOTIONAL SUPPORT');
  });
});
