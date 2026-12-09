import type { OrderStatus } from './OrderStatus.js';

export interface OrderRecord {
  id: string;
  status: OrderStatus;
}

export interface OrderProcessor {
  create(customerId: string, status: OrderStatus): OrderRecord;
}

export interface OrderRepo {
  save(order: OrderRecord): void;
  findById(id: string): OrderRecord | undefined;
}
