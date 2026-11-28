#!/usr/bin/env python3
"""
Adversarial tests for the gasless sponsor endpoint (/api/sponsor).

Each test builds a raw Solana legacy transaction that tries to abuse the sponsor wallet and
POSTs it to the live endpoint. A correct server must refuse every one of them BEFORE signing,
so the sponsor's balance must be unchanged at the end.

No dependencies: transactions are serialised by hand (standard library only).
Usage:  python3 scripts/sponsor_attack_tests.py [https://seffaf-apartman.vercel.app]
"""

import json
import os
import struct
import sys
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://seffaf-apartman.vercel.app").rstrip("/")
RPC = "https://api.devnet.solana.com"
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

PROGRAM_ID = "GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV"
SYSTEM = "11111111111111111111111111111111"
MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
PAY_DUES = bytes([96, 90, 64, 205, 128, 32, 220, 68])
CAST_VOTE = bytes([20, 212, 15, 189, 69, 180, 69, 151])


def b58decode(s: str) -> bytes:
    n = 0
    for c in s:
        n = n * 58 + ALPHABET.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\0" * pad + raw


def b58encode(b: bytes) -> str:
    n = int.from_bytes(b, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = ALPHABET[r] + out
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + out


def random_key() -> str:
    return b58encode(os.urandom(32))


def compact(n: int) -> bytes:
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def build_tx(fee_payer: str, instructions):
    """instructions: [(program_id, [(pubkey, is_signer, is_writable)], data)]. All signatures empty."""
    metas = {fee_payer: [True, True]}
    order = [fee_payer]
    for program, keys, _ in instructions:
        for k, s, w in keys:
            if k not in metas:
                metas[k] = [False, False]
                order.append(k)
            metas[k][0] |= s
            metas[k][1] |= w
        if program not in metas:
            metas[program] = [False, False]
            order.append(program)
    rank = lambda k: (0 if k == fee_payer else 1, not metas[k][0], not metas[k][1])
    keys = sorted(order, key=rank)
    signed = [k for k in keys if metas[k][0]]
    ro_signed = [k for k in signed if not metas[k][1]]
    ro_unsigned = [k for k in keys if not metas[k][0] and not metas[k][1]]
    msg = bytes([len(signed), len(ro_signed), len(ro_unsigned)])
    msg += compact(len(keys)) + b"".join(b58decode(k) for k in keys)
    msg += os.urandom(32)  # recent blockhash: never reached, the server must refuse earlier
    msg += compact(len(instructions))
    for program, ikeys, data in instructions:
        msg += bytes([keys.index(program)])
        msg += compact(len(ikeys)) + bytes(keys.index(k) for k, _, _ in ikeys)
        msg += compact(len(data)) + data
    sigs = compact(len(signed)) + b"\0" * 64 * len(signed)
    return (sigs + msg).hex()


def post(path, body):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def balance(addr):
    req = urllib.request.Request(
        RPC,
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getBalance", "params": [addr]}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)["result"]["value"]


def tx_body(hex_tx):
    import base64

    return {"tx": base64.b64encode(bytes.fromhex(hex_tx)).decode()}


def main():
    sponsor = json.loads(urllib.request.urlopen(BASE + "/api/sponsor", timeout=30).read())["publicKey"]
    attacker = random_key()
    before = balance(sponsor)

    def transfer(frm, to, lamports):
        return (SYSTEM, [(frm, True, True), (to, False, True)], struct.pack("<IQ", 2, lamports))

    def pay_dues(extra_key=None):
        keys = [(attacker, True, True)] + [(random_key(), False, True) for _ in range(5)] + [
            ("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", False, False)
        ]
        if extra_key:
            keys[1] = (extra_key, False, True)
        return (PROGRAM_ID, keys, PAY_DUES + struct.pack("<Q", 100000))

    cases = [
        ("Malformed body", {"tx": "not-base64-transaction"}, "Invalid transaction"),
        (
            "Fee payer is not the sponsor",
            tx_body(build_tx(attacker, [pay_dues()])),
            "fee payer must be the sponsor",
        ),
        (
            "Plain SOL transfer from the sponsor to an attacker",
            tx_body(build_tx(sponsor, [transfer(sponsor, attacker, 100_000_000)])),
            "Only Şeffaf Apartman actions are sponsored",
        ),
        (
            "SOL transfer hidden next to a real app instruction",
            tx_body(build_tx(sponsor, [transfer(sponsor, attacker, 100_000_000), pay_dues()])),
            "Unexpected System instruction",
        ),
        (
            "Non-allow-listed program (Memo) next to a real app instruction",
            tx_body(build_tx(sponsor, [pay_dues(), (MEMO, [], b"drain")])),
            "is not sponsored",
        ),
        (
            "Sponsor used as an account inside an app instruction",
            tx_body(build_tx(sponsor, [pay_dues(extra_key=sponsor)])),
            "The sponsor cannot be used inside an instruction",
        ),
        (
            "App instruction whose user signature is missing",
            tx_body(
                build_tx(
                    sponsor,
                    [
                        (
                            PROGRAM_ID,
                            [(attacker, True, True)]
                            + [(random_key(), False, w) for w in (False, True, False, True)]
                            + [(SYSTEM, False, False)],
                            CAST_VOTE + b"\x01",
                        )
                    ],
                )
            ),
            "missing a signature",
        ),
    ]

    failures = 0
    print(f"Sponsor {sponsor}  balance before: {before} lamports\n")
    for name, body, expected in cases:
        status, text = post("/api/sponsor", body)
        ok = status >= 400 and expected.lower() in text.lower()
        failures += not ok
        print(f"[{'PASS' if ok else 'FAIL'}] {name}\n       HTTP {status}: {text[:160]}\n")
    after = balance(sponsor)
    unchanged = after == before
    failures += not unchanged
    print(f"[{'PASS' if unchanged else 'FAIL'}] Sponsor balance unchanged: {before} -> {after} lamports")
    print(f"\n{len(cases) + 1 - failures}/{len(cases) + 1} passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
