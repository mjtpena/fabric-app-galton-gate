import { date, decimal, entity, role, text, uuid } from '@microsoft/rayfin-core';

/** Immutable chargeback ledger entry. Authenticated create and read only; no update or delete. */
@entity()
@role('authenticated', ['read', 'create'])
export class Chargeback {
  @uuid() id!: string;
  @text({ min: 3, max: 20 }) orderNo!: string;
  @decimal() amount!: number;
  @decimal() fee!: number;
  @date() receivedAt!: Date;
  @text({ min: 2, max: 20 }) reasonCode!: string;
}
