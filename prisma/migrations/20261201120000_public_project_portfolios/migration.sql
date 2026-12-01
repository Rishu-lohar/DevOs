-- Add public project portfolio settings without changing existing project data.
ALTER TABLE "Project"
  ADD COLUMN IF NOT EXISTS "isPublic" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "publicSlug" TEXT,
  ADD COLUMN IF NOT EXISTS "publicTechnologies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "showPublicOwner" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "shareGithubRepository" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "Project_publicSlug_key"
  ON "Project"("publicSlug");
