<?php

declare(strict_types=1);

namespace App\Order;

interface OrderRepository
{
    public function save(object $order): void;

    public function findById(string $id): ?object;
}

trait AuditTrait
{
    public function audit(string $event): void
    {
        $this->recordEntry($event);
    }

    protected function recordEntry(string $entry): void
    {
    }
}

abstract class BaseFacade
{
    abstract public function summarize(string $id): string;

    protected function ensureValidId(string $id): string
    {
        return trim($id);
    }
}
