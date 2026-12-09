import type { OrderProcessor, OrderRecord, OrderRepo } from '../shared/OrderRepo.js';
import { OrderStatus } from '../shared/OrderStatus.js';

export class OrderService implements OrderProcessor {
  constructor(private readonly repo: OrderRepo) {}

  public create(customerId: string, status: OrderStatus = OrderStatus.Pending): OrderRecord {
    const normalized = this.normalizeId(customerId);
    if (!this.validate(normalized)) {
      throw new Error('Invalid customer');
    }
    const record: OrderRecord = { id: normalized, status };
    this.repo.save(record);
    return record;
  }

  protected validate(customerId: string): boolean {
    return customerId.length > 0;
  }

  private normalizeId(raw: string): string {
    return raw.trim().toLowerCase();
  }
}
