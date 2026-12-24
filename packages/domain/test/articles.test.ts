import { describe, expect, it } from 'vitest';
import {
  ARTICLES,
  articleKey,
  articleNamed,
  createItemSchema,
  searchArticles,
} from '../src/index.ts';

describe('lista de artículos', () => {
  it('ningún nombre se repite', () => {
    const seen = new Map<string, string>();
    const twice = ARTICLES.filter((a) => {
      const had = seen.has(articleKey(a.name));
      seen.set(articleKey(a.name), a.name);
      return had;
    }).map((a) => a.name);
    expect(twice).toEqual([]);
  });
  it('todos se pueden dar de alta: tipo, unidad y largo válidos', () => {
    const bad = ARTICLES.filter(
      ({ kind, name, unit }) => !createItemSchema.safeParse({ kind, name, unit }).success,
    );
    expect(bad).toEqual([]);
  });
  it('se encuentra escrito de otra forma', () => {
    expect(articleNamed('IVERMECTINA 3.15 %')?.name).toBe('Ivermectina 3,15%');
    expect(searchArticles('carbun').map((a) => a.name)).toContain('Vacuna carbunclo');
    expect(searchArticles('vacuna', 'forage')).toEqual([]);
    expect(searchArticles('urea')[0]?.name).toBe('Urea');
  });
});
