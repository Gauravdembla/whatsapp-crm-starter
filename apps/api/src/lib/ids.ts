import { v7 as uuidv7, v5 as uuidv5, validate } from 'uuid';
export const newId = (): string => uuidv7();
export const isUuid = (s: string): boolean => validate(s);
/** Deterministic id for migrated rows so re-runs are idempotent. */
const NS = '2b7a0d1e-3a4f-4c5e-9b1a-aoe000000001'.replace('aoe', '0a0');
export const legacyUuid = (legacyId: string): string => uuidv5(legacyId, NS);
