-- 20261223000001_intl_specialist_profiles_batch2.sql
-- Seeds four additional approved HCG Cancer Centre, KR Road, Bangalore IMO
-- specialist profiles without modifying the existing five profiles.
-- Review and apply manually when approved for the target environment.

INSERT INTO international_specialists
  (full_name, specialty, sub_specialty, qualifications, years_experience, photo_url, institution, country, languages, is_active)
SELECT v.full_name, v.specialty, v.sub_specialty, v.qualifications, v.years_experience, v.photo_url, v.institution, v.country, v.languages, true
FROM (VALUES
  (
    'Dr. Jagdish Chattnalli',
    'Oncology',
    'Brain & Spine Surgery, Neuro Oncology (Neuro-endoscopic, Skull Base & Neurovascular Surgery)',
    'MBBS, DNB, NBE (NIMS) Neurosurgery',
    30,
    '/doctors/dr-jagdish-chattnalli.png',
    'HCG Cancer Centre, KR Road, Bangalore',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Raghunath S. K.',
    'Oncology',
    'Uro-Oncology and Robotic Surgery',
    'MBBS, MS (General Surgery), DNB (Urology)',
    20,
    '/doctors/dr-raghunath-sk.png',
    'HCG Cancer Centre, KR Road, Bangalore',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Gaurav Medikeri',
    'Oncology',
    'Surgical Oncology (Head and Neck Cancer Management)',
    'MBBS, MS (ENT), Fellowship in Rhinology and Anterior Skull Base Surgery (Liverpool, UK), Fellowship in Rhinology and Skull Base Surgery (Vancouver, Canada), Fellowship in Rhinoplasty and Facial Cosmetic Surgery (Seoul, South Korea)',
    11,
    '/doctors/dr-gaurav-medikeri.png',
    'HCG Cancer Centre, KR Road, Bangalore',
    'India',
    ARRAY['en']::text[]
  ),
  (
    'Dr. Indusekhar Subbanna',
    'Oncology',
    'Interventional Radiology',
    'MBBS, MD, DMRD, Post-Doctoral Fellowship in Interventional Radiology (Paris)',
    31,
    '/doctors/dr-indusekhar-subbanna.png',
    'HCG Cancer Centre, KR Road, Bangalore',
    'India',
    ARRAY['en']::text[]
  )
) AS v(full_name, specialty, sub_specialty, qualifications, years_experience, photo_url, institution, country, languages)
WHERE NOT EXISTS (
  SELECT 1 FROM international_specialists s
  WHERE lower(trim(s.full_name)) = lower(trim(v.full_name))
);
