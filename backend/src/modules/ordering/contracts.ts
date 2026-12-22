import { z } from 'zod';
import { allergenName } from '../identity/profile.js';
import { vegType } from '@twiggy/database';

const dishId = z.string().regex(/^D\d{4}$/);
const quantity = z.int().min(1).max(99);
export const noInput = z.strictObject({});
export const addInput = z.strictObject({
  dish_id: dishId,
  quantity: quantity.optional().describe('Number to add, default 1'),
  restaurant_id: z
    .string()
    .regex(/^R\d{3}$/)
    .optional(),
});
export const updateInput = z.strictObject({
  dish_id: dishId,
  quantity: quantity.optional().describe('New absolute quantity'),
  replacement_dish_id: dishId
    .optional()
    .describe('Swap for this dish. Keeps quantity unless specified.'),
});
export const removeInput = z.strictObject({ dish_id: dishId });
export type Edit =
  | ({ action: 'add' } & z.infer<typeof addInput>)
  | ({ action: 'update' } & z.infer<typeof updateInput>)
  | ({ action: 'remove' } & z.infer<typeof removeInput>);

// Describing the string branch keeps Zod from collapsing anyOf into a type array.
const nullableText = (description: string) =>
  z.string().describe(description).nullable();

export const cartOutput = z.object({
  restaurant_id: nullableText('Restaurant ID for a nonempty cart'),
  restaurant_name: nullableText('Restaurant name for a nonempty cart'),
  items: z.array(
    z.object({
      dish_id: dishId,
      name: z.string(),
      quantity,
      unit_price: z.int(),
      subtotal: z.int(),
      veg_type: z.enum(vegType.enumValues),
      jain_friendly: z.boolean(),
      allergens: z.array(allergenName),
      spice_level: z.int(),
      restriction: nullableText('Reason this dish is ineligible for checkout'),
    }),
  ),
  total: z.int(),
  budget: z.int(),
  eta_minutes: z.int(),
  checkout_ready: z.boolean(),
});
export type Cart = z.infer<typeof cartOutput>;

export const previewOutput = z.object({
  cart: cartOutput,
  confirmation_id: z.uuid(),
  expires_at: z.iso.datetime(),
  requires_second_confirmation: z.boolean(),
});

export const placeInput = z.strictObject({
  confirmation_id: z
    .uuid()
    .describe('The active ID from preview_order, after explicit user approval'),
  confirm_high_value: z
    .boolean()
    .optional()
    .describe(
      'Only after SECOND_CONFIRMATION_REQUIRED and a second explicit yes',
    ),
});
export const placeOutput = z.object({
  status: z.enum(['PLACED', 'SECOND_CONFIRMATION_REQUIRED']),
  cart: cartOutput,
  order_id: z.uuid().optional(),
  placed_at: z.iso.datetime().optional(),
  confirmation_id: z.uuid().optional(),
  expires_at: z.iso.datetime().optional(),
  message: z.string().optional(),
});
export const orderInput = z.strictObject({ order_id: z.uuid() });
export const orderOutput = z.object({
  order_id: z.uuid(),
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
  placed_at: z.iso.datetime(),
  cancelled_at: z.iso.datetime().nullable(),
  can_cancel: z.boolean(),
  cart: cartOutput,
});
