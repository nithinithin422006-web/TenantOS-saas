'use strict';
// The two kinds of business on the platform. Permissions and default roles follow the kind.
const COMMON = [
  { key: 'billing:read', label: 'Can view billing', scope: 'workspace' },
  { key: 'billing:edit', label: 'Can edit billing', scope: 'workspace' },
  { key: 'members:read', label: 'Can view members', scope: 'workspace' },
  { key: 'members:manage', label: 'Can manage members', scope: 'workspace' },
  { key: 'roles:manage', label: 'Can manage roles and permissions', scope: 'org' },
  { key: 'workspaces:manage', label: 'Can create branches', scope: 'org' },
];

const make = (items, records, words) => [
  { key: `${items}:read`, label: `Can view ${words[0]}`, scope: 'workspace' },
  { key: `${items}:edit`, label: `Can edit ${words[0]}`, scope: 'workspace' },
  { key: `${records}:read`, label: `Can view ${words[1]}`, scope: 'workspace' },
  { key: `${records}:edit`, label: `Can update ${words[1]}`, scope: 'workspace' },
];

const TYPES = {
  'car-rental': {
    items: 'fleet',
    records: 'bookings',
    permissions: [...make('fleet', 'bookings', ['fleet', 'bookings']), ...COMMON],
    // Allowed status changes. Anything else is rejected.
    flow: { confirmed: ['picked-up', 'cancelled'], 'picked-up': ['returned'], returned: [], cancelled: [] },
  },
  'food-delivery': {
    items: 'menu',
    records: 'orders',
    permissions: [...make('menu', 'orders', ['menu', 'orders']), ...COMMON],
    flow: { new: ['preparing', 'cancelled'], preparing: ['out-for-delivery', 'cancelled'], 'out-for-delivery': ['delivered'], delivered: [], cancelled: [] },
  },
};

function defaultRoles(type) {
  const { items, records, permissions } = TYPES[type];
  return [
    ['Admin', permissions.map((p) => p.key)],
    ['Branch staff', [`${items}:read`, `${records}:read`, `${records}:edit`]],
    ['Billing manager', ['billing:read', 'billing:edit', `${records}:read`]],
    ['Viewer', [`${items}:read`, `${records}:read`, 'billing:read', 'members:read']],
  ];
}

module.exports = { TYPES, defaultRoles };
