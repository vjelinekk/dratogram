<?php

declare(strict_types=1);

namespace App\Order;

use App\Order\OrderRepository as Repo;

#[Inject]
readonly class OrderFacade
{
    use AuditTrait;

    public function __construct(
        private readonly Repo $repo,
        protected ?string $channel = null,
    ) {
    }

    #[Route('/orders')]
    public function create(string $customerId, string $rawStatus = 'pending'): OrderStatus
    {
        $normalized = $this->normalizeId($customerId);
        $status = OrderStatus::fromString($rawStatus);
        $order = (object) ['customer' => $normalized, 'status' => $status->value];
        $this->repo->save($order);
        $this->audit('order.created');

        $methodName = 'normalizeId';
        $this->$methodName($customerId);
        $unknown->foo();
        $obj->$dynFn();
        $this->missingProp->bar();

        return $status;
    }

    private function normalizeId(string $raw): string
    {
        return strtolower(trim($raw));
    }
}
