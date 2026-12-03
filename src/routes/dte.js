const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

// Tipos DTE Chile
const TIPOS_DTE = {
  39: 'Boleta Electrónica',
  33: 'Factura Electrónica',
  61: 'Nota de Crédito Electrónica',
}

// Obtener siguiente folio disponible
router.get('/folio/:tipo', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { tipo } = req.params
  try {
    const resultado = await pool.query(
      `SELECT * FROM dte_folios WHERE tipo_dte = $1 AND activo = true LIMIT 1`,
      [parseInt(tipo)]
    )
    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'No hay folios disponibles para este tipo de documento' })
    }
    const folio = resultado.rows[0]
    if (folio.folio_actual > folio.folio_hasta) {
      return res.status(400).json({ error: 'Folios agotados — solicita nuevos CAF al SII' })
    }
    res.json({ folio: folio.folio_actual, disponibles: folio.folio_hasta - folio.folio_actual })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Emitir DTE
router.post('/emitir', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { venta_id, tipo_dte, receptor } = req.body
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Obtener venta
    const ventaRes = await client.query('SELECT * FROM ventas WHERE id = $1', [venta_id])
    if (ventaRes.rows.length === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Venta no encontrada' })
    }
    const venta = ventaRes.rows[0]

    // Obtener items de la venta
    const itemsRes = await client.query('SELECT * FROM venta_items WHERE venta_id = $1', [venta_id])
    const items = itemsRes.rows

    // Obtener configuración del negocio
    const configRes = await client.query('SELECT * FROM configuracion LIMIT 1')
    const config = configRes.rows[0]

    // Obtener folio
    const folioRes = await client.query(
      'SELECT * FROM dte_folios WHERE tipo_dte = $1 AND activo = true FOR UPDATE',
      [tipo_dte]
    )
    if (folioRes.rows.length === 0) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: 'No hay folios disponibles' })
    }
    const folioData = folioRes.rows[0]
    const folio = folioData.folio_actual

    if (folio > folioData.folio_hasta) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: 'Folios agotados — solicita nuevos CAF al SII' })
    }

    // Incrementar folio
    await client.query(
      'UPDATE dte_folios SET folio_actual = folio_actual + 1 WHERE id = $1',
      [folioData.id]
    )

    // Generar XML del DTE (estructura base SII Chile)
    const fecha = new Date().toISOString().split('T')[0]
    const xmlDocumento = generarXMLDTE({
      tipo_dte,
      folio,
      fecha,
      emisor: {
        rut: config?.rut || '12345678-9',
        razon_social: config?.nombre_negocio || 'Mi Negocio',
        giro: config?.giro || 'Comercio',
        direccion: config?.direccion || 'Dirección 1234',
      },
      receptor: {
        rut: receptor?.rut || '66666666-6',
        razon_social: receptor?.nombre || 'Consumidor Final',
        direccion: receptor?.direccion || '',
      },
      items,
      monto_neto: venta.neto,
      monto_iva: venta.iva,
      monto_total: venta.total,
    })

    // Guardar DTE
    const dteRes = await client.query(
      `INSERT INTO dte_documentos
        (venta_id, tipo_dte, folio, rut_emisor, rut_receptor, monto_neto, monto_iva, monto_total, xml_documento, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'generado') RETURNING *`,
      [
        venta_id, tipo_dte, folio,
        config?.rut || '12345678-9',
        receptor?.rut || '66666666-6',
        venta.neto, venta.iva, venta.total,
        xmlDocumento
      ]
    )

    await client.query('COMMIT')

    res.json({
      dte: dteRes.rows[0],
      folio,
      tipo: TIPOS_DTE[tipo_dte],
      mensaje: `${TIPOS_DTE[tipo_dte]} N°${folio} generada correctamente`,
      nota: 'Para enviar al SII necesitas el certificado digital y los archivos CAF',
    })

  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Error emitiendo DTE:', err.message)
    res.status(500).json({ error: 'Error al emitir documento' })
  } finally {
    client.release()
  }
})

// Listar documentos emitidos
router.get('/', verificarToken, verificarRol('administrador'), async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT d.*, v.folio as folio_venta
       FROM dte_documentos d
       LEFT JOIN ventas v ON d.venta_id = v.id
       ORDER BY d.created_at DESC LIMIT 100`
    )
    res.json({ documentos: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Obtener estado de folios
router.get('/folios', verificarToken, verificarRol('administrador'), async (req, res) => {
  try {
    const resultado = await pool.query('SELECT * FROM dte_folios ORDER BY tipo_dte')
    res.json({ folios: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Función para generar XML DTE estructura SII Chile
// Escapa caracteres especiales para que un nombre como "Pan & Queso" no rompa el XML
const xml = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

function generarXMLDTE({ tipo_dte, folio, fecha, emisor, receptor, items, monto_neto, monto_iva, monto_total }) {
  const detalles = items.map((item, i) => `
    <Detalle>
      <NroLinDet>${i + 1}</NroLinDet>
      <NmbItem>${xml(item.nombre)}</NmbItem>
      <QtyItem>${item.cantidad}</QtyItem>
      <PrcItem>${item.precio}</PrcItem>
      <MontoItem>${item.total}</MontoItem>
    </Detalle>`).join('')

  return `<?xml version="1.0" encoding="ISO-8859-1"?>
<DTE version="1.0">
  <Documento ID="DTE-${tipo_dte}-${folio}">
    <Encabezado>
      <IdDoc>
        <TipoDTE>${tipo_dte}</TipoDTE>
        <Folio>${folio}</Folio>
        <FchEmis>${fecha}</FchEmis>
        <IndServicio>3</IndServicio>
      </IdDoc>
      <Emisor>
        <RUTEmisor>${xml(emisor.rut)}</RUTEmisor>
        <RznSoc>${xml(emisor.razon_social)}</RznSoc>
        <GiroEmis>${xml(emisor.giro)}</GiroEmis>
        <DirOrigen>${xml(emisor.direccion)}</DirOrigen>
      </Emisor>
      <Receptor>
        <RUTRecep>${xml(receptor.rut)}</RUTRecep>
        <RznSocRecep>${xml(receptor.razon_social)}</RznSocRecep>
        <DirRecep>${xml(receptor.direccion)}</DirRecep>
      </Receptor>
      <Totales>
        <MntNeto>${Math.round(monto_neto)}</MntNeto>
        <TasaIVA>19</TasaIVA>
        <IVA>${Math.round(monto_iva)}</IVA>
        <MntTotal>${Math.round(monto_total)}</MntTotal>
      </Totales>
    </Encabezado>
    ${detalles}
  </Documento>
</DTE>`
}

module.exports = router