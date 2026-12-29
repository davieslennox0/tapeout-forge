# Manual run, local anvil fork only (not CI). Replays captured answers: tampered proof, wrong output, another circuit,
# positive control, and a late answer. Needs dumps/a.json and dumps/b.json from private-dump.mjs. Paths are the local harness.
import json, subprocess, sys, os
D = '/root/tmp/priv/deploytest'
RPC = 'http://127.0.0.1:8546'
TAP = json.load(open('/root/tmp/priv/deploytest/dumps/a.json'))['to']
KF = open(f'{D}/kf.txt').read().strip()
PW = f'{D}/pw'
env = dict(os.environ, PATH='/root/tmp/priv/foundry:' + os.environ['PATH'])

def cast(*args):
    return subprocess.run(['cast', *args], capture_output=True, text=True, env=env)

OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'  # the browser's account (owner of the questions); local fork only
subprocess.run(['cast', 'rpc', 'anvil_impersonateAccount', OWNER, '--rpc-url', RPC], capture_output=True, env=env)

def send(to, data):
    r = subprocess.run(['cast', 'send', '--from', OWNER, '--unlocked', '--rpc-url', RPC, to, data],
                       capture_output=True, text=True, env=env)
    out = (r.stdout + r.stderr)
    if r.returncode != 0:
        msg = [l for l in out.splitlines() if 'revert' in l or 'Error' in l or 'SumcheckFailed' in l or 'late' in l]
        return 'REJECTED: ' + (msg[0].strip()[:160] if msg else out.strip()[:160])
    st = [l for l in out.splitlines() if l.startswith('status')]
    return 'ACCEPTED: ' + (st[0] if st else 'status ?')

def mine():
    subprocess.run(['cast', 'rpc', 'evm_mine', '--rpc-url', RPC], capture_output=True, env=env)

def parts(data):
    # submit(uint256 id, uint256 y, bytes proof): selector, id, y, offset, length, bytes
    h = data[2:]
    return h[:8], h[8:72], h[72:136], h[136:200], h[200:264], h[264:]

def build(sel, id_hex, y_hex, proof_hex):
    n = len(proof_hex) // 2
    padded = proof_hex + '0' * ((64 - (len(proof_hex) % 64)) % 64)
    return '0x' + sel + id_hex + y_hex + format(96, '064x') + format(n, '064x') + padded

A = json.load(open(f'{D}/dumps/a.json'))
B = json.load(open(f'{D}/dumps/b.json'))
sA, idA, yA, _, _, proofA = parts(A['data'])
sB, idB, yB, _, _, proofB = parts(B['data'])
y_a = int(yA, 16)
print('question A', int(idA, 16) and 'id ok', 'y', y_a, '| question B y', int(yB, 16))
# Check the rebuild matches the captured calldata exactly.
assert build(sA, idA, yA, proofA) == A['data'], 'rebuild mismatch'

tampered = bytearray(bytes.fromhex(proofA)); tampered[-1] ^= 1
print('1. tampered proof (one byte flipped), question A  ->', send(TAP, build(sA, idA, yA, tampered.hex())))
print('2. wrong output (y flipped), real proof, question A ->', send(TAP, build(sA, idA, format(1 - y_a, '064x'), proofA)))
print('3. proof of a different circuit (changed commitment), question A ->', send(TAP, build(sA, idA, yA, proofB)))
print('4. positive control: real proof, question A ->', send(TAP, A['data']))
cast('rpc', 'evm_increaseTime', '1200', '--rpc-url', RPC); mine()
print('5. late: real proof for question B after the 600 s window ->', send(TAP, B['data']))
