-- Allow active Rivo administrators to review rider KYC uploads.
-- Riders retain owner-only access; the bucket remains private.
CREATE POLICY "Rivo admins can view rider KYC documents"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'rider-documents'
  AND (SELECT is_active_rivo_admin())
);
