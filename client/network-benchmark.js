
// Person 2 - Network Encryption Benchmark

const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const runBtn = document.getElementById("run");

const transport = HttpTransport;

const pending = new Map();
const received = new Set();

let connected = false;
let running = false;

function log(text) {
    resultsEl.textContent += text + "\n";
}

// Generate UUID on HTTP and HTTPS.
function makeId() {
    const bytes = crypto.getRandomValues(
        new Uint8Array(16)
    );

    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;

    const hex = Array.from(bytes, b =>
        b.toString(16).padStart(2, "0")
    ).join("");

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20)
    ].join("-");
}

function updateButton() {
    runBtn.disabled = !connected || running;
}

// Send a benchmark message.
async function sendBenchmark(peer, text, mode) {
    const body = mode === "encrypted"
        ? await encryptForUser(peer, text)
        : { plaintext: text };

    const success = await transport.send({
        type: "send",
        client_msg_id: makeId(),
        to: peer,
        body: body,
        sent_at: Date.now()
    });

    if (!success) {
        throw new Error("Message sending failed");
    }

    return getBodySize(body);
}

// Handle incoming messages.
async function handleMessage(msg) {

    if (msg.type === "connected") {
        connected = true;

        statusEl.textContent =
            "Connected as " + window.session.username;

        updateButton();
        return;
    }

    if (msg.type === "disconnected") {
        connected = false;
        statusEl.textContent = "Disconnected";
        updateButton();
        return;
    }

    if (msg.type !== "msg") return;

    // Ignore our own messages.
    if (msg.from === window.session.username) return;

    if (msg.to !== window.session.username) return;

    try {
        const mode =
            typeof msg.body.plaintext === "string"
                ? "unencrypted"
                : "encrypted";

        const text = mode === "encrypted"
            ? await decryptMessage(msg)
            : msg.body.plaintext;

        let data;

        try {
            data = JSON.parse(text);
        } catch {
            return;
        }

        if (data.benchmark !== true) return;

        if (data.kind === "request") {

            // Ignore historical benchmark requests.
            if (Math.abs(
                Date.now() - msg.server_ts
            ) > 60000) return;

            if (received.has(data.id)) return;

            received.add(data.id);

            const reply = JSON.stringify({
                benchmark: true,
                kind: "reply",
                id: data.id,
                payload: data.payload
            });

            await sendBenchmark(
                msg.from,
                reply,
                mode
            );

            log("Received and replied: " + mode);
        }

        if (data.kind === "reply") {
            const item = pending.get(data.id);

            if (!item) return;

            if (
                msg.from !== item.peer ||
                mode !== item.mode ||
                data.payload !== item.payload
            ) return;

            clearTimeout(item.timer);

            pending.delete(data.id);

            item.resolve(
                performance.now() - item.start
            );
        }

    } catch (err) {
        log("Error: " + err.message);
    }
}

// Run the benchmark.
async function runBenchmark() {

    const peer = document
        .getElementById("peer").value.trim();

    const mode = document
        .getElementById("mode").value;

    const count = Number(document
        .getElementById("count").value);

    if (!peer || peer === window.session.username) {
        log("Enter a valid peer username.");
        return;
    }

    if (!Number.isInteger(count) ||
        count < 20 || count > 200) {
        log("Enter a message count from 20 to 200.");
        return;
    }

    running = true;
    updateButton();

    const latencies = [];
    const sizes = [];

    let successful = 0;

    log("\nRunning " + mode + " benchmark...");

    try {

        if (mode === "encrypted") {
            await getPublicKey(peer);
        }

        for (let i = 0; i < count; i++) {

            const id = makeId();
            const payload = "A".repeat(100);

            const text = JSON.stringify({
                benchmark: true,
                kind: "request",
                id: id,
                payload: payload
            });

            const response = new Promise(resolve => {

                const timer = setTimeout(() => {
                    pending.delete(id);
                    resolve(null);
                }, 10000);

                pending.set(id, {
                    start: performance.now(),
                    resolve: resolve,
                    timer: timer,
                    peer: peer,
                    mode: mode,
                    payload: payload
                });
            });

            try {
                const size = await sendBenchmark(
                    peer,
                    text,
                    mode
                );

                sizes.push(size);

                const latency = await response;

                if (latency !== null) {
                    latencies.push(latency);
                    successful++;

                    log(
                        "Message " + (i + 1) +
                        ": " + latency.toFixed(2) +
                        " ms"
                    );
                } else {
                    log("Message " + (i + 1) +
                        ": Timeout");
                }

            } catch (err) {

                const item = pending.get(id);

                if (item) {
                    clearTimeout(item.timer);
                    pending.delete(id);
                    item.resolve(null);
                }

                log("Failed: " + err.message);
            }
        }

        log("\n========== RESULTS ==========");
        log("Protocol: HTTP long-polling");
        log("Mode: " + mode);
        log("Sender: " + window.session.username);
        log("Receiver: " + peer);
        log("Messages tested: " + count);
        log("Successful: " + successful + "/" + count);

        log("Success rate: " +
            (successful / count * 100).toFixed(2) +
            "%");

        log("Average round-trip latency: " +
            (latencies.length
                ? calculateAverage(latencies)
                    .toFixed(3) + " ms"
                : "N/A"));

        log("Average request body size: " +
            (sizes.length
                ? calculateAverage(sizes)
                    .toFixed(2) + " bytes"
                : "N/A"));

        log("=============================");

    } catch (err) {
        log("Benchmark error: " + err.message);
    } finally {
        running = false;
        updateButton();
    }
}

window.addEventListener("logged-in", () => {

    transport.onMessage(handleMessage);

    transport.connect(
        window.session.token,
        0
    );
});

runBtn.addEventListener("click", runBenchmark);

document.getElementById("clear")
    .addEventListener("click", () => {
        resultsEl.textContent = "";
    });
