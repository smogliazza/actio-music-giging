// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import i18n from '.';
import en from './en.json';
import es from './es.json';

const flatten = (node: object, prefix = ''): Record<string, string> =>
  Object.fromEntries(
    Object.entries(node).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [[prefix + key, value]]
        : Object.entries(flatten(value, `${prefix}${key}.`)),
    ),
  );
const PLURAL = /_(one|other|many)$/;
const keys = (node: object) =>
  [...new Set(Object.keys(flatten(node)).map((k) => k.replace(PLURAL, '')))].sort();
const sources = import.meta.glob<string>('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('translations', () => {
  it('cover the same keys in every language', () => {
    expect(keys(es)).toEqual(keys(en));
  });

  it('use the same placeholders', () => {
    const [english, spanish] = [flatten(en), flatten(es)];
    const holes = (text = '') => (text.match(/{{\w+}}/g) ?? []).sort();
    for (const [key, text] of Object.entries(english)) {
      expect(holes(spanish[key]), key).toEqual(holes(text));
    }
  });

  it('exist for every literal key in the source', () => {
    const known = new Set(keys(en));
    const missing = Object.entries(sources).flatMap(([file, text]) =>
      [...text.matchAll(/\bt\(\s*'([\w.-]+)'/g)]
        .map((m) => m[1] ?? '')
        .filter((key) => !known.has(key))
        .map((key) => `${file}: ${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('fall back to English for an unsupported language', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('transport.play')).toBe('Play');
    await i18n.changeLanguage('en');
  });
});
