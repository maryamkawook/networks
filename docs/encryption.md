
# Person 2 - End-to-End Encryption

## Overview

The messaging application uses client-side
end-to-end encryption through the local
Libsodium JavaScript sumo library.

Messages are encrypted before transmission
and decrypted on the receiving client.

## Cryptographic Algorithms

- Argon2id: password-based key derivation.
- X25519: public and private key generation
  and shared secret establishment.
- XSalsa20: message encryption.
- Poly1305: message authentication.
- Base64: binary data representation in JSON.

## Key Derivation

The username and password are used to derive
an authentication hash and a cryptographic
seed using separate deterministic salts.

The same credentials regenerate the same
key pair, allowing users to decrypt their
message history after logging in again.

Private keys remain in client memory and
must never be transmitted to the server.

## Message Encryption

The sender retrieves the recipient's public
key from the server and caches it in memory.

The recipient's public key and sender's
private key are used to establish shared
cryptographic key material.

A random nonce is generated for each
encrypted message.

The encrypted message body contains:

- nonce: Base64 encoded random nonce.
- ciphertext: Base64 encoded authenticated
  ciphertext.

## Integration Functions

- initCrypto(): initializes Libsodium.
- deriveKeys(username, password):
  generates authentication and encryption keys.
- getPublicKey(username):
  retrieves and caches public keys.
- encryptForUser(username, text):
  returns an encrypted message body.
- decryptMessage(msg):
  decrypts sent or received messages.

## Files

- client/sodium.js
- client/crypto.js
- client/crypto-test.html
- client/crypto-session-test.html
- client/crypto-benchmark.js
- client/crypto-benchmark-test.html

## Independent Testing

Core encryption tests: 14/14 passed.
Session and caching tests: 11/11 passed.

Tests cover deterministic key generation,
English and Arabic messages, special
characters, emojis, random nonces,
history decryption, invalid keys,
modified ciphertext and public-key caching.

Session tests use a simulated server endpoint.

## Local Benchmark Results

Original message size: 100 bytes.
Messages per mode: 40.
Messages per direction: 20.

| Measurement | Encrypted | Unencrypted |
|---|---:|---:|
| Successful messages | 40/40 | 40/40 |
| Preparation time (ms) | 0.2500 | 0.0000 |
| Reading time (ms) | 0.0700 | 0.0000 |
| JSON body size (bytes) | 216 | 116 |

Additional body size: 100 bytes.
Size overhead: 86.21%.

These measurements were collected locally
in Chrome and do not represent network
delivery latency.

Unencrypted mode is intended only for
controlled benchmarking with dummy data.

## Security Limitations

- A malicious server could substitute
  public keys without identity verification.
- Weak passwords may be vulnerable to
  password-guessing attacks.
- Forgotten passwords may prevent users
  from decrypting previous messages.
- Sender, recipient and timing metadata
  remain visible to the server.
- The design does not provide forward secrecy.
- Secure delivery of the client code and
  protection of authentication traffic
  require a trusted connection.

## Pending Integration Tests

- Actual registration and login.
- Real server public-key retrieval.
- Encrypted WebSocket messaging.
- Encrypted HTTP long-polling messaging.
- Ciphertext verification in server storage.
- Message history recovery across devices.
- Network latency and message size comparison
  using two physical phones.
