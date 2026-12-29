import { describe, it, expect } from 'vitest';
import {
  describeFailure, isCancelled, isInsufficientFunds, isNetworkFailure, plainError, revertReason, stepError, PlainError, StepError, redactHex,
} from './errors.js';

const wf = (code: string | null, message: string | null) => ({ code, message, texts: message ? [message] : [] });

describe('revert reasons match exactly', () => {
  it('each contract reason maps to its sentence', () => {
    expect(revertReason('execution reverted: late')).toMatch(/deadline/);
    expect(revertReason('execution reverted: answered')).toMatch(/already been answered/);
    expect(revertReason('execution reverted: not owner')).toMatch(/Only the circuit owner/);
  });
  it('"late" does not match "later" or "calculate"', () => {
    expect(revertReason('execution reverted: later')).toBeNull();
    expect(revertReason('execution reverted: calculate the value')).toBeNull();
    expect(plainError(new Error('execution reverted: later'))).not.toMatch(/deadline/);
    expect(plainError(new Error('could not calculate the fee'))).not.toMatch(/deadline/);
  });
  it('a partial reason is not a match', () => {
    expect(revertReason('execution reverted: bad')).toBeNull();
    expect(revertReason('execution reverted: x too')).toBeNull();
  });
  it('the verifier custom errors map exactly', () => {
    expect(revertReason('reverted with custom error SumcheckFailed()')).toMatch(/does not verify/);
    expect(revertReason('reverted with custom error ShpleminiFailed()')).toMatch(/does not verify/);
    expect(revertReason('reverted with custom error SumcheckFailedX()')).toBeNull();
  });
  it('a revert with no reason is not mapped', () => {
    expect(revertReason('execution reverted')).toBeNull();
  });
});

describe('wallet error shapes', () => {
  it('numeric code at the top level', () => {
    expect(describeFailure({ code: 4001, message: 'User rejected the request.' })).toEqual({ code: '4001', message: 'User rejected the request.', texts: ['User rejected the request.'] });
  });
  it('string code, including a numeric string', () => {
    expect(describeFailure(wf('4001', 'x')).code).toBe('4001');
    expect(describeFailure(wf('ACTION_REJECTED', 'x')).code).toBe('ACTION_REJECTED');
    expect(describeFailure(wf('-32603', 'x')).code).toBe('-32603');
  });
  it('nested under data.originalError', () => {
    const e = { message: 'Internal error', data: { originalError: { code: 4001, message: 'User denied transaction signature.' } } };
    expect(describeFailure(e).code).toBe('4001');
    expect(isCancelled(describeFailure(e))).toBe(true);
  });
  it('nested under cause and error: the innermost code and message win, every message is kept', () => {
    expect(describeFailure({ message: 'outer', cause: { code: -32000, message: 'nonce too low' } })).toEqual({ code: '-32000', message: 'nonce too low', texts: ['nonce too low', 'outer'] });
    expect(describeFailure({ error: { code: 4100, message: 'Unauthorized' } }).code).toBe('4100');
  });
  it('a string error', () => {
    expect(describeFailure('User rejected the request.')).toEqual({ code: null, message: 'User rejected the request.', texts: ['User rejected the request.'] });
  });
  it('an empty or unusable error', () => {
    expect(describeFailure({})).toEqual({ code: null, message: null, texts: [] });
    expect(describeFailure(null)).toEqual({ code: null, message: null, texts: [] });
  });
  it('cycles do not loop', () => {
    const a: Record<string, unknown> = { message: 'loop' };
    a.cause = a;
    expect(describeFailure(a).message).toBe('loop');
  });
});

describe('cancellation and insufficient funds', () => {
  it('cancellation by code, by name, or by wording', () => {
    expect(isCancelled(wf('4001', null))).toBe(true);
    expect(isCancelled(wf('ACTION_REJECTED', null))).toBe(true);
    expect(isCancelled(wf(null, 'user rejected the transaction'))).toBe(true);
    expect(isCancelled(wf('-32603', 'Internal error'))).toBe(false);
  });
  it('insufficient balance nested under data.originalError is found', () => {
    const e = { message: 'Internal error', data: { originalError: { code: -32000, message: 'Insufficient balance for transfer' } } };
    expect(isInsufficientFunds(describeFailure(e))).toBe(true);
    expect(describeFailure(e).message).toBe('Insufficient balance for transfer');
    expect(describeFailure(e).code).toBe('-32000');
  });
  it('a cancellation nested under cause is found', () => {
    expect(isCancelled(describeFailure({ message: 'Internal error', cause: { message: 'User denied transaction signature.' } }))).toBe(true);
  });
  it('insufficient balance in its usual wordings', () => {
    expect(isInsufficientFunds(wf(null, 'insufficient funds for gas * price + value'))).toBe(true);
    expect(isInsufficientFunds(wf('-32000', 'Insufficient balance'))).toBe(true);
    expect(isInsufficientFunds(wf(null, 'not enough balance to pay'))).toBe(true);
    expect(isInsufficientFunds(wf(null, 'value exceeds the balance'))).toBe(true);
    expect(isInsufficientFunds(wf(null, 'nonce too low'))).toBe(false);
  });
  it('plain text for insufficient funds from any error shape', () => {
    expect(plainError({ data: { originalError: { message: 'Insufficient balance' } } })).toBe('This wallet has no test OKB.');
  });
});

describe('step errors name the step and show the wallet code and message, hex redacted', () => {
  it('a wallet failure names the step, the code and the message', () => {
    const e = stepError('sending', wf('-32603', 'Internal JSON-RPC error 0xabc123456789abcdef00'), 'wallet');
    expect(e).toBeInstanceOf(StepError);
    expect(e).toBeInstanceOf(PlainError);
    expect(e.step).toBe('sending');
    expect(e.message).toBe('Step failed: sending the transaction. The wallet said: code -32603: Internal JSON-RPC error 0x….');
    expect(e.message).not.toMatch(/abc123/);
  });
  it('a network failure from the node names the node', () => {
    const e = stepError('simulation', new Error('boom'), 'node');
    expect(e.message).toMatch(/^Step failed: checking the transaction\. The node said: boom\./);
  });
  it('a cancellation keeps its plain sentence', () => {
    const e = stepError('approval', { code: 4001, message: 'User rejected' }, 'wallet');
    expect(e.message).toBe('You cancelled this in your wallet. Nothing was sent.');
    expect(e.step).toBe('approval');
  });
  it('a contract reason at the simulation step says which step and what the contract said', () => {
    const e = stepError('simulation', new Error('execution reverted: late'), 'node');
    expect(e.message).toMatch(/^Step failed: checking the transaction\. The deadline/);
  });
  it('the report text keeps the original code and message (redacted)', () => {
    const e = stepError('confirming', { code: 3, message: 'execution reverted' }, 'node');
    expect(e.reportText).toContain('step=confirming');
    expect(e.reportText).toContain('code=3');
  });
  it('an existing step error is returned as it is', () => {
    const first = stepError('network', { code: 4902, message: 'Unrecognized chain' }, 'wallet');
    expect(stepError('sending', first, 'wallet')).toBe(first);
  });
});

describe('redaction', () => {
  it('removes hex words and long hex runs', () => {
    expect(redactHex('tx 0xdeadbeef and 0123456789abcdef0123')).toBe('tx 0x… and …');
  });
});

describe('network failure: one fixed sentence, nothing added', () => {
  const net = Object.assign(new Error('The testnet RPC could not be reached.'), { network: true });
  it('plainError gives exactly the network sentence', () => {
    expect(plainError(net)).toBe('Can’t reach X Layer testnet from your network. Try another network or a VPN.');
  });
  it('a step error keeps the fixed sentence, with no step name or details', () => {
    const e = stepError('simulation', net, 'node');
    expect(e.message).toBe('Can’t reach X Layer testnet from your network. Try another network or a VPN.');
    expect(e.network).toBe(true);
    expect(isNetworkFailure(e)).toBe(true);
  });
  it('a chain error is not a network failure', () => {
    expect(isNetworkFailure(new Error('execution reverted: late'))).toBe(false);
    expect(stepError('simulation', new Error('execution reverted: late'), 'node').network).toBe(false);
  });
});
