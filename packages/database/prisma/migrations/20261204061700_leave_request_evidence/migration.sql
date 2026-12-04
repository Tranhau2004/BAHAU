CREATE TABLE IF NOT EXISTS "leave_request_evidence" (
  "leaveRequestId" UUID PRIMARY KEY,
  "filename" VARCHAR(255) NOT NULL,
  "mediaType" VARCHAR(32) NOT NULL,
  "bytes" BYTEA NOT NULL,
  CONSTRAINT "leave_request_evidence_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId")
    REFERENCES "leave_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"leave_request_evidence"'::regclass AND conname = 'leave_request_evidence_media_type_check') THEN
    ALTER TABLE "leave_request_evidence" ADD CONSTRAINT "leave_request_evidence_media_type_check"
      CHECK ("mediaType" IN ('application/pdf', 'image/jpeg'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"leave_request_evidence"'::regclass AND conname = 'leave_request_evidence_size_check') THEN
    ALTER TABLE "leave_request_evidence" ADD CONSTRAINT "leave_request_evidence_size_check"
      CHECK (OCTET_LENGTH("bytes") BETWEEN 1 AND 5242880);
  END IF;
END $$;
