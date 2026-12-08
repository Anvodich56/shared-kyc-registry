declare module '@grpc/grpc-js' {
  export const credentials: {
    createSsl(rootCerts?: Buffer): unknown;
  };
  export class Client {
    constructor(address: string, credentials: unknown, options?: Record<string, unknown>);
    close(): void;
  }
}

declare module '@hyperledger/fabric-gateway' {
  export const signers: {
    newPrivateKeySigner(privateKey: unknown): unknown;
  };
  export function connect(options: {
    client: unknown;
    identity: { mspId: string; credentials: Buffer };
    signer: unknown;
  }): {
    getNetwork(channelName: string): {
      getContract(chaincodeName: string): {
        submitAsync(
          name: string,
          options?: { arguments?: string[] }
        ): Promise<{
          getResult(): Uint8Array;
          getTransactionId(): string;
          getStatus(): Promise<{ successful: boolean; code: number; blockNumber: bigint | number }>;
        }>;
        evaluateTransaction(name: string, ...args: string[]): Promise<Uint8Array>;
      };
    };
    close(): void;
  };
}
