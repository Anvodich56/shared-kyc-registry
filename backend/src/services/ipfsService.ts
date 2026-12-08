import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function toBase58(buffer: Buffer): string {
  let num = BigInt('0x' + buffer.toString('hex'));
  let encoded = '';
  while (num > 0n) {
    const rem = Number(num % 58n);
    num = num / 58n;
    encoded = BASE58_ALPHABET[rem] + encoded;
  }
  for (const byte of buffer) {
    if (byte === 0) encoded = '1' + encoded;
    else break;
  }
  return encoded;
}

export interface IpfsStatus {
  mode: 'private-kubo' | 'local-sim-ipfs';
  connected: boolean;
  endpoint: string;
}

export class IpfsService {
  private readonly storeDir: string;
  private readonly blockchainMode: string;
  private readonly ipfsApiUrl: string;

  constructor(dataDir: string, blockchainMode: string, ipfsApiUrl: string) {
    this.storeDir = path.join(dataDir, 'ipfs-store');
    this.blockchainMode = blockchainMode;
    this.ipfsApiUrl = ipfsApiUrl.replace(/\/$/, '');
    fs.mkdirSync(this.storeDir, { recursive: true });
  }

  private computeCidV0(content: Buffer): string {
    const digest = crypto.createHash('sha256').update(content).digest();
    const multihash = Buffer.concat([Buffer.from([0x12, 0x20]), digest]);
    return toBase58(multihash);
  }

  async addFile(content: Buffer, filename = 'kyc-envelope.json'): Promise<string> {
    if (this.blockchainMode === 'fabric') {
      try {
        const formData = new FormData();
        formData.append('file', new Blob([new Uint8Array(content)]), filename);
        const res = await fetch(`${this.ipfsApiUrl}/api/v0/add?pin=true`, {
          method: 'POST',
          body: formData,
        });
        if (!res.ok) {
          throw new Error(`IPFS add failed with status ${res.status}`);
        }
        const json = (await res.json()) as { Hash: string };
        return json.Hash;
      } catch (err) {
        throw new Error(`Private IPFS unreachable at ${this.ipfsApiUrl}: ${(err as Error).message}`);
      }
    }

    const cid = this.computeCidV0(content);
    const filePath = path.join(this.storeDir, `${cid}.json`);
    fs.writeFileSync(filePath, content);
    return cid;
  }

  async catFile(cid: string): Promise<Buffer> {
    if (this.blockchainMode === 'fabric') {
      const res = await fetch(`${this.ipfsApiUrl}/api/v0/cat?arg=${encodeURIComponent(cid)}`, {
        method: 'POST',
      });
      if (!res.ok) {
        throw new Error(`IPFS cat failed for CID ${cid} (status ${res.status})`);
      }
      const ab = await res.arrayBuffer();
      return Buffer.from(ab);
    }

    const filePath = path.join(this.storeDir, `${cid}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`IPFS object "${cid}" was erased or not found in off-chain storage.`);
    }
    return fs.readFileSync(filePath);
  }

  /**
   * Law 91/2025/QH15 Art. 4 Erasure: unpin from Private IPFS & run repo GC (or delete local file)
   */
  async unpinAndGc(cid: string): Promise<void> {
    if (this.blockchainMode === 'fabric') {
      await fetch(`${this.ipfsApiUrl}/api/v0/pin/rm?arg=${encodeURIComponent(cid)}`, {
        method: 'POST',
      });
      await fetch(`${this.ipfsApiUrl}/api/v0/repo/gc`, { method: 'POST' });
      return;
    }
    const filePath = path.join(this.storeDir, `${cid}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  simulateOneByteTamper(originalBuffer: Buffer): Buffer {
    const tampered = Buffer.from(originalBuffer);
    if (tampered.length > 10) {
      tampered[tampered.length - 5] = tampered[tampered.length - 5] ^ 0x01;
    }
    return tampered;
  }

  resetLocalStore(): void {
    if (fs.existsSync(this.storeDir)) {
      for (const file of fs.readdirSync(this.storeDir)) {
        fs.unlinkSync(path.join(this.storeDir, file));
      }
    }
  }

  async getStatus(): Promise<IpfsStatus> {
    if (this.blockchainMode === 'fabric') {
      try {
        const res = await fetch(`${this.ipfsApiUrl}/api/v0/id`, { method: 'POST' });
        return {
          mode: 'private-kubo',
          connected: res.ok,
          endpoint: this.ipfsApiUrl,
        };
      } catch {
        return {
          mode: 'private-kubo',
          connected: false,
          endpoint: this.ipfsApiUrl,
        };
      }
    }
    return {
      mode: 'local-sim-ipfs',
      connected: true,
      endpoint: this.storeDir,
    };
  }
}
