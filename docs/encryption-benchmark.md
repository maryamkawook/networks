# Person 2 — End-to-End Encryption and Performance Evaluation

## 1. Encryption Implementation

The messaging application uses a locally hosted libsodium.js library to implement end-to-end encryption.

- Argon2id derives authentication hashes and encryption seeds using separate deterministic salts.
- X25519 generates public and private key pairs and establishes shared cryptographic key material.
- XSalsa20-Poly1305 provides authenticated message encryption.
- A fresh random 24-byte nonce is generated for every encrypted message.
- Public keys are retrieved from the server and cached in client memory.
- Private keys remain in client memory and are not transmitted to the server.
- Identical login credentials regenerate the same key pair across devices.

## 2. Functional Testing

The encryption implementation was successfully tested for:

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
- Encrypted envelope verification in server logs.
- Plaintext rejection when benchmark mode is disabled.
- Integration with the final chat interface.
- Message history recovery across physical devices.
- Offline message recovery.
- Automatic reconnection without duplicate messages.
- Continued encrypted communication after reconnection.

### Final Regression Testing

| Test | Result |
|---|---|
| Core encryption tests | 14/14 passed |
| Session and caching tests | 11/11 passed |
| Plaintext rejection | Passed |
| Cross-protocol communication | Passed |
| Offline message recovery | Passed |
| Reconnection without duplicate messages | Passed |
| Encryption after reconnection | Passed |

All seven regression test categories were successfully completed on the final merged application.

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

## 4. Preliminary Network Performance Benchmark

The preliminary network benchmark was conducted using HTTP long-polling between a laptop and a smartphone connected to the same local network.

Each test used 20 requests with a 100-byte application payload.

| Direction | Mode | Successful | Average RTT | JSON message body |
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

The measured latency difference includes network variability and transport processing rather than encryption processing alone.

The measured sizes exclude the outer message envelope and network protocol headers.

## 5. Final Two-Smartphone Network Performance Benchmark

The final network benchmark was conducted using two smartphones connected to the same local network.

HTTP long-polling was used for both encrypted and unencrypted communication to maintain consistent transport conditions.

Each test used 20 round trips with a 100-byte application payload. Both communication directions were tested for each encryption mode.

| Direction | Mode | Successful | Average RTT | JSON message body |
|---|---|---:|---:|---:|
| Alice to Bob | Encrypted | 20/20 | 1064.100 ms | 340 B |
| Bob to Alice | Encrypted | 20/20 | 741.400 ms | 340 B |
| Alice to Bob | Unencrypted | 20/20 | 1011.600 ms | 222 B |
| Bob to Alice | Unencrypted | 20/20 | 852.800 ms | 222 B |

### Overall Results

| Metric | Encrypted | Unencrypted |
|---|---:|---:|
| Round trips tested | 40 | 40 |
| Successful round trips | 40 | 40 |
| Success rate | 100% | 100% |
| Average RTT | 902.750 ms | 932.200 ms |
| Average JSON body size | 340 bytes | 222 bytes |

### Message Body Size Overhead

Size overhead = ((Encrypted size - Unencrypted size) / Unencrypted size) × 100

Size overhead = ((340 - 222) / 222) × 100

Size overhead = 53.15%

The encrypted message body required an additional 118 bytes.

### Observed Round-Trip Time Difference

RTT difference = ((Encrypted RTT - Unencrypted RTT) / Unencrypted RTT) × 100

RTT difference = ((902.750 - 932.200) / 932.200) × 100

RTT difference = -3.16%

The encrypted average RTT was 29.45 ms lower than the unencrypted average RTT in this particular experiment.

This result does not establish that encryption improves network performance. Network variability, device scheduling, server processing and HTTP polling influence the measured round-trip times.

### Final Benchmark Summary

- Total successful round trips: 80/80.
- Overall success rate: 100%.
- Encrypted average RTT: 902.750 ms.
- Unencrypted average RTT: 932.200 ms.
- Additional JSON message body size: 118 bytes.
- Message body size overhead: 53.15%.
- Observed RTT difference: -3.16%.

## 6. Benchmark Comparison

| Metric | Local Benchmark | Preliminary Network Benchmark | Final Two-Smartphone Benchmark |
|---|---:|---:|---:|
| Successful tests | 80/80 | 80/80 | 80/80 |
| Success rate | 100% | 100% | 100% |
| Encrypted body size | 216 B | 340 B | 340 B |
| Unencrypted body size | 116 B | 222 B | 222 B |
| Body size overhead | 86.21% | 53.15% | 53.15% |

The network benchmark message bodies are larger than the local benchmark message bodies because the network benchmark includes additional application-level information required to identify and process benchmark requests and responses.

All three benchmark experiments successfully completed their intended message exchanges.

## 7. Benchmark Security

Unencrypted messages are permitted only when the server environment variable ALLOW_PLAINTEXT_BENCHMARK is explicitly set to 1.

Normal operation rejects plaintext message bodies. Benchmark mode must only be enabled in a controlled testing environment using non-sensitive test messages.

After completing the performance benchmarks:

- ALLOW_PLAINTEXT_BENCHMARK was set to 0.
- Server-side plaintext rejection was verified.
- The server was restarted in encrypted-only mode.
- Encrypted communication was successfully verified.

Plaintext rejection was also successfully retested on the final merged application.

Server logs and database inspection confirmed that the tested encrypted message bodies contained nonce and ciphertext rather than readable message content.

## 8. Security and Testing Limitations

- The server can observe sender, recipient, timestamps and message sizes.
- A malicious server could substitute public keys because independent public key verification is not implemented.
- Weak passwords remain vulnerable to password-guessing attacks.
- Losing the original password prevents regeneration of the original encryption keys.
- Static password-derived keys do not provide forward secrecy.
- Secure client delivery and authentication traffic require a trusted connection.
- Network round-trip times include network variability and transport processing, not only cryptographic processing.
- Message body size measurements exclude the outer message envelope and network protocol headers.
- The network benchmarks were conducted using HTTP long-polling on a local network and may not represent performance under different network conditions.
- The benchmark results represent the conducted experiments and do not establish a universal performance guarantee.

## 9. Conclusion

The implemented encryption module successfully recovered all messages in the local, preliminary network and final two-smartphone benchmarks.

All three benchmark experiments achieved a 100% success rate.

The local benchmark measured additional cryptographic processing time and an 86.21% message body size overhead. Both network benchmarks measured a consistent 53.15% message body size overhead.

The observed network latency differences varied between experiments because round-trip measurements include network conditions and transport processing in addition to encryption and decryption.

The encryption implementation was successfully integrated with the authentication system, WebSocket communication, HTTP long-polling communication and the final chat interface.

Final regression testing confirmed successful encrypted communication, cross-device history recovery, offline message recovery, automatic reconnection and plaintext rejection during normal operation.

The Person 2 encryption implementation, performance evaluation and final integration testing have been completed.
