import { useCallback, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';

import { useAsync } from '@x10/shared/lib';
import { useApp } from '@x10/shared/runtime';
import {
  Badge,
  Button,
  DataState,
  Dialog,
  Field,
  InlineError,
  Input,
  PageHeader,
  Stat,
  StatStrip,
  Table,
  TableWrap,
  Td,
  Th,
  Toast,
  Tr,
} from '@x10/shared/ui';

import { CHARGEBACK_FEE } from '../domain/config';
import { loadBoardSnapshot, recordChargeback } from '../domain/store';
import type { Schema } from '../model';

export function LedgerPage() {
  const { store } = useApp<Schema>();
  const load = useCallback(() => loadBoardSnapshot(store), [store]);
  const state = useAsync(load, [load]);

  const [showNew, setShowNew] = useState(false);
  const [orderNo, setOrderNo] = useState('');
  const [amount, setAmount] = useState('240');
  const [fee, setFee] = useState(String(CHARGEBACK_FEE));
  const [reasonCode, setReasonCode] = useState('10.4-CNP');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone?: 'ok' | 'bad' } | null>(null);

  const orders = state.data?.orders ?? [];
  const chargebacks = state.data?.chargebacks ?? [];

  const orderMap = useMemo(() => new Map(orders.map((o) => [o.orderNo, o])), [orders]);
  const sorted = useMemo(
    () => [...chargebacks].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
    [chargebacks],
  );

  const onApprovedCount = sorted.filter((c) => orderMap.get(c.orderNo)?.status === 'approved').length;
  const totalAmount = sorted.reduce((s, c) => s + c.amount, 0);
  const totalFees = sorted.reduce((s, c) => s + c.fee, 0);

  const handleCreate = async () => {
    setSaving(true);
    setErr(null);
    try {
      await recordChargeback(store, {
        orderNo,
        amount: Number(amount),
        fee: Number(fee),
        reasonCode,
      });
      await state.reload();
      setShowNew(false);
      setOrderNo('');
      setToast({ message: `Recorded chargeback for ${orderNo.toUpperCase()}.`, tone: 'ok' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to record chargeback.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 py-6">
      <PageHeader
        title="Chargeback ledger"
        subtitle="Append-only dispute feed cross-checked against approved Cyber Monday orders."
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setShowNew(true)}>
            Record chargeback
          </Button>
        }
      />

      <DataState state={state} isEmpty={(d) => d.chargebacks.length === 0}>
        {() => (
          <>
        <StatStrip>
          <Stat label="Chargebacks" value={String(sorted.length)} hint="Append-only ledger" />
          <Stat
            label="On approved orders"
            value={String(onApprovedCount)}
            hint="False negatives to calibrate"
            tone={onApprovedCount > 0 ? 'bad' : 'ok'}
          />
          <Stat label="Disputed principal" value={`$${totalAmount.toFixed(0)}`} />
          <Stat label="Network fees" value={`$${totalFees.toFixed(0)}`} hint={`$${CHARGEBACK_FEE} / dispute`} />
        </StatStrip>

        <TableWrap label="Chargeback ledger">
          <Table>
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Reason code</Th>
                <Th numeric>Amount</Th>
                <Th numeric>Fee</Th>
                <Th>Received</Th>
                <Th>Matched order</Th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((cb) => {
                const matched = orderMap.get(cb.orderNo);
                return (
                  <Tr key={cb.id}>
                    <Td className="font-mono font-medium">{cb.orderNo}</Td>
                    <Td className="font-mono text-xs">{cb.reasonCode}</Td>
                    <Td numeric>${cb.amount.toFixed(2)}</Td>
                    <Td numeric>${cb.fee.toFixed(2)}</Td>
                    <Td muted>{new Date(cb.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Td>
                    <Td>
                      {matched?.status === 'approved' ? (
                        <Badge tone="bad">Approved (score {matched.score})</Badge>
                      ) : matched ? (
                        <Badge tone="neutral">{matched.status}</Badge>
                      ) : (
                        <span className="text-xs text-muted">Prior wave</span>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </TableWrap>
          </>
        )}
      </DataState>

      <Dialog
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Record chargeback"
        description="Chargebacks are immutable once written to the ledger."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setShowNew(false)}>
              Cancel
            </Button>
            <Button variant="primary" busy={saving} onClick={() => void handleCreate()}>
              Record
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {err && <InlineError error={err} />}
          <Field label="Order number" htmlFor="cb-order-no" required>
            <Input
              id="cb-order-no"
              placeholder="CM-1001"
              value={orderNo}
              onChange={(e) => setOrderNo(e.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Disputed amount ($)" htmlFor="cb-amount" required>
              <Input id="cb-amount" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Network fee ($)" htmlFor="cb-fee">
              <Input id="cb-fee" type="number" value={fee} onChange={(e) => setFee(e.target.value)} />
            </Field>
          </div>
          <Field label="Network reason code" htmlFor="cb-reason" required>
            <Input id="cb-reason" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} />
          </Field>
        </div>
      </Dialog>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}
