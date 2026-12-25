import type {
  ChargingBatteryItem,
  ChargingBatteryState,
  ChargingTicket,
  PaymentStatus,
} from '../types/pos';
import { sanitizeId } from './validation';

export interface ResolvedChargingBattery extends ChargingBatteryItem {
  id: string;
  handoverStatus: ChargingBatteryState['handoverStatus'];
  paymentStatus: PaymentStatus;
  deliveredDate: string;
}

export function normalizeChargingTicket(
  id: string,
  raw: Partial<ChargingTicket> & Record<string, unknown>
): ChargingTicket {
  const status: ChargingTicket['status'] =
    raw.status === 'delivered' ? 'delivered' : raw.status === 'ready' ? 'ready' : 'charging';
  const paymentStatus: PaymentStatus = raw.paymentStatus === 'paid' ? 'paid' : 'pending';
  const deliveredDate = typeof raw.deliveredDate === 'string' ? raw.deliveredDate : '';

  const rawBatteries = Array.isArray(raw.batteries) ? raw.batteries : undefined;
  const batteries = rawBatteries
    ? rawBatteries
        .filter((b): b is ChargingBatteryItem => Boolean(b && typeof b === 'object'))
        .map((b, index) => ({
          ...b,
          id:
            typeof b.id === 'string' && b.id.trim().length > 0
              ? b.id.trim()
              : `${id}-battery-${index + 1}`,
          batteryName:
            typeof b.batteryName === 'string' && b.batteryName.trim().length > 0
              ? b.batteryName
              : typeof raw.batteryName === 'string'
                ? raw.batteryName
                : 'Battery',
          voltage: typeof b.voltage === 'string' ? b.voltage : '150 Ah',
          serialNumber: typeof b.serialNumber === 'string' ? b.serialNumber : '',
          amount: Number.isFinite(Number(b.amount)) ? Number(b.amount) : 0,
        }))
    : undefined;

  const batteryStates: Record<string, ChargingBatteryState> | undefined =
    raw.batteryStates && typeof raw.batteryStates === 'object'
      ? Object.fromEntries(
          Object.entries(raw.batteryStates as Record<string, unknown>)
            .filter(([, value]) => Boolean(value && typeof value === 'object'))
            .map(([key, value]) => {
              const st = value as Partial<ChargingBatteryState>;
              return [
                key,
                {
                  handoverStatus:
                    st.handoverStatus === 'received' ? ('received' as const) : ('pending' as const),
                  paymentStatus: st.paymentStatus === 'paid' ? ('paid' as const) : ('pending' as const),
                  deliveredDate: typeof st.deliveredDate === 'string' ? st.deliveredDate : '',
                },
              ];
            })
        )
      : undefined;

  return {
    ...(raw as ChargingTicket),
    id,
    status,
    paymentStatus,
    deliveredDate,
    ...(batteries && batteries.length > 0 ? { batteries } : {}),
    ...(batteryStates && Object.keys(batteryStates).length > 0 ? { batteryStates } : {}),
  };
}

export function resolveChargingBatteries(ticket: ChargingTicket): ResolvedChargingBattery[] {
  const savedBatteries = ticket.batteries;
  const rows =
    savedBatteries && savedBatteries.length > 0
      ? savedBatteries
      : [
          {
            id: `${ticket.id}-battery-1`,
            batteryName: ticket.batteryName,
            voltage: ticket.voltage,
            serialNumber: ticket.serialNumber || '',
            amount: ticket.amount,
          },
        ];

  return rows.map((battery, index) => {
    const id = battery.id || `${ticket.id}-battery-${index + 1}`;
    const sanitizedId = sanitizeId(id);
    const savedState =
      ticket.batteryStates?.[id] ??
      (sanitizedId ? ticket.batteryStates?.[sanitizedId] : undefined) ??
      ticket.batteryStates?.[`${ticket.id}-battery-${index + 1}`];
    const alreadyDelivered = ticket.status === 'delivered';

    return {
      ...battery,
      id,
      handoverStatus:
        savedState?.handoverStatus || (alreadyDelivered ? 'received' : 'pending'),
      paymentStatus: savedState?.paymentStatus || ticket.paymentStatus,
      deliveredDate:
        savedState?.deliveredDate || (alreadyDelivered ? ticket.deliveredDate : ''),
    };
  });
}

export function getChargingHandoverSummary(ticket: ChargingTicket): {
  receivedCount: number;
  totalCount: number;
  isComplete: boolean;
} {
  const batteries = resolveChargingBatteries(ticket);
  const receivedCount = batteries.filter((battery) => battery.handoverStatus === 'received').length;
  return {
    receivedCount,
    totalCount: batteries.length,
    isComplete: receivedCount === batteries.length,
  };
}

export function isChargingTicketDelivered(ticket: ChargingTicket): boolean {
  return getChargingHandoverSummary(ticket).isComplete;
}

export function getChargingTicketPaymentStatus(ticket: ChargingTicket): PaymentStatus {
  return resolveChargingBatteries(ticket).every((battery) => battery.paymentStatus === 'paid')
    ? 'paid'
    : 'pending';
}
