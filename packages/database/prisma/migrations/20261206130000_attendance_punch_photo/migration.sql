ALTER TABLE "attendance_punch_evidence"
  ADD COLUMN IF NOT EXISTS "photoBytes" BYTEA,
  ADD COLUMN IF NOT EXISTS "photoMimeType" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "photoSizeBytes" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '"attendance_punch_evidence"'::regclass
      AND conname = 'attendance_punch_evidence_photo_mime_check'
  ) THEN
    ALTER TABLE "attendance_punch_evidence"
      ADD CONSTRAINT "attendance_punch_evidence_photo_mime_check"
      CHECK ("photoMimeType" IS NULL OR "photoMimeType" IN ('image/jpeg', 'image/webp'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '"attendance_punch_evidence"'::regclass
      AND conname = 'attendance_punch_evidence_photo_size_check'
  ) THEN
    ALTER TABLE "attendance_punch_evidence"
      ADD CONSTRAINT "attendance_punch_evidence_photo_size_check"
      CHECK ("photoBytes" IS NULL OR OCTET_LENGTH("photoBytes") BETWEEN 1 AND 1048576);
  END IF;
END $$;
