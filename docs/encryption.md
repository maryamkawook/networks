
# Person 2 - End-to-End Encryption

## Overview

The messaging application uses client-side end-to-end
encryption through the locally hosted Libsodium
JavaScript sumo library.

Messages are encrypted before transmission and
decrypted on the receiving client.

## Cryptographic Algorithms

- Argon2id: password-based key derivation.
- X25519: key pair generation and shared secret establishment.
- XSalsa20: message encryption.
- Poly1305: message authentication.
- Base64: binary data representation in JSON.

## Key Derivation

The username and password are used to derive an
authentication hash and a cryptographic seed using
separate deterministic salts and Argon2id interactive
limits.

The same credentials regenerate the same key pair
across devices.

Private keys remain in client memory and are never
transmitted to the server.

## Message Encryption

The sender retrieves the recipient's public key
from the server and caches it in memory.

The recipient's public key and sender's private key
are used to establish shared cryptographic key material.

A random 24-byte nonce is generated for every
encrypted message.

The encrypted message body contains:

- nonce: Base64-encoded random nonce.
- ciphertext: Base64-encoded authenticated ciphertext.

## Integration Functions

- initCrypto(): initializes Libsodium.
- deriveKeys(username, password): derives authentication
  and encryption keys.
- getPublicKey(username): retrieves and caches public keys.
- encryptForUser(username, text): encrypts outgoing messages.
- decryptMessage(msg): decrypts sent and received messages.

## Files

- client/sodium.js
- client/crypto.js
- client/crypto-test.html
- client/crypto-session-test.html
- client/crypto-benchmark.js
- client/crypto-benchmark-test.html
- client/network-benchmark.html
- client/network-benchmark.js

## Independent Testing

- Core encryption tests: 14/14 passed.
- Session and caching tests: 11/11 passed.

Tests cover deterministic key generation, English
and Arabic messages, special characters, emojis,
random nonces, history decryption, invalid keys,
modified ciphertext and public-key caching.

Session tests use a simulated server endpoint.

## Completed Integration Tests

- Registration and login with Person 1's implementation.
- Public-key retrieval from the actual server.
- Encrypted WebSocket messaging.
- Encrypted HTTP long-polling messaging.
- Ciphertext verification in server storage.
- Plaintext rejection when benchmark mode is disabled.

## Performance Benchmarking

The local benchmark successfully processed 80/80
messages across encrypted and unencrypted modes.

The preliminary network benchmark successfully
completed 80/80 round trips using HTTP long-polling
between a laptop and a smartphone.

Detailed results, measurements and methodology
are available in:

[Encryption Benchmark Results](encryption-benchmark.md)

## Benchmark Security

Plaintext messages are permitted only when
ALLOW_PLAINTEXT_BENCHMARK is explicitly set to 1.

This mode is intended exclusively for controlled
benchmarking using non-sensitive test data.

The updated server validation is maintained on
Person 3's branch pending team integration.

## Security Limitations

- A malicious server could substitute public keys
  without independent identity verification.
- Weak passwords may be vulnerable to guessing attacks.
- Forgotten passwords prevent regeneration of the
  original encryption keys.
- Sender, recipient and timing metadata remain visible.
- The design does not provide forward secrecy.
- Secure client delivery and authentication traffic
  require a trusted connection.

## Pending Final Integration Tests

- Integration with Person 4's actual chat interface.
- Server-side encrypted envelope logging verification.
- Message history recovery across physical devices.
- Network benchmarking using two smartphones.
- Final integrated application testing.
