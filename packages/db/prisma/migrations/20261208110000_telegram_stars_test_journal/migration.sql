CREATE TABLE "TelegramStarsPayment" (
    "id" TEXT NOT NULL,
    "invoicePayload" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "payerTelegramUserId" BIGINT NOT NULL,
    "expectedAmountStars" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'XTR',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "telegramPaymentChargeId" TEXT,
    "telegramPreCheckoutQueryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TelegramStarsPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TelegramStarsPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TelegramStarsPayment_invoicePayload_key" ON "TelegramStarsPayment"("invoicePayload");
CREATE UNIQUE INDEX "TelegramStarsPayment_telegramPaymentChargeId_key" ON "TelegramStarsPayment"("telegramPaymentChargeId");
CREATE INDEX "TelegramStarsPayment_userId_createdAt_idx" ON "TelegramStarsPayment"("userId", "createdAt");
CREATE INDEX "TelegramStarsPayment_status_createdAt_idx" ON "TelegramStarsPayment"("status", "createdAt");
CREATE UNIQUE INDEX "TelegramStarsPayment_telegramPreCheckoutQueryId_key" ON "TelegramStarsPayment"("telegramPreCheckoutQueryId");
