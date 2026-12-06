import sodium from 'libsodium-wrappers-sumo';

const BASE64 = sodium.base64_variants.ORIGINAL;
const TRUST_STORAGE = 'rayner-chat-trusted-signers-v1';

export async function readyCrypto() {
  await sodium.ready;
  return sodium;
}

const encode = (bytes) => sodium.to_base64(bytes, BASE64);
const decode = (value) => sodium.from_base64(value, BASE64);

function deriveVaultKey(passphrase, salt) {
  return sodium.crypto_pwhash(
    sodium.crypto_secretbox_KEYBYTES,
    passphrase,
    salt,
    sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_ALG_ARGON2ID13
  );
}

function encryptPrivateKeys(boxPrivateKey, signPrivateKey, passphrase) {
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const wrappingKey = deriveVaultKey(passphrase, salt);
  const privateBundle = sodium.from_string(JSON.stringify({
    boxPrivateKey: encode(boxPrivateKey),
    signPrivateKey: encode(signPrivateKey)
  }));
  const ciphertext = sodium.crypto_secretbox_easy(privateBundle, nonce, wrappingKey);
  sodium.memzero(wrappingKey);
  sodium.memzero(privateBundle);
  return { version: 1, salt: encode(salt), nonce: encode(nonce), ciphertext: encode(ciphertext) };
}

export async function createChatIdentity(passphrase, memberId) {
  await readyCrypto();
  const boxKeys = sodium.crypto_box_keypair();
  const signingKeys = sodium.crypto_sign_keypair();
  const vault = encryptPrivateKeys(boxKeys.privateKey, signingKeys.privateKey, passphrase);
  return {
    memberId,
    publicKey: encode(boxKeys.publicKey),
    signPublicKey: encode(signingKeys.publicKey),
    privateKey: boxKeys.privateKey,
    signPrivateKey: signingKeys.privateKey,
    vault
  };
}

export async function unlockChatIdentity(vault, passphrase, memberId, publicKey, signPublicKey) {
  await readyCrypto();
  const salt = decode(vault.salt);
  const nonce = decode(vault.nonce);
  const wrappingKey = deriveVaultKey(passphrase, salt);
  let privateBundle;
  try {
    privateBundle = sodium.crypto_secretbox_open_easy(decode(vault.ciphertext), nonce, wrappingKey);
    const keys = JSON.parse(sodium.to_string(privateBundle));
    const privateKey = decode(keys.boxPrivateKey);
    const signPrivateKey = decode(keys.signPrivateKey);
    if (encode(sodium.crypto_scalarmult_base(privateKey)) !== publicKey
      || encode(sodium.crypto_sign_ed25519_sk_to_pk(signPrivateKey)) !== signPublicKey) {
      throw new Error('This recovery key does not match your chat identity.');
    }
    return { memberId, publicKey, signPublicKey, privateKey, signPrivateKey, vault };
  } catch (error) {
    if (error.message.includes('does not match')) throw error;
    throw new Error('That passphrase did not unlock this chat identity.');
  } finally {
    sodium.memzero(wrappingKey);
    if (privateBundle) sodium.memzero(privateBundle);
  }
}

export async function createRecoveryFile(identity) {
  await readyCrypto();
  const recovery = {
    format: 'rayner-system-chat-recovery',
    version: 1,
    memberId: identity.memberId,
    publicKey: identity.publicKey,
    signPublicKey: identity.signPublicKey,
    vault: identity.vault
  };
  return new Blob([JSON.stringify(recovery, null, 2)], { type: 'application/json' });
}

export function clearChatIdentity(identity) {
  if (identity?.privateKey) sodium.memzero(identity.privateKey);
  if (identity?.signPrivateKey) sodium.memzero(identity.signPrivateKey);
}

export async function readRecoveryFile(file) {
  const recovery = JSON.parse(await file.text());
  if (recovery.format !== 'rayner-system-chat-recovery' || recovery.version !== 1
    || typeof recovery.publicKey !== 'string' || typeof recovery.signPublicKey !== 'string'
    || !recovery.vault?.ciphertext || !recovery.vault?.salt || !recovery.vault?.nonce) {
    throw new Error('This is not a valid RAYNER SYSTEM chat recovery file.');
  }
  return recovery;
}

export async function encryptChatMessage(text, identity, participants) {
  await readyCrypto();
  const messageKey = sodium.randombytes_buf(sodium.crypto_secretbox_KEYBYTES);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const plaintext = sodium.from_string(text);
  const ciphertext = sodium.crypto_secretbox_easy(plaintext, nonce, messageKey);
  const nonceText = encode(nonce);
  const ciphertextText = encode(ciphertext);
  const recipients = new Map(participants
    .filter((participant) => participant.publicKey)
    .map((participant) => [participant.id, participant]));
  recipients.set(identity.memberId, { id: identity.memberId, publicKey: identity.publicKey });
  const keyShares = Array.from(recipients.values()).map((participant) => ({
    recipientId: participant.id,
    wrappedKey: encode(sodium.crypto_box_seal(messageKey, decode(participant.publicKey)))
  }));
  const signaturePayload = JSON.stringify({ senderId: identity.memberId, nonce: nonceText, ciphertext: ciphertextText });
  const signature = encode(sodium.crypto_sign_detached(sodium.from_string(signaturePayload), identity.signPrivateKey));
  sodium.memzero(messageKey);
  sodium.memzero(plaintext);
  return { senderId: identity.memberId, ciphertext: ciphertextText, nonce: nonceText, signature, keyShares };
}

function getTrustedKeys() {
  try { return JSON.parse(localStorage.getItem(TRUST_STORAGE) || '{}'); }
  catch { return {}; }
}

export async function decryptChatMessage(message, identity) {
  await readyCrypto();
  if (!message.senderSignPublicKey) throw new Error('Sender identity is unavailable.');
  const trustedKeys = getTrustedKeys();
  const existingKey = trustedKeys[message.senderId];
  if (existingKey && existingKey !== message.senderSignPublicKey) {
    throw new Error('Sender signing key changed. Verify their new fingerprint before trusting this message.');
  }
  const firstContact = !existingKey;
  if (firstContact) {
    trustedKeys[message.senderId] = message.senderSignPublicKey;
    localStorage.setItem(TRUST_STORAGE, JSON.stringify(trustedKeys));
  }

  const signaturePayload = JSON.stringify({ senderId: message.senderId, nonce: message.nonce, ciphertext: message.ciphertext });
  const validSignature = sodium.crypto_sign_verify_detached(
    decode(message.signature),
    sodium.from_string(signaturePayload),
    decode(message.senderSignPublicKey)
  );
  if (!validSignature) throw new Error('Message signature is invalid.');

  const messageKey = sodium.crypto_box_seal_open(
    decode(message.wrappedKey),
    decode(identity.publicKey),
    identity.privateKey
  );
  try {
    const plaintext = sodium.crypto_secretbox_open_easy(decode(message.ciphertext), decode(message.nonce), messageKey);
    const text = sodium.to_string(plaintext);
    sodium.memzero(plaintext);
    return { text, firstContact };
  } catch {
    throw new Error('Message could not be decrypted.');
  } finally {
    sodium.memzero(messageKey);
  }
}

export async function fingerprintForKey(publicKey) {
  await readyCrypto();
  const fingerprint = sodium.to_hex(sodium.crypto_generichash(16, decode(publicKey))).toUpperCase();
  return fingerprint.match(/.{1,4}/g).join(' ');
}
