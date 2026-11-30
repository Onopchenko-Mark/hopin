-- Subscriptions give way to one-time donations, which only mark the donor as
-- a supporter. The fare and Stripe Connect tables were never used by any code.

-- DropForeignKey
ALTER TABLE "ConnectAccount" DROP CONSTRAINT "ConnectAccount_userId_fkey";

-- DropForeignKey
ALTER TABLE "Fare" DROP CONSTRAINT "Fare_groupId_fkey";

-- DropForeignKey
ALTER TABLE "FarePayment" DROP CONSTRAINT "FarePayment_groupId_fkey";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_planId_fkey";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_userId_fkey";

-- DropForeignKey
ALTER TABLE "UserFarePayment" DROP CONSTRAINT "UserFarePayment_farePaymentId_fkey";

-- DropForeignKey
ALTER TABLE "UserFarePayment" DROP CONSTRAINT "UserFarePayment_userId_fkey";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isSupporter" BOOLEAN NOT NULL DEFAULT false;

-- DropTable
DROP TABLE "ConnectAccount";

-- DropTable
DROP TABLE "Fare";

-- DropTable
DROP TABLE "FarePayment";

-- DropTable
DROP TABLE "Plan";

-- DropTable
DROP TABLE "Subscription";

-- DropTable
DROP TABLE "UserFarePayment";

-- CreateTable
CREATE TABLE "Donation" (
    "id" TEXT NOT NULL,
    "stripeSessionId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Donation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Donation_stripeSessionId_key" ON "Donation"("stripeSessionId");

-- CreateIndex
CREATE INDEX "Donation_userId_idx" ON "Donation"("userId");

-- AddForeignKey
ALTER TABLE "Donation" ADD CONSTRAINT "Donation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

