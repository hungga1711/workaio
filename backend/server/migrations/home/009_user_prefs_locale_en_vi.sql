-- The product speaks English and Vietnamese. A person whose saved language is neither reads English. The column's
-- CHECK keeps the values it had: the previous release, run on this database after a roll-back, still writes them.
UPDATE user_prefs SET locale = 'en' WHERE locale IS NOT NULL AND locale NOT IN ('vi', 'en');
