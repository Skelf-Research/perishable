import { describe, expect, it } from 'vitest';
import { parsePort } from '../port';

describe('parsePort', () => {
  it.each(['1', '3000', '65535'])('accepts %s', (value) => {
    expect(parsePort(value)).toBe(Number(value));
  });

  it.each([
    'abc',
    '0',
    '65536',
    '70000',
    '30.5',
    '30OO',
    '-1',
    '1e3',
    '0x50',
    '',
    ' 80',
  ])('rejects %j', (value) => {
    expect(() => parsePort(value)).toThrow(
      `Invalid port "${value}": expected an integer between 1 and 65535.`
    );
  });
});
