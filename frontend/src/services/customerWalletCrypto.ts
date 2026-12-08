/**
 * Browser-Side Customer Identity & Key Vault (WebCrypto SubtleCrypto).
 * Private keys stay strictly inside the browser (non-extractable CryptoKey objects),
 * never sent to or stored on the backend server.
 */

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function spkiToPem(spkiBuf: ArrayBuffer): string {
  const b64 = arrayBufferToBase64(spkiBuf);
  const lines = b64.match(/.{1,64}/g)?.join('\n') || b64;
  return `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----`;
}

function pemToSpki(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  return base64ToArrayBuffer(body);
}

class CustomerWebCryptoWallet {
  private ecdsaPair: CryptoKeyPair | null = null;
  private rsaPair: CryptoKeyPair | null = null;
  private wrappedAesKeys: Map<string, string> = new Map();

  async ensureInitialized(): Promise<{
    customerSigningPubKey: string;
    customerEncryptionPubKey: string;
  }> {
    if (!this.ecdsaPair) {
      // Non-extractable private key!
      this.ecdsaPair = await window.crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify']
      );
    }
    if (!this.rsaPair) {
      this.rsaPair = await window.crypto.subtle.generateKey(
        {
          name: 'RSA-OAEP',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        false,
        ['encrypt', 'decrypt']
      );
    }

    const [ecSpki, rsaSpki] = await Promise.all([
      window.crypto.subtle.exportKey('spki', this.ecdsaPair.publicKey),
      window.crypto.subtle.exportKey('spki', this.rsaPair.publicKey),
    ]);

    return {
      customerSigningPubKey: spkiToPem(ecSpki),
      customerEncryptionPubKey: spkiToPem(rsaSpki),
    };
  }

  saveWrappedAesKey(kycId: string, customerWrappedAesKeyB64: string): void {
    this.wrappedAesKeys.set(kycId, customerWrappedAesKeyB64);
  }

  hasWrappedAesKey(kycId: string): boolean {
    return this.wrappedAesKeys.has(kycId);
  }

  deleteWrappedAesKey(kycId: string): void {
    this.wrappedAesKeys.delete(kycId);
  }

  generateNonce(): string {
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async signPayload(message: string): Promise<string> {
    await this.ensureInitialized();
    const encoded = new TextEncoder().encode(message);
    const sigBuf = await window.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      this.ecdsaPair!.privateKey,
      encoded
    );
    return arrayBufferToBase64(sigBuf);
  }

  /**
   * Unwraps K_aes in-browser using Customer's non-extractable RSA-OAEP private key,
   * then re-wraps K_aes using the Target Bank's RSA-OAEP public key.
   */
  async rewrapAesKeyForBank(kycId: string, bankPublicKeyPem: string): Promise<string> {
    await this.ensureInitialized();
    const customerWrapped = this.wrappedAesKeys.get(kycId);
    if (!customerWrapped) {
      throw new Error(
        `Không tìm thấy khóa AES trong Ví trình duyệt cho ${kycId}. Hãy nạp dữ liệu mẫu hoặc tạo lại hồ sơ từ trình duyệt này.`
      );
    }

    const rawAesKeyBuf = await window.crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      this.rsaPair!.privateKey,
      base64ToArrayBuffer(customerWrapped)
    );

    const bankPubKey = await window.crypto.subtle.importKey(
      'spki',
      pemToSpki(bankPublicKeyPem),
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt']
    );

    const rewrappedBuf = await window.crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      bankPubKey,
      rawAesKeyBuf
    );

    return arrayBufferToBase64(rewrappedBuf);
  }
}

export const customerWallet = new CustomerWebCryptoWallet();
