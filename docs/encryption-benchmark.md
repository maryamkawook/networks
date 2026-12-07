# Person 2 — End-to-End Encryption and Performance Evaluation

## 1. Encryption Implementation

The messaging application uses a locally hosted libsodium.js library to implement end-to-end encryption.

- Argon2id derives authentication hashes and encryption seeds using separate deterministic salts.
- X25519 generates public and private key pairs.
- XSalsa20-Poly1305 provides authenticated message encryption.
- A fresh random 24-byte nonce is generated for every encrypted message.
- Public keys are retrieved from the server and cached in client memory.
- Private keys remain in client memory and are not transmitted to the server.
- Identical login credentials regenerate the same key pair across devices.

## 2. Functional Testing

The encryption implementation was tested for:

- Deterministic key generation.
- Different passwords generating different keys.
- Arabic text, emojis, quotes, backslashes and special characters.
- Random nonce generation.
- Incorrect key rejection.
- Modified ciphertext rejection.
- Public key caching.
- Decryption of sent and received messages.
- HTTP long-polling and WebSocket communication.
- Encrypted message storage in the server database.

## 3. Local Performance Benchmark

The benchmark used a 100-byte message with 20 messages in each direction for each mode.

| Metric | Encrypted | Unencrypted |
|---|---:|---:|
| Messages tested | 40 | 40 |
| Successful messages | 40 | 40 |
| Success rate | 100% | 100% |
| Average preparation time | 0.2650 ms | 0.0000 ms |
| Average reading time | 0.1150 ms | 0.0000 ms |
| Average JSON body size | 216 bytes | 116 bytes |

The encrypted message body required an additional 100 bytes, representing an 86.21% size overhead.

The measured unencrypted processing times were below the effective timer resolution.

## 4. Network Performance Benchmark

The network benchmark was conducted using HTTP long-polling between a laptop and a smartphone connected to the same local network.

Each test used 20 requests with a 100-byte application payload.

| Direction | Mode | Successful | Average RTT | JSON request body |
|---|---|---:|---:|---:|
| Laptop to phone | Encrypted | 20/20 | 485.590 ms | 340 B |
| Phone to laptop | Encrypted | 20/20 | 212.050 ms | 340 B |
| Laptop to phone | Unencrypted | 20/20 | 308.025 ms | 222 B |
| Phone to laptop | Unencrypted | 20/20 | 194.000 ms | 222 B |

### Overall Results

- Total successful round trips: 80/80.
- Overall success rate: 100%.
- Average encrypted RTT: 348.820 ms.
- Average unencrypted RTT: 251.013 ms.
- Observed average latency increase: 38.96%.
- Additional JSON body size: 118 bytes.
- Network message body size overhead: 53.15%.

The measured latency difference includes network variability and transport processing, rather than encryption processing alone. The measured sizes exclude the outer message envelope and network protocol headers.

## 5. Benchmark Security

Unencrypted messages are permitted only when the server environment variable ALLOW_PLAINTEXT_BENCHMARK is explicitly set to 1.

Normal operation rejects plaintext message bodies. Benchmark mode must only be enabled in a controlled testing environment using non-sensitive test messages.

## 6. Security and Testing Limitations

- The server can observe sender, recipient, timestamps and message sizes.
- A malicious server could substitute public keys because independent public key verification is not implemented.
- Weak passwords remain vulnerable to password-guessing attacks.
- Losing the original password prevents regeneration of the original encryption keys.
- Static password-derived keys do not provide forward secrecy.
- The network benchmark used one laptop and one smartphone instead of two smartphones.
- Final integrated application testing is still required.

## 7. Conclusion

The implemented encryption module successfully recovered all messages in the local and network benchmarks. Encryption introduced additional processing time and message body size while maintaining a 100% success rate in the conducted tests.
