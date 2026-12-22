import * as migration_20261219_074846_initial from './20261219_074846_initial';
import * as migration_20261219_084352_storefront_catalog from './20261219_084352_storefront_catalog';
import * as migration_20261219_093314_stripe_orders from './20261219_093314_stripe_orders';
import * as migration_20261220_102316_chip_orders from './20261220_102316_chip_orders';
import * as migration_20261220_104845_unify_orders from './20261220_104845_unify_orders';
import * as migration_20261221_080530_staff_portal from './20261221_080530_staff_portal';
import * as migration_20261221_091338_order_fulfillment from './20261221_091338_order_fulfillment';
import * as migration_20261221_093232_checkout_inventory from './20261221_093232_checkout_inventory';
import * as migration_20261221_134043_easyparcel_shipping from './20261221_134043_easyparcel_shipping';
import * as migration_20261221_162915 from './20261221_162915';
import * as migration_20261221_172823_catalog_packing from './20261221_172823_catalog_packing';
import * as migration_20261221_173054_shopper_shipping_orders from './20261221_173054_shopper_shipping_orders';
import * as migration_20261221_180132_shipping_cartons from './20261221_180132_shipping_cartons';
import * as migration_20261223_010000_easyparcel_oauth from './20261223_010000_easyparcel_oauth';

export const migrations = [
  {
    up: migration_20261219_074846_initial.up,
    down: migration_20261219_074846_initial.down,
    name: '20261219_074846_initial',
  },
  {
    up: migration_20261219_084352_storefront_catalog.up,
    down: migration_20261219_084352_storefront_catalog.down,
    name: '20261219_084352_storefront_catalog',
  },
  {
    up: migration_20261219_093314_stripe_orders.up,
    down: migration_20261219_093314_stripe_orders.down,
    name: '20261219_093314_stripe_orders',
  },
  {
    up: migration_20261220_102316_chip_orders.up,
    down: migration_20261220_102316_chip_orders.down,
    name: '20261220_102316_chip_orders',
  },
  {
    up: migration_20261220_104845_unify_orders.up,
    down: migration_20261220_104845_unify_orders.down,
    name: '20261220_104845_unify_orders',
  },
  {
    up: migration_20261221_080530_staff_portal.up,
    down: migration_20261221_080530_staff_portal.down,
    name: '20261221_080530_staff_portal',
  },
  {
    up: migration_20261221_091338_order_fulfillment.up,
    down: migration_20261221_091338_order_fulfillment.down,
    name: '20261221_091338_order_fulfillment',
  },
  {
    up: migration_20261221_093232_checkout_inventory.up,
    down: migration_20261221_093232_checkout_inventory.down,
    name: '20261221_093232_checkout_inventory',
  },
  {
    up: migration_20261221_134043_easyparcel_shipping.up,
    down: migration_20261221_134043_easyparcel_shipping.down,
    name: '20261221_134043_easyparcel_shipping',
  },
  {
    up: migration_20261221_162915.up,
    down: migration_20261221_162915.down,
    name: '20261221_162915',
  },
  {
    up: migration_20261221_172823_catalog_packing.up,
    down: migration_20261221_172823_catalog_packing.down,
    name: '20261221_172823_catalog_packing',
  },
  {
    up: migration_20261221_173054_shopper_shipping_orders.up,
    down: migration_20261221_173054_shopper_shipping_orders.down,
    name: '20261221_173054_shopper_shipping_orders',
  },
  {
    up: migration_20261221_180132_shipping_cartons.up,
    down: migration_20261221_180132_shipping_cartons.down,
    name: '20261221_180132_shipping_cartons'
  },
  {
    up: migration_20261223_010000_easyparcel_oauth.up,
    down: migration_20261223_010000_easyparcel_oauth.down,
    name: '20261223_010000_easyparcel_oauth',
  },
];