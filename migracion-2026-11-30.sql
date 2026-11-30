-- ChacinPOS · Migración 30-11-2026
-- Ejecutar UNA vez en Supabase → SQL Editor, ANTES de subir el backend nuevo.

BEGIN;

-- 1) Permitir decimales en stock y cantidades (kilos: 2.5, 0.25, etc.)
ALTER TABLE productos   ALTER COLUMN stock     TYPE NUMERIC(12,3);
ALTER TABLE productos   ALTER COLUMN stock_min TYPE NUMERIC(12,3);
ALTER TABLE venta_items ALTER COLUMN cantidad  TYPE NUMERIC(12,3);

-- 2) Corregir ventas antiguas de productos "peso" (precio por 100 g)
--    que quedaron guardadas como precio × gramos (100 veces más).
UPDATE venta_items vi
SET total = ROUND(vi.precio * vi.cantidad / 100.0)
FROM productos p
WHERE vi.producto_id = p.id
  AND p.tipo = 'peso'
  AND vi.total = vi.precio * vi.cantidad;

COMMIT;
