import type { DriverStatus, ExpiryState, VehicleStatus } from '@taxi/shared';
import { Badge } from '@/components/ui';
import { en } from '@/messages/en';

const VEHICLE_TONE = { ACTIVE: 'ok', MAINTENANCE: 'warn', INACTIVE: 'neutral' } as const;
const DRIVER_TONE = { ACTIVE: 'ok', ON_LEAVE: 'warn', INACTIVE: 'neutral' } as const;
const EXPIRY_TONE = { OK: 'ok', EXPIRING_SOON: 'warn', EXPIRED: 'danger' } as const;

export function VehicleStatusBadge({ status }: { status: VehicleStatus }) {
  return <Badge tone={VEHICLE_TONE[status]}>{en.manage.fleet.statuses[status]}</Badge>;
}

export function DriverStatusBadge({ status }: { status: DriverStatus }) {
  return <Badge tone={DRIVER_TONE[status]}>{en.manage.drivers.statuses[status]}</Badge>;
}

/** "Expired · expired 3 days ago" etc.; days left is optional. */
export function ExpiryBadge({ state, daysLeft }: { state: ExpiryState; daysLeft?: number }) {
  return (
    <Badge tone={EXPIRY_TONE[state]}>
      {en.manage.fleet.states[state]}
      {daysLeft !== undefined && state !== 'OK' ? ` · ${en.manage.fleet.daysLeft(daysLeft)}` : ''}
    </Badge>
  );
}
