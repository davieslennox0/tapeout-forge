// XOR pairs for the verify page's "Try" buttons. Inputs a and b; output a XOR b.
// The original is the 4-NAND XOR. The matching one is a different 5-NAND XOR (two inverters, then
// (a AND NOT b) OR (NOT a AND b)). The broken one moves one wire (gate 4 reads a instead of b): FAIL.
export const XOR_ORIGINAL = {
  "nIn": 2,
  "nOut": 1,
  "netlistHex": "0x00000002000003000000020000040000000300000400000005000006"
};
export const XOR_MATCHING = {
  "nIn": 2,
  "nOut": 1,
  "netlistHex": "0x0000000200000200000003000003000000020000050000000400000300000006000007"
};
export const XOR_BROKEN = {
  "nIn": 2,
  "nOut": 1,
  "netlistHex": "0x0000000200000200000003000003000000020000050000000400000200000006000007"
};
