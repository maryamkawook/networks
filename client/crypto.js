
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

