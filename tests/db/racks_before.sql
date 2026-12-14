-- Racks as production had them before they were a list: typed by hand, in
-- product_stock (the seed adds "b35") and in the pieces that were scanned.
INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
VALUES
  ('RS00170GT', '  a14 ', 1, 'x', 'x', 'x'),
  ('RS00171GT', 'a14', 1, 'x', 'x', 'x'),
  ('RS00170GT', '12  norte', 1, 'x', 'x', 'x'),
  ('RS00170GT', ' ', 1, 'x', 'x', 'x');
INSERT INTO public.stock_pieces (product_code_id, etiquetado, status, ubicacion, batch_id, created_by)
VALUES
  (gen_random_uuid(), 'RQ00003GT', 'in_rack', 'A14', gen_random_uuid(), 'x'),
  (gen_random_uuid(), 'RQ00003GT', 'in_rack', 'BODEGA 2', gen_random_uuid(), 'x'),
  (gen_random_uuid(), 'RQ00003GT', 'printed', NULL, gen_random_uuid(), 'x');
