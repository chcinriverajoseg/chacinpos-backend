const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')
const { local, AHORA } = require('../utils/fechas')

// Obtener alertas
router.get('/', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT a.*, u.nombre as usuario_nombre
       FROM alertas a
       LEFT JOIN usuarios u ON a.usuario_id = u.id
       ORDER BY a.created_at DESC LIMIT 50`
    )
    res.json({ alertas: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Marcar alerta como leída
router.put('/:id/leer', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  try {
    await pool.query('UPDATE alertas SET leida = true WHERE id = $1', [req.params.id])
    res.json({ mensaje: 'Alerta marcada como leída' })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Marcar todas como leídas
router.put('/leer-todas', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  try {
    await pool.query('UPDATE alertas SET leida = true')
    res.json({ mensaje: 'Todas las alertas marcadas como leídas' })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Generar alertas automáticas
router.post('/verificar', verificarToken, verificarRol('administrador'), async (req, res) => {
  const alertasGeneradas = []

  try {
    // 1. Verificar diferencias en arqueos de caja
    const arqueosMalos = await pool.query(
      `SELECT t.*, u.nombre FROM turnos t
       LEFT JOIN usuarios u ON t.usuario_id = u.id
       WHERE ABS(t.diferencia) > 5000
       AND t.estado = 'cerrado'
       AND t.fecha_cierre >= NOW() - INTERVAL '24 hours'`
    )
    for (const arqueo of arqueosMalos.rows) {
      await pool.query(
        `INSERT INTO alertas (tipo, mensaje, nivel, usuario_id, datos)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          'arqueo_diferencia',
          `Diferencia de ${Math.abs(arqueo.diferencia)} en arqueo de caja de ${arqueo.nombre}`,
          Math.abs(arqueo.diferencia) > 20000 ? 'critico' : 'advertencia',
          arqueo.usuario_id,
          JSON.stringify(arqueo)
        ]
      )
      alertasGeneradas.push('arqueo_diferencia')
    }

    // 2. Verificar stock crítico
    const stockCritico = await pool.query(
      `SELECT * FROM productos WHERE stock = 0 AND activo = true`
    )
    if (stockCritico.rows.length > 0) {
      await pool.query(
        `INSERT INTO alertas (tipo, mensaje, nivel, datos)
         VALUES ($1, $2, $3, $4)`,
        [
          'stock_critico',
          `${stockCritico.rows.length} productos sin stock: ${stockCritico.rows.map(p => p.nombre).join(', ')}`,
          'advertencia',
          JSON.stringify(stockCritico.rows)
        ]
      )
      alertasGeneradas.push('stock_critico')
    }

    // 3. Verificar ventas inusualmente altas
    const ventasAltas = await pool.query(
      `SELECT v.*, u.nombre FROM ventas v
       LEFT JOIN usuarios u ON v.usuario_id = u.id
       WHERE v.total > 500000
       AND DATE(${local('v.created_at')}) = DATE(${AHORA})`
    )
    for (const venta of ventasAltas.rows) {
      await pool.query(
        `INSERT INTO alertas (tipo, mensaje, nivel, usuario_id, datos)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          'venta_alta',
          `Venta de alto valor: $${venta.total} por ${venta.nombre || 'cajero'}`,
          'info',
          venta.usuario_id,
          JSON.stringify({ folio: venta.folio, total: venta.total })
        ]
      )
      alertasGeneradas.push('venta_alta')
    }

    res.json({ mensaje: `${alertasGeneradas.length} alertas generadas`, alertas: alertasGeneradas })

  } catch (err) {
    console.error('Error verificando alertas:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

module.exports = router