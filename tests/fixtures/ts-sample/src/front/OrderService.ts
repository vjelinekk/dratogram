import type { OrderRecord, OrderRepo } from '../shared/OrderRepo.js';
import { OrderStatus } from '../shared/OrderStatus.js';

export class OrderService {
  constructor(private readonly repo: OrderRepo) {}

  public placeOrder(
    customerId: string,
    couponCode: string,
    shippingAddressLineOne: string,
    shippingCity: string,
  ): OrderRecord {
    const order: OrderRecord = {
      id: `${customerId}-${couponCode}-${shippingAddressLineOne}-${shippingCity}`,
      status: OrderStatus.Confirmed,
    };
    this.repo.save(order);
    return order;
  }
}
