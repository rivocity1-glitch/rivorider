-- Use the SECURITY DEFINER rider lookup for Storage ownership checks.
-- This avoids relying on a nested query against the RLS-protected riders table.
CREATE POLICY "rider_documents_current_rider_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'rider-documents'
  AND (storage.foldername(name))[1] = (SELECT public.current_rider_id())::text
);

CREATE POLICY "rider_documents_current_rider_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'rider-documents'
  AND (storage.foldername(name))[1] = (SELECT public.current_rider_id())::text
)
WITH CHECK (
  bucket_id = 'rider-documents'
  AND (storage.foldername(name))[1] = (SELECT public.current_rider_id())::text
);
