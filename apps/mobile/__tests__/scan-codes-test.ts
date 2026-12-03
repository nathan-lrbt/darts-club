import { parseKnownHosts, parseScannedCode } from '@/lib/scanCodes';

const sig = 'A'.repeat(42) + '_';
const hosts = ['club.example.test', 'old.example.test'];

describe('parseKnownHosts', () => {
  it('splits, trims and lowercases hosts, ignoring blanks', () => {
    expect(parseKnownHosts(' Club.Example.test, ,old.example.test ')).toEqual(hosts);
  });
  it('is empty when unset', () => {
    expect(parseKnownHosts(undefined)).toEqual([]);
  });
});

describe('parseScannedCode', () => {
  it('recognizes the venue check-in code', () => {
    expect(parseScannedCode(` dcv1.29938405.${sig} `, hosts)).toEqual({
      type: 'venue',
      token: `dcv1.29938405.${sig}`,
    });
  });

  it("recognizes a player's code", () => {
    const token = `dcp1.11111111-1111-1111-1111-111111111111.1700000000.${sig}`;
    expect(parseScannedCode(token, hosts)).toEqual({ type: 'player', token });
  });

  it.each([
    'https://club.example.test/r/abcd1234',
    'https://CLUB.example.test/r/abcd1234/',
    'https://old.example.test/r/abcd1234', // sticker from a previous address
    'dartclub1205://r/abcd1234',
  ])('recognizes the resource link %s', (link) => {
    expect(parseScannedCode(link, hosts)).toEqual({ type: 'resource', code: 'abcd1234' });
  });

  it.each([
    'https://evil.example.test/r/abcd1234', // unknown host
    'http://club.example.test/r/abcd1234', // not https
    'https://club.example.test/x/abcd1234',
    'https://club.example.test/r/AB', // invalid code
    'https://club.example.test/r/abcd1234/extra',
    'not a url',
    'dcv1.1.short',
    '',
  ])('rejects %s', (value) => {
    expect(parseScannedCode(value, hosts)).toEqual({ type: 'unknown' });
  });
});
