import * as migration_20261219_074846_initial from './20261219_074846_initial';
import * as migration_20261219_084352_storefront_catalog from './20261219_084352_storefront_catalog';

export const migrations = [
  {
    up: migration_20261219_074846_initial.up,
    down: migration_20261219_074846_initial.down,
    name: '20261219_074846_initial',
  },
  {
    up: migration_20261219_084352_storefront_catalog.up,
    down: migration_20261219_084352_storefront_catalog.down,
    name: '20261219_084352_storefront_catalog'
  },
];
