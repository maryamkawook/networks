
// End-to-end encryption module
// Person 2 - CSEN 503 Messaging Project

let sodiumLib = null;

// Wait until the libsodium library is ready.
async function initCrypto() {
    if (sodiumLib) {
        return sodiumLib;
    }

    if (!window.sodium) {
        throw new Error("Libsodium is not loaded");
    }

    await window.sodium.ready;
    sodiumLib = window.sodium;

    if (typeof sodiumLib.crypto_pwhash !== "function") {
        throw new Error("Libsodium sumo build is required");
    }

    return sodiumLib;
}

// Generate a deterministic salt for each purpose.
function makeSalt(sodium, username, purpose) {
    return sodium.crypto_generichash(
        sodium.crypto_pwhash_SALTBYTES,
        sodium.from_string(
            "CSEN503:v1:" + purpose + ":" + username
        )
    );
}

// Derive authentication and encryption keys.
async function deriveKeys(username, password) {
    const sodium = await initCrypto();

    username = username.trim();

    if (!username || !password) {
        throw new Error("Username and password are required");
    }

    // Separate salts for authentication and encryption.
    const authSalt = makeSalt(sodium, username, "auth");
    const keySalt = makeSalt(sodium, username, "key");

    // Derive authentication hash using Argon2id.
    const authHash = sodium.crypto_pwhash(
        32,
        password,
        authSalt,
        sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_ALG_ARGON2ID13
    );

    // Derive a separate 32-byte encryption seed.
    const seed = sodium.crypto_pwhash(
        32,
        password,
        keySalt,
        sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
        sodium.crypto_pwhash_ALG_ARGON2ID13
    );

    // Generate the X25519 key pair.
    const keyPair = sodium.crypto_box_seed_keypair(seed);

    const variant = sodium.base64_variants.ORIGINAL;

    const result = {
        auth_hash: sodium.to_base64(authHash, variant),
        public_key: sodium.to_base64(
            keyPair.publicKey, variant
        ),
        private_key: keyPair.privateKey
    };

    // Clear temporary sensitive values.
    sodium.memzero(seed);
    sodium.memzero(authHash);

    return result;
}



// Encrypt a message using the recipient's public key.
async function encrypt(peerPublicKey, text, myPrivateKey) {
    const sodium = await initCrypto();
    const variant = sodium.base64_variants.ORIGINAL;

    const publicKey = sodium.from_base64(
        peerPublicKey, variant
    );

    // Generate the shared secret key.
    const sharedKey = sodium.crypto_box_beforenm(
        publicKey, myPrivateKey
    );

    try {
        // Generate a fresh random nonce.
        const nonce = sodium.randombytes_buf(
            sodium.crypto_box_NONCEBYTES
        );

        // Encrypt and authenticate the message.
        const ciphertext = sodium.crypto_box_easy_afternm(
            sodium.from_string(text),
            nonce,
            sharedKey
        );

        // Return the agreed message body format.
        return {
            nonce: sodium.to_base64(nonce, variant),
            ciphertext: sodium.to_base64(
                ciphertext, variant
            )
        };
    } finally {
        sodium.memzero(sharedKey);
    }
}


// Decrypt a message using the other user's public key.
async function decrypt(body, peerPublicKey, myPrivateKey) {
    const sodium = await initCrypto();
    const variant = sodium.base64_variants.ORIGINAL;

    const publicKey = sodium.from_base64(
        peerPublicKey, variant
    );

    const sharedKey = sodium.crypto_box_beforenm(
        publicKey, myPrivateKey
    );

    try {
        const nonce = sodium.from_base64(
            body.nonce, variant
        );

        const ciphertext = sodium.from_base64(
            body.ciphertext, variant
        );

        const plaintext = sodium.crypto_box_open_easy_afternm(
            ciphertext,
            nonce,
            sharedKey
        );

        return sodium.to_string(plaintext);
    } finally {
        sodium.memzero(sharedKey);
    }
}



// Cache public keys in memory.
const publicKeyCache = new Map();

// Retrieve a user's public key.
async function getPublicKey(username) {
    username = username.trim();

    if (!username) {
        throw new Error("Username is required");
    }

    // Return our own public key if requested.
    if (window.session &&
        username === window.session.username) {
        return window.session.publicKey;
    }

    // Use the cached key if available.
    if (publicKeyCache.has(username)) {
        return publicKeyCache.get(username);
    }

    // Otherwise, request the key from the server.
    const response = await fetch(
        "/pubkey/" + encodeURIComponent(username)
    );

    if (!response.ok) {
        throw new Error(
            "Could not retrieve public key for " + username
        );
    }

    const data = await response.json();

    if (data.username !== username ||
        typeof data.public_key !== "string") {
        throw new Error("Invalid public key response");
    }

    // Validate the public key.
    const sodium = await initCrypto();

    const keyBytes = sodium.from_base64(
        data.public_key,
        sodium.base64_variants.ORIGINAL
    );

    if (keyBytes.length !== sodium.crypto_box_PUBLICKEYBYTES) {
        throw new Error("Invalid public key length");
    }

    // Save the key for future messages.
    publicKeyCache.set(username, data.public_key);

    return data.public_key;
}

// Clear cached keys when a new login occurs.
window.addEventListener("logged-in", function () {
    publicKeyCache.clear();
});



// Encrypt a message for a recipient.
async function encryptForUser(username, text) {
    const session = window.session;

    if (!session || !session.privateKey) {
        throw new Error("You must log in first");
    }

    const peerPublicKey = await getPublicKey(username);

    return encrypt(
        peerPublicKey,
        text,
        session.privateKey
    );
}


// Decrypt a received or previously sent message.
async function decryptMessage(msg) {
    const session = window.session;

    if (!session || !session.privateKey) {
        throw new Error("You must log in first");
    }

    const me = session.username;

    // Make sure the message belongs to this user.
    if (msg.from !== me && msg.to !== me) {
        throw new Error("Message does not belong to this user");
    }

    // Identify the other person in the conversation.
    const peer = msg.from === me
        ? msg.to
        : msg.from;

    const peerPublicKey = await getPublicKey(peer);

    return decrypt(
        msg.body,
        peerPublicKey,
        session.privateKey
    );
}
