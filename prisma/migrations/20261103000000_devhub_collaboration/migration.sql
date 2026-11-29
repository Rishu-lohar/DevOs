CREATE TYPE "ProjectMemberRole_new" AS ENUM ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER');

ALTER TABLE "ProjectMember" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "Invitation" ALTER COLUMN "role" DROP DEFAULT;

ALTER TABLE "ProjectMember"
    ALTER COLUMN "role" TYPE "ProjectMemberRole_new"
    USING (
        CASE "role"::TEXT
            WHEN 'MANAGER' THEN 'ADMIN'
            WHEN 'DEVELOPER' THEN 'MEMBER'
            ELSE "role"::TEXT
        END
    )::"ProjectMemberRole_new";

ALTER TABLE "Invitation"
    ALTER COLUMN "role" TYPE "ProjectMemberRole_new"
    USING (
        CASE "role"::TEXT
            WHEN 'MANAGER' THEN 'ADMIN'
            WHEN 'DEVELOPER' THEN 'MEMBER'
            ELSE "role"::TEXT
        END
    )::"ProjectMemberRole_new";

DROP TYPE "ProjectMemberRole";
ALTER TYPE "ProjectMemberRole_new" RENAME TO "ProjectMemberRole";

ALTER TABLE "ProjectMember"
    ALTER COLUMN "role" SET DEFAULT 'MEMBER';
ALTER TABLE "Invitation"
    ALTER COLUMN "role" SET DEFAULT 'MEMBER';

ALTER TYPE "InvitationStatus" ADD VALUE 'CANCELLED';

ALTER TABLE "User"
    ADD COLUMN "githubUsername" TEXT;
CREATE UNIQUE INDEX "User_githubUsername_key" ON "User"("githubUsername");

ALTER TABLE "Project"
    ADD COLUMN "githubAccountLogin" TEXT;

ALTER TABLE "Invitation"
    ADD COLUMN "tokenHash" TEXT;
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

ALTER TABLE "Task"
    ADD COLUMN "githubIssueRequired" BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN "githubRepositoryFullName" TEXT,
    ADD COLUMN "githubIssueNumber" INTEGER,
    ADD COLUMN "githubIssueUrl" TEXT,
    ADD COLUMN "githubIssueState" TEXT,
    ADD COLUMN "githubPullRequestNumber" INTEGER,
    ADD COLUMN "githubPullRequestUrl" TEXT,
    ADD COLUMN "githubPullRequestState" TEXT;
CREATE UNIQUE INDEX "Task_projectId_githubIssueNumber_key"
    ON "Task"("projectId", "githubIssueNumber");
