
// Person 2 - Encryption Performance Benchmark

// Calculate the size of a JSON body in bytes.
function getBodySize(body) {
    return new TextEncoder().encode(
        JSON.stringify(body)
    ).length;
}


// Prepare a message for benchmarking.
async function prepareBenchmarkMessage(
    peerPublicKey,
    text,
    myPrivateKey,
    mode = "encrypted"
) {
    const start = performance.now();

    let body;

    if (mode === "encrypted") {
        body = await encrypt(
            peerPublicKey,
            text,
            myPrivateKey
        );
    } else if (mode === "unencrypted") {
        // Only for controlled benchmark tests.
        body = {
            plaintext: text
        };
    } else {
        throw new Error("Invalid benchmark mode");
    }

    const end = performance.now();

    return {
        mode: mode,
        body: body,
        processing_ms: end - start,
        body_bytes: getBodySize(body)
    };
}


// Read a benchmark message.
async function readBenchmarkMessage(
    body,
    peerPublicKey,
    myPrivateKey,
    mode = "encrypted"
) {
    const start = performance.now();

    let text;

    if (mode === "encrypted") {
        text = await decrypt(
            body,
            peerPublicKey,
            myPrivateKey
        );
    } else if (mode === "unencrypted") {
        if (typeof body.plaintext !== "string") {
            throw new Error("Invalid plaintext body");
        }

        text = body.plaintext;
    } else {
        throw new Error("Invalid benchmark mode");
    }

    const end = performance.now();

    return {
        text: text,
        processing_ms: end - start
    };
}


// Calculate the percentage increase in body size.
function calculateSizeOverhead(
    encryptedBytes,
    unencryptedBytes
) {
    if (unencryptedBytes <= 0) {
        throw new Error("Invalid message size");
    }

    return (
        (encryptedBytes - unencryptedBytes) /
        unencryptedBytes
    ) * 100;
}


// Calculate the average of measured values.
function calculateAverage(values) {
    if (values.length === 0) {
        return 0;
    }

    return values.reduce(
        (sum, value) => sum + value, 0
    ) / values.length;
}
