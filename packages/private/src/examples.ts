// Ready-made circuits for trying the Private page without pasting a netlist. Both are NAND-only.
// Signals: 0 and 1 are constants, then the inputs (switch 1 is bit 0), then the gates. Outputs are the last nOut signals,
// and output k is bit k of the answer.
import { type SecretNetlist } from './secret.js';

/** "At least two of three switches are on": majority of three inputs, one output. */
export const MAJORITY_OF_THREE: SecretNetlist = {
  nIn: 3,
  nOut: 1,
  gates: [
    [2, 3], // a NAND b
    [2, 4], // a NAND c
    [3, 4], // b NAND c
    [5, 6], // NAND of the first two
    [8, 8], // NOT of that
    [9, 7], // at least one pair is on
  ],
};

/** "Count the switches that are on": the number of inputs that are on, 0 to 3, as two output bits (bit 0 = parity, bit 1 = carry). */
export const COUNT_OF_THREE: SecretNetlist = {
  nIn: 3,
  nOut: 2,
  gates: [
    [2, 3], // x0 = a NAND b
    [2, 5], // x1 = a NAND x0
    [3, 5], // x2 = b NAND x0
    [6, 7], // x3 = a XOR b
    [8, 4], // x4 = x3 NAND c
    [8, 9], // x5 = x3 NAND x4
    [4, 9], // x6 = c NAND x4
    [10, 11], // sum bit = x3 XOR c (bit 0)
    [5, 9], // carry = x0 NAND x4 (bit 1)
  ],
};

export const EXAMPLES = {
  majority: { title: 'At least two of three switches', netlist: MAJORITY_OF_THREE, answerLabel: (y: number) => (y === 1 ? 'yes, at least two are on' : 'no, fewer than two are on') },
  count: { title: 'Count the switches that are on', netlist: COUNT_OF_THREE, answerLabel: (y: number) => `${y} switch${y === 1 ? '' : 'es'} on` },
} as const;
