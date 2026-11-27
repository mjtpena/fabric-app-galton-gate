import type { RiskRule, ShopOrder } from '../model';
import type { GateThresholds, RuleFireRate } from '../domain/rules';

export type LensKey = 'score' | 'value_at_risk' | 'signals' | 'slack' | 'reviewer';
export type ViewRole = 'lead' | 'reviewer';

export interface GaltonBoardProps {
  orders: ShopOrder[];
  rules: RiskRule[];
  ruleRates: RuleFireRate[];
  lens: LensKey;
  viewRole: ViewRole;
  thresholds: GateThresholds;
  previewThresholds: GateThresholds;
  onPreviewChange: (next: GateThresholds) => void;
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string | null) => void;
  focusedRuleCode: string | null;
  onFocusRule: (code: string | null) => void;
  highlightIds?: ReadonlySet<string>;
  now: Date;
}
