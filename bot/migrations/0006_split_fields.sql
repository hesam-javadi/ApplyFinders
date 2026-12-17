-- Field codes were split into specific ones (e.g. hum.arts "art, architecture and
-- design" -> hum.arch, hum.design, hum.graphic, ...). Old codes stay valid with a
-- narrower meaning; a profile that had an old code also gets the codes split off
-- from it, so nobody loses matches. Users can untick what they don't want.
WITH split(old, new) AS (VALUES
  ('eng.electrical', 'eng.power'),
  ('eng.electrical', 'eng.telecom'),
  ('eng.electrical', 'eng.signal'),
  ('eng.civil', 'eng.transport'),
  ('eng.mechanical', 'eng.industrial'),
  ('eng.mechanical', 'eng.automotive'),
  ('med.clinical', 'med.oncology'),
  ('med.clinical', 'med.cardio'),
  ('med.clinical', 'med.surgery'),
  ('med.clinical', 'med.imaging'),
  ('med.clinical', 'med.psychiatry'),
  ('med.nursing', 'med.rehab'),
  ('earth.climate', 'earth.ocean'),
  ('earth.env', 'earth.water'),
  ('earth.agri', 'earth.food'),
  ('earth.agri', 'earth.forest'),
  ('econ.finance', 'econ.accounting'),
  ('econ.mgmt', 'econ.marketing'),
  ('econ.mgmt', 'econ.entre'),
  ('econ.mgmt', 'econ.scm'),
  ('social.soc', 'social.anthro'),
  ('social.soc', 'social.work'),
  ('social.soc', 'social.crim'),
  ('social.pol', 'social.ir'),
  ('social.pol', 'social.policy'),
  ('social.geo', 'social.urban'),
  ('bio.molecular', 'bio.genetics'),
  ('bio.eco', 'bio.plant'),
  ('bio.eco', 'bio.marine'),
  ('hum.history', 'hum.archaeology'),
  ('hum.philosophy', 'hum.religion'),
  ('hum.lang', 'hum.literature'),
  ('hum.lang', 'hum.translation'),
  ('hum.arts', 'hum.arch'),
  ('hum.arts', 'hum.design'),
  ('hum.arts', 'hum.graphic'),
  ('hum.arts', 'hum.fashion'),
  ('hum.arts', 'hum.music'),
  ('hum.arts', 'hum.film'),
  ('hum.arts', 'hum.arthistory'),
  ('law.law', 'law.intl'),
  ('law.law', 'law.business'),
  ('law.law', 'law.criminal')
)
UPDATE profiles SET fields = (
  SELECT json_group_array(code) FROM (
    SELECT value AS code FROM json_each(profiles.fields)
    UNION
    SELECT split.new FROM split JOIN json_each(profiles.fields) AS f ON f.value = split.old
  )
)
WHERE EXISTS (SELECT 1 FROM json_each(profiles.fields) AS f JOIN split ON split.old = f.value);
