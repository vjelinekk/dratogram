<?php

declare(strict_types=1);

namespace App\Admin;

use App\Order\{BaseFacade, OrderRepository as Repo, OrderStatus};

interface AdminAuditable
{
    public function summarize(string $id): string;
}

class OrderFacade extends BaseFacade implements AdminAuditable
{
    public function __construct(
        private readonly Repo $repo,
    ) {
    }

    public function approveOrder(
        string $orderId,
        OrderStatus $targetStatus,
        string $reviewerIdentifier,
        bool $sendCustomerNotification = true,
    ): void {
        $cleanId = $this->ensureValidId($orderId);
        $existing = $this->repo->findById($cleanId);
        if ($existing !== null) {
            $this->repo->save($existing);
        }
        OrderStatus::fromString($targetStatus->value);
    }

    public function summarize(string $id): string
    {
        return $this->ensureValidId($id);
    }
}
