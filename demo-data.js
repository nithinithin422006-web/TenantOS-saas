'use strict';
// Fictional sample records. Dates are relative to today so the demo never goes stale.
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const at = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
const car = (name, tag, seats, price) => ({ name, tag, seats, price, active: true });
const dish = (name, tag, price) => ({ name, tag, price, active: true });
const booking = (customer, carName, age, from, days, total, status) => ({ customer, phone: '+91 90000 00000', carName, from: day(from), to: day(from + days), total, status, createdAt: at(-age) });
const order = (customer, age, items, status) => ({
  customer, phone: '+91 90000 00000', address: 'Sample address, Bengaluru', status, createdAt: at(-age),
  items: items.map(([name, qty, price]) => ({ name, qty, price })), total: items.reduce((s, [, q, p]) => s + q * p, 0),
});

module.exports = {
  'company-a': {
    name: 'Company Car Rental',
    type: 'car-rental',
    items: [car('Swift', 'Hatchback', 5, 1800), car('City', 'Sedan', 5, 2600), car('Creta', 'SUV', 5, 3400), car('Innova', 'MPV', 7, 4200)],
    records: [
      booking('Asha', 'Creta', 0, 2, 3, 10200, 'confirmed'),
      booking('Rahul', 'City', 1, 0, 2, 5200, 'picked-up'),
      booking('Meera', 'Swift', 2, -2, 2, 3600, 'returned'),
      booking('Vikram', 'Innova', 3, 5, 2, 8400, 'confirmed'),
      booking('Neha', 'Swift', 5, -5, 3, 5400, 'returned'),
      booking('Arjun', 'Creta', 6, -4, 1, 3400, 'cancelled'),
    ],
  },
  'company-b': {
    name: 'Company Food Delivery',
    type: 'food-delivery',
    items: [dish('Masala dosa', 'South Indian', 120), dish('Paneer tikka', 'Starters', 260), dish('Veg biryani', 'Mains', 220), dish('Chicken biryani', 'Mains', 290), dish('Gulab jamun', 'Desserts', 90)],
    records: [
      order('Farah', 0, [['Veg biryani', 2, 220], ['Gulab jamun', 1, 90]], 'new'),
      order('Kiran', 0, [['Masala dosa', 3, 120]], 'preparing'),
      order('Divya', 1, [['Chicken biryani', 2, 290]], 'out-for-delivery'),
      order('Sameer', 2, [['Paneer tikka', 1, 260], ['Veg biryani', 1, 220]], 'delivered'),
      order('Lata', 4, [['Chicken biryani', 4, 290]], 'delivered'),
      order('Joseph', 5, [['Masala dosa', 2, 120]], 'cancelled'),
    ],
  },
};
