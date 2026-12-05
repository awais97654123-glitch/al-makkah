import type {
  ChargingBatteryItem,
  ChargingBatteryState,
  ChargingTicket,
  PaymentStatus,
} from '../types/pos';

export interface ResolvedChargingBattery extends ChargingBatteryItem {
  id: string;
  handoverStatus: ChargingBatteryState['handoverStatus'];
  paymentStatus: PaymentStatus;
  deliveredDate: string;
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
    const savedState = ticket.batteryStates?.[id];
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
