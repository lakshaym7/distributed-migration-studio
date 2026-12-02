import { z } from 'zod';
import type { OrderState, FailureReason } from './order-state-machine.js';

export const orderItemSchema = z.object({
  sku: z.string().min(1),
  quantity: z.number().int().min(1),
});

export const createOrderRequestSchema = z.object({
  customerId: z.string().uuid(),
  items: z.array(orderItemSchema).min(1),
});
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

export interface OrderItem {
  sku: string;
  quantity: number;
}

export interface Order {
  orderId: string;
  customerId: string;
  items: OrderItem[];
  state: OrderState;
  failureReason?: FailureReason;
  createdAt: string;
}
