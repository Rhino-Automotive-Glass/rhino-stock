-- The racks the tests use: A14, A 14, B35 and B 35. Some are already there
-- when the racks migration ran here (racks_after.sql); a copy that came with
-- that migration has an empty list.
INSERT INTO public.stock_areas (name)
SELECT t.name FROM (VALUES ('A'), ('B')) AS t(name)
WHERE NOT EXISTS (SELECT 1 FROM public.stock_areas a WHERE a.name = t.name);
INSERT INTO public.stock_racks (name, area_id)
SELECT t.rack, a.id
FROM (VALUES ('A14', 'A'), ('A 14', 'A'), ('B35', 'B'), ('B 35', 'B')) AS t(rack, area)
JOIN public.stock_areas a ON a.name = t.area
WHERE NOT EXISTS (SELECT 1 FROM public.stock_racks r WHERE r.name = t.rack);
