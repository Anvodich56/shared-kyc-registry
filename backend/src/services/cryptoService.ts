import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type BankActor = 'BANK_A' | 'BANK_B' | 'NHNN_CIC_SUPERVISOR';

export interface ActorKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

export interface EncryptedKycEnvelope {
  version: '1.0';
  algorithm: 'AES-256-GCM';
  keyWrapAlgorithm: 'RSA-OAEP-SHA256';
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
  createdAt: string;
}

export interface KycPlaintextProfile {
  fullName: string;
  cccdNumber: string;
  dateOfBirth: string;
  phoneNumber: string;
  address: string;
  declaredMonthlyIncomeVnd: number;
  biometricMatchScore: number;
  vneidVerified: boolean;
  issuerBank: string;
  verifiedAt: string;
}

/**
 * Cryptographic Service with:
 * - HMAC-SHA256 customer identity hashing (mitigates CCCD brute-force)
 * - Strictly isolated per-bank RSA-2048 keystores (one file per org, zero customer private keys stored)
 * - Hybrid AES-256-GCM + RSA-OAEP-SHA256 encryption
 */
export class CryptoService {
  private readonly keystoresDir: string;
  private readonly hmacSecret: string;
  private readonly bankKeys: Map<BankActor, ActorKeyPair> = new Map();

  constructor(dataDir: string, hmacSecret: string) {
    this.keystoresDir = path.join(dataDir, 'keystores');
    this.hmacSecret = hmacSecret;
    fs.mkdirSync(this.keystoresDir, { recursive: true });

    for (const actor of ['BANK_A', 'BANK_B', 'NHNN_CIC_SUPERVISOR'] as BankActor[]) {
      this.bankKeys.set(actor, this.loadOrCreateIsolatedKeystore(actor));
    }
  }

  private loadOrCreateIsolatedKeystore(actor: BankActor): ActorKeyPair {
    const filePath = path.join(this.keystoresDir, `${actor.toLowerCase()}.json`);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as ActorKeyPair;
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const pair: ActorKeyPair = { publicKeyPem: publicKey, privateKeyPem: privateKey };
    fs.writeFileSync(filePath, JSON.stringify(pair, null, 2), { encoding: 'utf8', mode: 0o600 });
    return pair;
  }

  hashCustomerIdentity(cccdNumber: string): string {
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(cccdNumber.trim())
      .digest('hex');
  }

  sha256Buffer(buf: Buffer): string {
    return crypto.createHash('sha256').update(buf).digest('hex');
  }

  getOrgPublicKey(actor: BankActor): string {
    const pair = this.bankKeys.get(actor);
    if (!pair) throw new Error(`Unknown organization "${actor}".`);
    return pair.publicKeyPem;
  }

  /**
   * Hybrid Encryption: AES-256-GCM for payload + wraps K_aes with Customer's RSA-OAEP Public Key.
   * Note: Backend NEVER retains K_aes or any Customer private key after returning customerWrappedAesKey.
   */
  encryptKycProfile(
    profile: KycPlaintextProfile,
    customerEncryptionPubKeyPem: string
  ): {
    envelopeBuffer: Buffer;
    fileSha256: string;
    customerWrappedAesKey: string;
  } {
    const aesKey = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);

    const plaintext = Buffer.from(JSON.stringify(profile), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const envelope: EncryptedKycEnvelope = {
      version: '1.0',
      algorithm: 'AES-256-GCM',
      keyWrapAlgorithm: 'RSA-OAEP-SHA256',
      ivBase64: iv.toString('base64'),
      authTagBase64: authTag.toString('base64'),
      ciphertextBase64: encrypted.toString('base64'),
      createdAt: new Date().toISOString(),
    };

    const envelopeBuffer = Buffer.from(JSON.stringify(envelope, null, 2), 'utf8');
    const fileSha256 = this.sha256Buffer(envelopeBuffer);

    const customerWrappedAesKey = crypto
      .publicEncrypt(
        {
          key: customerEncryptionPubKeyPem,
          padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha256',
        },
        aesKey
      )
      .toString('base64');

    return {
      envelopeBuffer,
      fileSha256,
      customerWrappedAesKey,
    };
  }

  /**
   * Target Bank unwraps K_aes using ONLY its own isolated keystore private key and decrypts AES-256-GCM envelope
   */
  decryptKycProfile(
    envelopeBuffer: Buffer,
    encryptedAesKeyBase64: string,
    actor: BankActor
  ): KycPlaintextProfile {
    const pair = this.bankKeys.get(actor);
    if (!pair) throw new Error(`No isolated keystore for "${actor}".`);

    const envelope = JSON.parse(envelopeBuffer.toString('utf8')) as EncryptedKycEnvelope;
    const aesKey = crypto.privateDecrypt(
      {
        key: pair.privateKeyPem,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      Buffer.from(encryptedAesKeyBase64, 'base64')
    );

    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      aesKey,
      Buffer.from(envelope.ivBase64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(envelope.authTagBase64, 'base64'));

    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
      decipher.final(),
    ]);

    return JSON.parse(decrypted.toString('utf8')) as KycPlaintextProfile;
  }
}
