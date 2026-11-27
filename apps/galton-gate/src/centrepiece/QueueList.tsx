import { Link } from 'react-router-dom';

import { Badge, Table, TableWrap, Td, Th, Tr } from '@x10/shared/ui';

import type { ShopOrder } from '../model';
import { PACK_CUTOFF_MIN, URGENT_SLACK_MIN } from '../domain/config';
import {
  checkPickWaveHold,
  evaluateReviewValue,
  isUnresolved,
  scoreToBin,
  sortQueueBySlack,
} from '../domain/rules';

interface QueueListProps {
  orders: ShopOrder[];
  now: Date;
  selectedOrderId: string | null;
  onSelectOrder: (id: string) => void;
}

function statusTone(status: ShopOrder['status']) {
  switch (status) {
    case 'approved':
      return 'ok' as const;
    case 'declined':
      return 'bad' as const;
    case 'escalated':
      return 'warn' as const;
    case 'in_review':
      return 'info' as const;
    default:
      return 'neutral' as const;
  }
}

export function QueueList({ orders, now, selectedOrderId, onSelectOrder }: QueueListProps) {
  const sorted = sortQueueBySlack(orders, now);

  return (
    <TableWrap label="Order fraud review queue ordered by pick-wave slack">
      <Table stickyHeader>
        <thead>
          <tr>
            <Th>Order</Th>
            <Th numeric>Score</Th>
            <Th numeric>Bin</Th>
            <Th>Band</Th>
            <Th numeric>Amount</Th>
            <Th numeric>VOI</Th>
            <Th numeric>Wave slack</Th>
            <Th>Status</Th>
            <Th>Reviewer</Th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((order) => {
            const voi = evaluateReviewValue(order);
            const hold = checkPickWaveHold(order, now);
            const open = isUnresolved(order.status);
            const slackLabel = open
              ? hold.held
                ? `${Math.max(0, Math.round(hold.slackMin))}m (Hold)`
                : `${Math.round(hold.slackMin)}m`
              : '—';
            return (
              <Tr
                key={order.id}
                selected={order.id === selectedOrderId}
                onClick={() => onSelectOrder(order.id)}
              >
                <Td>
                  <Link
                    to={`/bench/${order.id}`}
                    className="font-mono text-ui font-medium text-accent-11 hover:underline"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {order.orderNo}
                  </Link>
                  {order.giftOrder && (
                    <span className="ml-2 text-xs text-muted">Gift</span>
                  )}
                </Td>
                <Td numeric>{order.score}</Td>
                <Td numeric>#{scoreToBin(order.score)}</Td>
                <Td>
                  <Badge
                    tone={
                      order.band === 'decline'
                        ? 'bad'
                        : order.band === 'review'
                          ? 'warn'
                          : 'info'
                    }
                  >
                    {order.band}
                  </Badge>
                </Td>
                <Td numeric>${order.amount.toFixed(0)}</Td>
                <Td numeric>${voi.valueOfInfo.toFixed(2)}</Td>
                <Td numeric>
                  {open && hold.slackMin <= PACK_CUTOFF_MIN ? (
                    <Badge tone="bad">{slackLabel}</Badge>
                  ) : open && hold.slackMin <= URGENT_SLACK_MIN ? (
                    <Badge tone="warn">{slackLabel}</Badge>
                  ) : (
                    <span className="text-muted">{slackLabel}</span>
                  )}
                </Td>
                <Td>
                  <Badge tone={statusTone(order.status)}>{order.status.replace('_', ' ')}</Badge>
                </Td>
                <Td muted>{order.reviewerName ?? 'Unassigned'}</Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableWrap>
  );
}
