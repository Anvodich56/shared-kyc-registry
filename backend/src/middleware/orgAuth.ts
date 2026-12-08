import { NextFunction, Request, Response } from 'express';

export interface CallerIdentity {
  mspId: 'Org1MSP' | 'Org2MSP' | 'Org3MSP';
  bankCode: 'BANK_A' | 'BANK_B' | 'NHNN_CIC_SUPERVISOR';
  role: string;
}

export interface OrgTokenMap {
  BANK_A: string;
  BANK_B: string;
  NHNN_CIC_SUPERVISOR: string;
}

export interface AuthenticatedRequest extends Request {
  caller?: CallerIdentity;
}

export function createOrgAuthMiddleware(tokens: OrgTokenMap) {
  const tokenLookup = new Map<string, CallerIdentity>([
    [tokens.BANK_A, { mspId: 'Org1MSP', bankCode: 'BANK_A', role: 'bank_member' }],
    [tokens.BANK_B, { mspId: 'Org2MSP', bankCode: 'BANK_B', role: 'bank_member' }],
    [
      tokens.NHNN_CIC_SUPERVISOR,
      { mspId: 'Org3MSP', bankCode: 'NHNN_CIC_SUPERVISOR', role: 'cic_supervisor' },
    ],
  ]);

  return function requireOrgAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken = String(req.headers['x-org-token'] || '').trim();
    const token = bearer || headerToken;

    if (!token || !tokenLookup.has(token)) {
      res.status(401).json({
        error: 'UNAUTHORIZED: Missing or invalid organization token (Authorization: Bearer <token> or x-org-token).',
      });
      return;
    }

    req.caller = tokenLookup.get(token)!;
    next();
  };
}
