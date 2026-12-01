-- Customer-ready wording; preserve previous versions and issued document snapshots.
SET search_path=app,pg_catalog;
WITH latest AS (
 SELECT body,notes FROM terms_versions ORDER BY id DESC LIMIT 1
), cleaned AS (
 SELECT btrim(regexp_replace(
   replace(replace(replace(regexp_replace(body,'\s*\[REVIEW:[^]]*\]','','gi'),E'\r',''),
   'Draft transcription from the images supplied by the business. This is not a published terms version.',''),
   'Signatures and handwritten financial figures in the supplied photos are intentionally not reproduced in this template.',''),
   E'\n{3,}',E'\n\n','g')) body,
   btrim(replace(regexp_replace(notes,'\s*\[REVIEW:[^]]*\]','','gi'),E'\r','')) notes
 FROM latest
)
INSERT INTO terms_versions(body,notes,review_flags,published,actor_id)
SELECT replace(body,'The applicant will not misuse the amenities of the project which the Company will cover/encroach upon the open area.','The applicant shall not misuse the amenities provided by the Company or cover or encroach upon any open area.'),notes,'',true,NULL FROM cleaned;
