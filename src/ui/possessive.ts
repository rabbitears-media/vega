/**
 * A name's English possessive, as on every client: "Ada’s", "Chris’", "JAMES’". Only a final s or
 * S takes the apostrophe alone, a final apostrophe takes nothing, and no name has none. The
 * server's fixtures/possessive.json, copied to test/resources/, holds the cases.
 */
export const possessive = (name: string) =>
  // eslint-disable-next-line no-restricted-syntax -- the one place a possessive is formed
  !name || /[’']$/.test(name) ? name : /[sS]$/.test(name) ? `${name}’` : `${name}’s`;
