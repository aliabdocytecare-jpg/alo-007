-- 20261222000001_intl_specialist_profiles.sql
-- Adds optional profile metadata fields to international_specialists and seeds
-- the five approved HCG Cancer Centre, Bengaluru IMO specialist profiles.
-- Review and apply manually when approved for the target environment.

ALTER TABLE international_specialists
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS qualifications text,
  ADD COLUMN IF NOT EXISTS years_experience int;

INSERT INTO international_specialists
  (full_name, specialty, sub_specialty, qualifications, years_experience, photo_url, institution, country, languages, is_active)
SELECT v.full_name, v.specialty, v.sub_specialty, v.qualifications, v.years_experience, v.photo_url, v.institution, v.country, v.languages, true
FROM (VALUES
  (
    'Dr. Abhilasha Narayan',
    'Oncology',
    'Gynecologic Oncology, Robotic and Laparoscopic Surgeon',
    'MBBS, MS (OBG), DNB (OBG)',
    15,
    '/doctors/dr-abhilasha-narayan.png',
    'HCG Cancer Centre, Bengaluru',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. S. Bhattacharjee',
    'Oncology',
    'Radiation Oncology',
    'MBBS, MD',
    38,
    '/doctors/dr-s-bhattacharjee.png',
    'HCG Cancer Centre, Bengaluru',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Prabhu Nesargikar',
    'Oncology',
    'Surgical Oncology and Bariatric Surgery',
    'MBBS, MRCS (RCSEng), MA (Medical Education), MD (Research), MFSTEd (RCSEd), FRCS (RCSEd), CCT (UK)',
    22,
    '/doctors/dr-prabhu-nesargikar.png',
    'HCG Cancer Centre, Bengaluru',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Anand Subash',
    'Oncology',
    'Head and Neck Surgical Oncology and Robotic Surgery',
    'MS, DNB, FHNS, Fellowship RCS (London), IFHNOS Fellow, Fellowship in Robotic Surgery',
    4,
    '/doctors/dr-anand-subash.png',
    'HCG Cancer Centre, Bengaluru',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Basant Mahadevappa',
    'Oncology',
    'HPB & Liver Transplant Surgery',
    'MBBS, MS (General Surgery), MRCS (Edinburgh)',
    12,
    '/doctors/dr-basant-mahadevappa.png',
    'HCG Cancer Centre, Bengaluru',
    'India',
    ARRAY['en']::text[]
  )
) AS v(full_name, specialty, sub_specialty, qualifications, years_experience, photo_url, institution, country, languages)
WHERE NOT EXISTS (
  SELECT 1 FROM international_specialists s
  WHERE lower(trim(s.full_name)) = lower(trim(v.full_name))
);
