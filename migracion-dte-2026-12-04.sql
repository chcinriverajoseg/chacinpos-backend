-- ChacinPOS · Adaptador de DTE (04-12-2026)
-- Ejecutar UNA vez en Supabase → SQL Editor, ANTES de subir el backend nuevo.
BEGIN;
ALTER TABLE dte_documentos ADD COLUMN IF NOT EXISTS proveedor VARCHAR(20) NOT NULL DEFAULT 'local';
ALTER TABLE dte_documentos ADD COLUMN IF NOT EXISTS track_id  TEXT;
ALTER TABLE dte_documentos ADD COLUMN IF NOT EXISTS mensaje   TEXT;
ALTER TABLE configuracion  ADD COLUMN IF NOT EXISTS comuna    VARCHAR(80);
COMMIT;
