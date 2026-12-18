-- What the migration made of racks_before.sql. Then the racks the tests use.
\ir helpers.sql
SELECT pg_temp.eq('the racks in use became the list',
  (SELECT string_agg(a.name || ':' || r.name, ', ' ORDER BY r.name COLLATE "C")
   FROM public.stock_racks r JOIN public.stock_areas a ON a.id = r.area_id),
  'SIN ÁREA:12 NORTE, A:A14, B:B35, BODEGA:BODEGA 2');
SELECT pg_temp.eq('pieces stay where they were',
  (SELECT string_agg(ubicacion, ', ' ORDER BY id) FROM public.stock_pieces), 'A14, BODEGA 2');

TRUNCATE public.stock_pieces, public.stock_piece_events;
DELETE FROM public.product_stock WHERE etiquetado_por = 'x';
DELETE FROM public.stock_racks WHERE name IN ('12 NORTE', 'BODEGA 2');
DELETE FROM public.stock_areas WHERE name IN ('SIN ÁREA', 'BODEGA');
INSERT INTO public.stock_racks (name, area_id) SELECT 'A 14', id FROM public.stock_areas WHERE name = 'A';
INSERT INTO public.stock_racks (name, area_id) SELECT 'B 35', id FROM public.stock_areas WHERE name = 'B';
