import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  serial,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const vegType = pgEnum('veg_type', ['veg', 'egg', 'nonveg']);
export const diet = pgEnum('diet', ['veg', 'jain', 'eggetarian', 'nonveg']);
export const allergen = pgEnum('allergen', [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
]);

// Better Auth uses camelCase keys. Keep column names consistent with the catalogue.
const audit = () => ({
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const user = pgTable('users', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text(),
  demoExpiresAt: timestamp('demo_expires_at', { withTimezone: true }),
  ...audit(),
});

const owner = () =>
  text('user_id').references(() => user.id, { onDelete: 'cascade' });
export const session = pgTable(
  'sessions',
  {
    id: text().primaryKey(),
    userId: owner().notNull(),
    token: text().notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...audit(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const account = pgTable(
  'accounts',
  {
    id: text().primaryKey(),
    userId: owner().notNull(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
    }),
    scope: text(),
    password: text(),
    ...audit(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

export const verification = pgTable('verifications', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...audit(),
});

// The commerce identity is a profile ID for both web and evaluation users.
// Evaluation profiles have no web login.
export const profiles = pgTable(
  'profiles',
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: owner().unique(),
    address: text(),
    city: text().notNull(),
    lat: doublePrecision(),
    lng: doublePrecision(),
    diet: diet().notNull(),
    allergens: allergen().array().notNull(),
    budget: integer().notNull(),
    cartLimits: jsonb('cart_limits'),
    tokenHash: text('token_hash').unique(),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  },
  (t) => [
    check('positive_budget', sql`${t.budget} > 0`),
    check('paired_coordinates', sql`(${t.lat} IS NULL) = (${t.lng} IS NULL)`),
  ],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text().primaryKey(),
    name: text().notNull(),
    city: text().notNull(),
    cuisine: text().notNull(),
    description: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    rating: doublePrecision().notNull(),
    open_hours: text().notNull(),
    is_open: boolean().notNull(),
    price_band: integer().notNull(),
  },
  (table) => [
    check('restaurant_rating', sql`${table.rating} BETWEEN 0 AND 5`),
    check('price_band_range', sql`${table.price_band} BETWEEN 1 AND 4`),
  ],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text().primaryKey(),
    restaurant_id: text()
      .notNull()
      .references(() => restaurants.id),
    name: text().notNull(),
    veg_type: vegType().notNull(),
    jain_friendly: boolean().notNull(),
    spice_level: integer().notNull(),
    allergens: allergen().array().notNull(),
    price: integer().notNull(),
    prep_minutes: integer().notNull(),
    rating: doublePrecision().notNull(),
  },
  (table) => [
    index('dishes_restaurant_idx').on(table.restaurant_id),
    check('dish_rating', sql`${table.rating} BETWEEN 0 AND 5`),
    check('spice_range', sql`${table.spice_level} BETWEEN 0 AND 5`),
    check('positive_price', sql`${table.price} > 0`),
    check('positive_prep', sql`${table.prep_minutes} > 0`),
    check(
      'jain_is_veg',
      sql`NOT ${table.jain_friendly} OR ${table.veg_type} = 'veg'`,
    ),
  ],
);

const profileId = () =>
  uuid('profile_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'cascade' });

export const cartItems = pgTable(
  'cart_items',
  {
    profileId: profileId(),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.profileId, t.dishId] }),
    check('cart_quantity', sql`${t.quantity} BETWEEN 1 AND 99`),
  ],
);

export const sharedOrders = pgTable(
  'shared_orders',
  {
    id: uuid().defaultRandom().primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    budget: integer().notNull(),
    inviteHash: text('invite_hash').notNull().unique(),
    inviteExpiresAt: timestamp('invite_expires_at', {
      withTimezone: true,
    }).notNull(),
    revision: integer().notNull().default(0),
  },
  (t) => [check('shared_budget', sql`${t.budget} > 0`)],
);

const sharedId = () =>
  uuid('shared_order_id').references(() => sharedOrders.id, {
    onDelete: 'cascade',
  });

export const sharedOrderMembers = pgTable(
  'shared_order_members',
  {
    sharedOrderId: sharedId().notNull(),
    profileId: profileId(),
  },
  (t) => [primaryKey({ columns: [t.sharedOrderId, t.profileId] })],
);

export const sharedOrderItems = pgTable(
  'shared_order_items',
  {
    sharedOrderId: uuid('shared_order_id').notNull(),
    profileId: uuid('profile_id').notNull(),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sharedOrderId, t.profileId, t.dishId] }),
    foreignKey({
      name: 'shared_item_member_fk',
      columns: [t.sharedOrderId, t.profileId],
      foreignColumns: [
        sharedOrderMembers.sharedOrderId,
        sharedOrderMembers.profileId,
      ],
    }).onDelete('cascade'),
    check('shared_quantity', sql`${t.quantity} BETWEEN 1 AND 99`),
  ],
);

// One outstanding preview per profile. A new preview supersedes the old one.
export const confirmations = pgTable('confirmations', {
  profileId: profileId().primaryKey(),
  sharedOrderId: sharedId(),
  id: uuid().defaultRandom().notNull().unique(),
  cart: jsonb().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  awaitingSecond: boolean('awaiting_second').notNull().default(false),
  genieSessionId: text('genie_session_id').references(() => session.id, {
    onDelete: 'set null',
  }),
  genieReplyId: uuid('genie_reply_id'),
});

// One chronological thread per shopper. A row contains one completed exchange.
export const genieTurns = pgTable(
  'genie_turns',
  {
    id: serial().primaryKey(),
    profileId: profileId(),
    message: text().notNull(),
    reply: text().notNull(),
    status: text().notNull(),
    context: jsonb().notNull(),
    orderId: uuid('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('genie_turns_profile_idx').on(t.profileId, t.id)],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid().defaultRandom().primaryKey(),
    profileId: profileId(),
    sharedOrderId: uuid('shared_order_id')
      .references(() => sharedOrders.id)
      .unique(),
    cart: jsonb().notNull(),
    city: text().notNull(),
    address: text(),
    lat: doublePrecision(),
    lng: doublePrecision(),
    placedAt: timestamp('placed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('orders_profile_idx').on(t.profileId, t.placedAt)],
);
