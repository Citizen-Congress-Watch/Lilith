-- Existing proposals remain ordinary proposals until explicitly marked.
ALTER TABLE "Proposal" ADD COLUMN "isTotalReduction" BOOLEAN NOT NULL DEFAULT false;
