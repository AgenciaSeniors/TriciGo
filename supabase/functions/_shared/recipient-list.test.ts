import { describe, expect, it } from 'vitest';
import { recipientList } from './recipient-list.ts';

describe('recipientList', () => {
  it('splits a comma-separated list and trims each address', () => {
    expect(recipientList('ops@example.test,  money@example.test ,ceo@example.test')).toEqual([
      'ops@example.test',
      'money@example.test',
      'ceo@example.test',
    ]);
  });

  it('reads a single address', () => {
    expect(recipientList('ops@example.test')).toEqual(['ops@example.test']);
  });

  it('reads a JSON-quoted string, as platform_config sometimes keeps it', () => {
    expect(recipientList('"ops@example.test,money@example.test"')).toEqual(['ops@example.test', 'money@example.test']);
  });

  it('reads an array of strings', () => {
    expect(recipientList(['ops@example.test', 'money@example.test, ceo@example.test'])).toEqual([
      'ops@example.test',
      'money@example.test',
      'ceo@example.test',
    ]);
  });

  it('keeps each address once, whatever its case', () => {
    expect(recipientList('ops@example.test,OPS@example.test,ops@example.test')).toEqual(['ops@example.test']);
  });

  it('drops entries that are not an address', () => {
    expect(recipientList('ops@example.test,,not-an-address, @example.test,a b@example.test,x@y')).toEqual([
      'ops@example.test',
    ]);
  });

  it('drops an address with an empty part between dots', () => {
    expect(
      recipientList('ops@.example.test,ops@example..test,ops@example.test.,.ops@example.test,o..ps@example.test,first.last@mail.example.test'),
    ).toEqual(['first.last@mail.example.test']);
  });

  it('gives nothing for an empty or missing value', () => {
    expect(recipientList('')).toEqual([]);
    expect(recipientList(null)).toEqual([]);
    expect(recipientList(undefined)).toEqual([]);
    expect(recipientList(42)).toEqual([]);
    expect(recipientList('"')).toEqual([]);
  });
});
