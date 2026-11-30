const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken } = require('../middlewares/auth')

// Abrir turno
router.post('/abrir', verificarToken, async (req, res) => {
  const { fondo_inicial, detalle_billetes } = req.body
  try {
    // Verificar si ya hay un turno abierto
    const abierto = await pool.query(
      `SELECT id FROM turnos WHERE estado = 'abierto' AND usuario_id = $1`,
      [req.usuario.id]
    )
    if (abierto.rows.length > 0) {
      return res.status(400).json({ error: 'Ya tienes un turno abierto' })
    }

    const resultado = await pool.query(
      `INSERT INTO turnos (usuario_id, fondo_inicial, detalle_billetes)
       VALUES ($1, $2, $3) RETURNING *`,
      [req.usuario.id, fondo_inicial, JSON.stringify(detalle_billetes)]
    )
    res.status(201).json({ turno: resultado.rows[0] })
  } catch (err) {
    console.error('Error abriendo turno:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Cerrar turno con arqueo
router.post('/cerrar', verificarToken, async (req, res) => {
  const { turno_id, total_real, detalle_real, observaciones } = req.body
  try {
    // Obtener ventas del turno
    const turnoRes = await pool.query('SELECT * FROM turnos WHERE id = $1', [turno_id])
    if (turnoRes.rows.length === 0) return res.status(404).json({ error: 'Turno no encontrado' })
    const turno = turnoRes.rows[0]

    // Solo el dueño del turno (o un administrador) puede cerrarlo, y solo si sigue abierto
    if (turno.usuario_id !== req.usuario.id && req.usuario.rol !== 'administrador') {
      return res.status(403).json({ error: 'No puedes cerrar el turno de otro usuario' })
    }
    if (turno.estado !== 'abierto') {
      return res.status(400).json({ error: 'Este turno ya está cerrado' })
    }
    const totalReal = Number(total_real)
    if (!Number.isFinite(totalReal) || totalReal < 0) {
      return res.status(400).json({ error: 'El monto contado no es válido' })
    }

    // Calcular total ventas del turno
    const ventasRes = await pool.query(
      `SELECT COALESCE(SUM(total), 0) as total FROM ventas
       WHERE created_at >= $1 AND usuario_id = $2`,
      [turno.fecha_apertura, turno.usuario_id]
    )
    const total_ventas   = parseFloat(ventasRes.rows[0].total)
    const total_esperado = parseFloat(turno.fondo_inicial) + total_ventas
    const diferencia     = totalReal - total_esperado

    const resultado = await pool.query(
      `UPDATE turnos SET
        fecha_cierre = NOW(),
        total_ventas = $1,
        total_esperado = $2,
        total_real = $3,
        diferencia = $4,
        estado = 'cerrado',
        observaciones = $5,
        detalle_billetes = $6
       WHERE id = $7 RETURNING *`,
      [total_ventas, total_esperado, totalReal, diferencia, observaciones, JSON.stringify(detalle_real), turno_id]
    )

    res.json({ turno: resultado.rows[0], diferencia, total_ventas, total_esperado })
  } catch (err) {
    console.error('Error cerrando turno:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Obtener turno activo
router.get('/activo', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT * FROM turnos WHERE estado = 'abierto' AND usuario_id = $1 ORDER BY fecha_apertura DESC LIMIT 1`,
      [req.usuario.id]
    )
    res.json({ turno: resultado.rows[0] || null })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Historial de turnos
router.get('/', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT t.*, u.nombre as cajero FROM turnos t
       LEFT JOIN usuarios u ON t.usuario_id = u.id
       ORDER BY t.fecha_apertura DESC LIMIT 50`
    )
    res.json({ turnos: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

module.exports = router