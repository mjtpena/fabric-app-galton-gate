import { boolean, entity, int, role, text, uuid } from '@microsoft/rayfin-core';

/** Risk scoring rule (peg on the Galton board). All authenticated users read; Fraud lead writes in domain. */
@entity()
@role('authenticated', ['read', 'create', 'update'])
export class RiskRule {
  @uuid() id!: string;
  @text({ min: 2, max: 30 }) code!: string;
  @text({ min: 3, max: 80 }) label!: string;
  @int() points!: number;
  @boolean() enabled!: boolean;
}
