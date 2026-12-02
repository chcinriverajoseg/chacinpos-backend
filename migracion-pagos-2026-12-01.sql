-- ChacinPOS · Pagos mixtos (01-12-2026)
-- Ejecutar UNA vez en Supabase → SQL Editor, ANTES de subir el backend nuevo.

BEGIN;

-- Medio de pago resumido en cada venta: efectivo, tarjeta, transferencia o mixto
ALTER TABLE ventas ADD COLUMN IF NOT EXISTS medio_pago VARCHAR(20) NOT NULL DEFAULT 'efectivo';

-- Detalle: cuánto se pagó con cada medio en cada venta
CREATE TABLE IF NOT EXISTS venta_pagos (
  id        SERIAL PRIMARY KEY,
  venta_id  INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
  medio     VARCHAR(20) NOT NULL CHECK (medio IN ('efectivo', 'tarjeta', 'transferencia')),
  monto     NUMERIC(12,0) NOT NULL CHECK (monto >= 0)
);
CREATE INDEX IF NOT EXISTS idx_venta_pagos_venta ON venta_pagos(venta_id);

COMMIT;
