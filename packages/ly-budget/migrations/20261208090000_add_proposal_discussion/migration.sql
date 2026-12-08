-- CreateTable
CREATE TABLE "ProposalDiscussion" (
    "id" SERIAL NOT NULL,
    "reviewItemId" TEXT NOT NULL DEFAULT '',
    "meeting" INTEGER,
    "committee" TEXT NOT NULL DEFAULT '',
    "caseNumber" TEXT NOT NULL DEFAULT '',
    "outcome" TEXT NOT NULL DEFAULT '',
    "outcomeConfirmation" TEXT DEFAULT 'draft',
    "mergedIntoCase" TEXT NOT NULL DEFAULT '',
    "excerpt" JSONB DEFAULT '{"blocks":[]}',
    "sourceDocuments" JSONB DEFAULT '[]',
    "proposalRefs" JSONB DEFAULT '[]',
    "evidenceSha256" TEXT NOT NULL DEFAULT '',
    "sourceSha256" TEXT NOT NULL DEFAULT '',
    "publishStatus" TEXT DEFAULT 'draft',

    CONSTRAINT "ProposalDiscussion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_Proposal_discussions" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "ProposalDiscussion_reviewItemId_key" ON "ProposalDiscussion"("reviewItemId");

-- CreateIndex
CREATE INDEX "ProposalDiscussion_meeting_idx" ON "ProposalDiscussion"("meeting");

-- CreateIndex
CREATE INDEX "ProposalDiscussion_publishStatus_idx" ON "ProposalDiscussion"("publishStatus");

-- CreateIndex
CREATE UNIQUE INDEX "_Proposal_discussions_AB_unique" ON "_Proposal_discussions"("A", "B");

-- CreateIndex
CREATE INDEX "_Proposal_discussions_B_index" ON "_Proposal_discussions"("B");

-- AddForeignKey
ALTER TABLE "ProposalDiscussion" ADD CONSTRAINT "ProposalDiscussion_meeting_fkey" FOREIGN KEY ("meeting") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Proposal_discussions" ADD CONSTRAINT "_Proposal_discussions_A_fkey" FOREIGN KEY ("A") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_Proposal_discussions" ADD CONSTRAINT "_Proposal_discussions_B_fkey" FOREIGN KEY ("B") REFERENCES "ProposalDiscussion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

