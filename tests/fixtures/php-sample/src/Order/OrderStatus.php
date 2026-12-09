<?php

declare(strict_types=1);

namespace App\Order;

enum OrderStatus: string
{
    case Pending = 'pending';
    case Confirmed = 'confirmed';
    case Cancelled = 'cancelled';

    public static function fromString(string $raw): self
    {
        return match (strtolower(trim($raw))) {
            'confirmed' => self::Confirmed,
            'cancelled' => self::Cancelled,
            default => self::Pending,
        };
    }

    public function isTerminal(): bool
    {
        return $this === self::Cancelled;
    }
}
