BEGIN;

ALTER TABLE products ADD COLUMN catalog_position INTEGER;
-- Keep product IDs, URLs, order lines, attachments and existing inactive flags.
UPDATE products SET is_active = false, updated_at = CURRENT_TIMESTAMP
WHERE is_active AND catalog_slug IN (
  'fixtile-gls200',
  'fixtile-w7',
  'fixtile-els100',
  'wiron-armor',
  'wiron-np',
  'silflex-s300',
  'silflex-s500',
  'dolotex-gls100',
  'dolotex-gls500',
  'dolotex-d',
  'matrix-square',
  'fixtile-cerastatic',
  'fixtile-faraday'
);

UPDATE products AS p SET name = n.title, updated_at = CURRENT_TIMESTAMP
FROM (VALUES
  ('wiron-egl', 'WIRON EGL', 'WIRON ELS'),
  ('wiron-ep-grund', 'WIRON EP-GRUND', 'WIRON EMS'),
  ('fixtile-x-bond', 'FIXTILE X BOND', 'FIXTILE X-BOND'),
  ('matrix-rectangle', 'MATRIX Прямоугольник', 'MATRIX RECT'),
  ('matrix-hex', 'MATRIX Шестигранник', 'MATRIX HEX')
) AS n(slug, previous, title)
WHERE p.catalog_slug = n.slug AND p.name = n.previous;

UPDATE products AS p SET catalog_position = listing.position::integer
FROM unnest(ARRAY[
  'fixtile-els700',
  'fixtile-elc10',
  'fixtile-se',
  'fixtile-x-bond',
  'fixtile-els600',
  'fixtile-gls100',
  'fixtile-gls300',
  'fixtile-gls400',
  'fixtile-gls500',
  'fixtile-p-se',
  'fixtile-s5',
  'fixtile-s7',
  'fixtile-epo-clean',
  'fixtile-elc100',
  'wiron',
  'wiron-anticor',
  'wiron-crystal',
  'wiron-egl',
  'wiron-ep',
  'wiron-ep-grund',
  'wiron-finish',
  'wiron-inject',
  'wiron-isolit',
  'wiron-lak',
  'silflex-universal',
  'silflex-extraelastic',
  'dolotex-rds-base-l70',
  'dolotex-rds-base-p500',
  'dolotex-rds-base-t50',
  'dolotex-rds-base-t70',
  'dolotex-rds-base-c500',
  'dolotex-rds-base-l50',
  'dolotex-rds-finish-c',
  'dolotex-rds-finish-t',
  'dolotex-rds-finish-l',
  'dolotex-rds-hidro',
  'dolotex-aqua-stopper',
  'dolotex-gs10',
  'dolotex-gs15-light',
  'dolotex-gs9',
  'hiltex-ep',
  'hiltex-mg',
  'hiltex-sc',
  'hiltex-sg',
  'hiltex-spu',
  'matrix-rectangle',
  'matrix-hex',
  'matrix-skirting',
  'matrix-internal-corner',
  'matrix-external-corner',
  'quartz-sand'
]::text[]) WITH ORDINALITY AS listing(slug, position)
WHERE p.catalog_slug = listing.slug;

COMMIT;
