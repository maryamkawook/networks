# Person 2 - End-to-End Encryption

## Overview

The messaging application uses client-side end-to-end encryption through the locally hosted Libsodium JavaScript sumo library.

Messages are encrypted before transmission and decrypted on the receiving client.

## Cryptographic Algorithms

- Argon2id: password-based key derivation.
- X25519: key pair generation and shared secret establishment.
- XSalsa20: message encryption.
- Poly1305: message authentication.
- Base64: binary data representation in JSON.

## Key Derivation

The username and password are used to derive an authentication hash and a cryptographic seed using separate deterministic salts and Argon2id interactive limits.

The same credentials regenerate the same key pair across devices.

Private keys remain in client memory and are never transmitted to the server.

## Message Encryption

The sender retrieves the recipient's public key from the server and caches it in memory.

The recipient's public key and sender's private key are used to establish shared cryptographic key material.

A random 24-byte nonce is generated for every encrypted message.

The encrypted message body contains:

- nonce: Base64-encoded random nonce.
- ciphertext: Base64-encoded authenticated ciphertext.

## Integration Functions

- initCrypto(): initializes Libsodium.
- deriveKeys(username, password): derives authentication and encryption keys.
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
- docs/encryption.md
- docs/encryption-benchmark.md

## Independent Testing

- Core encryption tests: 14/14 passed.
- Session and caching tests: 11/11 passed.

Tests cover deterministic key generation, English and Arabic messages, special characters, emojis, random nonces, history decryption, invalid keys, modified ciphertext and public-key caching.

Session tests use a simulated server endpoint.

Both independent test suites were successfully repeated on the final merged application.

## Completed Integration Tests

- Registration and login with Person 1's implementation.
- Public-key retrieval from the actual server.
- Encrypted WebSocket messaging.
- Encrypted HTTP long-polling messaging.
- Ciphertext verification in server storage.
- Server-side encrypted envelope logging verification.
- Plaintext rejection when benchmark mode is disabled.
- Integration with Person 4's final chat interface.
- Message history recovery across physical devices.
- Network benchmarking using two smartphones.

Server logs and database inspection confirmed that the tested encrypted message bodies contained nonce and ciphertext instead of readable message content.

## Final Regression Testing

All seven regression test categories were successfully completed on the final merged application.

| Test | Result |
|---|---|
| Core encryption tests | 14/14 passed |
| Session and caching tests | 11/11 passed |
| Plaintext rejection | Passed |
| Cross-protocol communication | Passed |
| Offline message recovery | Passed |
| Reconnection without duplicate messages | Passed |
| Encryption after reconnection | Passed |

The final application successfully supports encrypted communication between WebSocket and HTTP long-polling clients.

Previously exchanged encrypted messages can be recovered and decrypted after reconnection and login from another physical device.

## Performance Benchmarking

The local benchmark successfully processed 80/80 messages across encrypted and unencrypted modes.

The preliminary network benchmark successfully completed 80/80 round trips using HTTP long-polling between a laptop and a smartphone.

The final network benchmark was conducted using two smartphones connected to the same local network using HTTP long-polling.

Twenty round trips were performed in each direction for each encryption mode.

| Measurement | Encrypted | Unencrypted |
|---|---:|---:|
| Alice to Bob average RTT | 1064.10 ms | 1011.60 ms |
| Bob to Alice average RTT | 741.40 ms | 852.80 ms |
| Overall average RTT | 902.75 ms | 932.20 ms |
| Serialized message body size | 340 bytes | 222 bytes |
| Successful round trips | 40/40 | 40/40 |

### Final Benchmark Results

- Total successful round trips: 80/80.
- Success rate: 100%.
- Message body size increase: 118 bytes.
- Message body size overhead: 53.15%.
- Observed RTT difference: -29.45 ms (-3.16%).

The lower observed encrypted RTT does not establish that encryption improves network performance. Round-trip measurements are influenced by network conditions, device scheduling and HTTP polling.

Message body measurements exclude HTTP headers and other transport overhead.

Detailed results, measurements and methodology are available in:

[Encryption Benchmark Results](encryption-benchmark.md)

## Benchmark Security

Plaintext messages are permitted only when ALLOW_PLAINTEXT_BENCHMARK is explicitly set to 1.

This mode is intended exclusively for controlled benchmarking using non-sensitive test data.

The server validation is integrated into the final merged application.

After completing the benchmarks, ALLOW_PLAINTEXT_BENCHMARK was set to 0, plaintext rejection was tested, and encrypted communication was successfully verified.

Plaintext rejection was also successfully retested on the final merged application.

## Application Integration

The encryption implementation is integrated with the authentication system, networking protocols and final chat interface.

Outgoing messages are encrypted using encryptForUser() before transmission.

Incoming messages and stored encrypted message history are decrypted using decryptMessage() before display.

Both WebSocket and HTTP long-polling support the same encrypted message body format.

## Security Limitations

- A malicious server could substitute public keys without independent identity verification.
- Weak passwords may be vulnerable to guessing attacks.
- Forgotten passwords prevent regeneration of the original encryption keys.
- Sender, recipient and timing metadata remain visible.
- The design does not provide forward secrecy.
- Secure client delivery and authentication traffic require a trusted connection.

## Final Status

The Person 2 encryption implementation, independent testing, performance benchmarking, application integration and final regression testing have been completed.

The encryption implementation supports both communication protocols, cross-device history recovery, offline message recovery and continued encrypted communication after reconnection.
