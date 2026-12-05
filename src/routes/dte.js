const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

const dte = require('../services/dte')
const { TIPOS_DTE } = dte
const { rutValido } = require('../utils/rut')
const { hoyChile } = require('../utils/fechas')

// Qué proveedor está activo y si envía al SII (la pantalla DTE lo muestra)
router.get('/estado', verificarToken, verificarRol('administrador'), (req, res) => {
  res.json(dte.estado())
})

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
  const { venta_id, receptor } = req.body
  const tipo_dte = Number(req.body.tipo_dte)

  if (!TIPOS_DTE[tipo_dte]) {
    return res.status(400).json({ error: 'Tipo de documento no válido' })
  }
  // La factura exige los datos del comprador con un RUT válido
  if (tipo_dte === 33) {
    if (!receptor?.rut || !rutValido(receptor.rut)) {
      return res.status(400).json({ error: 'La factura necesita un RUT de cliente válido' })
    }
    if (!receptor?.nombre || !receptor?.giro || !receptor?.direccion) {
      return res.status(400).json({ error: 'La factura necesita razón social, giro y dirección del cliente' })
    }
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const ventaRes = await client.query('SELECT * FROM ventas WHERE id = $1', [venta_id])
    if (ventaRes.rows.length === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Venta no encontrada' })
    }
    const venta = ventaRes.rows[0]

    // Un documento por venta y tipo
    const yaExiste = await client.query(
      'SELECT id, folio FROM dte_documentos WHERE venta_id = $1 AND tipo_dte = $2', [venta_id, tipo_dte]
    )
    if (yaExiste.rows.length > 0) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: `Esta venta ya tiene ${TIPOS_DTE[tipo_dte]} N°${yaExiste.rows[0].folio}` })
    }

    // Ítems con el tipo de producto (unidad, kilo, peso) para informar bien la cantidad
    const itemsRes = await client.query(
      `SELECT vi.*, p.tipo FROM venta_items vi
       LEFT JOIN productos p ON p.id = vi.producto_id
       WHERE vi.venta_id = $1 ORDER BY vi.id`, [venta_id]
    )

    const config = (await client.query('SELECT * FROM configuracion LIMIT 1')).rows[0]
    if (!config?.rut || !rutValido(config.rut)) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: 'Configura un RUT válido del negocio antes de emitir' })
    }

    // Folio autorizado (CAF)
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
    await client.query('UPDATE dte_folios SET folio_actual = folio_actual + 1 WHERE id = $1', [folioData.id])

    // El adaptador arma el documento y lo entrega al proveedor activo
    const resultado = await dte.emitir({
      tipo: tipo_dte,
      folio,
      fecha: hoyChile(),
      emisor: {
        rut: config.rut,
        razon_social: config.nombre_negocio,
        giro: config.giro,
        direccion: config.direccion,
        comuna: config.comuna,
      },
      receptor: tipo_dte === 33 ? {
        rut: receptor.rut, razon_social: receptor.nombre, giro: receptor.giro,
        direccion: receptor.direccion, comuna: receptor.comuna,
      } : {},
      items: itemsRes.rows,
      totales: { neto: venta.neto, iva: venta.iva, total: venta.total },
    })

    const dteRes = await client.query(
      `INSERT INTO dte_documentos
        (venta_id, tipo_dte, folio, rut_emisor, rut_receptor, monto_neto, monto_iva, monto_total,
         xml_documento, estado, proveedor, track_id, mensaje)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [
        venta_id, tipo_dte, folio,
        resultado.documento.Encabezado.Emisor.RUTEmisor,
        resultado.documento.Encabezado.Receptor.RUTRecep,
        venta.neto, venta.iva, venta.total,
        resultado.xml || null, resultado.estado, resultado.proveedor,
        resultado.track_id || null, resultado.mensaje || null,
      ]
    )

    await client.query('COMMIT')

    res.json({
      dte: dteRes.rows[0],
      folio,
      tipo: TIPOS_DTE[tipo_dte],
      mensaje: `${TIPOS_DTE[tipo_dte]} N°${folio}: ${resultado.mensaje || resultado.estado}`,
      envia_al_sii: resultado.proveedor !== 'local',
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

module.exports = router