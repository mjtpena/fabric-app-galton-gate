import { AppMarker } from './AppMarker.js';
import { Chargeback } from './Chargeback.js';
import { Person } from './Person.js';
import { RiskRule } from './RiskRule.js';
import { ShopOrder } from './ShopOrder.js';

export type AppSchema = {
  Person: Person;
  AppMarker: AppMarker;
  ShopOrder: ShopOrder;
  RiskRule: RiskRule;
  Chargeback: Chargeback;
};

export const schema = [Person, AppMarker, ShopOrder, RiskRule, Chargeback];
