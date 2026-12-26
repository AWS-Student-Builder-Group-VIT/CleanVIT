-- CreateEnum
CREATE TYPE "FeedbackSentiment" AS ENUM ('GOOD', 'BAD');

-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN "sentiment" "FeedbackSentiment";
