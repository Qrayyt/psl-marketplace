ALTER TABLE "users"
  ADD COLUMN "company" TEXT,
  ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;
