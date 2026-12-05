const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

// Resumen de un turno calculado en el servidor.
// Es el MISMO cálculo que se usa en pantalla y al cerrar, así los números siempre coinciden.
// Las ventas antiguas sin detalle de pago se cuentan como efectivo.
async function resumenTurno(turno) {
  const params = [turno.fecha_apertura, turno.usuario_id]
  const ventasRes = await pool.query(
    `SELECT COUNT(*)::int AS transacciones, COALESCE(SUM(total), 0) AS total
     FROM ventas WHERE NOT anulada AND created_at >= $1 AND usuario_id = $2`,
    params
  )
  const mediosRes = await pool.query(
    `SELECT medio, COALESCE(SUM(monto), 0) AS total FROM (
       SELECT vp.medio, vp.monto
       FROM venta_pagos vp JOIN ventas v ON vp.venta_id = v.id AND NOT v.anulada
       WHERE v.created_at >= $1 AND v.usuario_id = $2
       UNION ALL
       SELECT 'efectivo', v.total FROM ventas v
       WHERE NOT v.anulada AND v.created_at >= $1 AND v.usuario_id = $2
         AND NOT EXISTS (SELECT 1 FROM venta_pagos vp WHERE vp.venta_id = v.id)
     ) x GROUP BY medio`,
    params
  )
  const por_medio = { efectivo: 0, tarjeta: 0, transferencia: 0 }
  mediosRes.rows.forEach(r => { por_medio[r.medio] = Number(r.total) })

  const fondo_inicial  = Number(turno.fondo_inicial) || 0
  const total_ventas   = Number(ventasRes.rows[0].total) || 0
  return {
    fondo_inicial,
    total_ventas,
    transacciones: ventasRes.rows[0].transacciones,
    por_medio,
    total_esperado: fondo_inicial + por_medio.efectivo,   // efectivo que debería haber en la caja
  }
}

// Abrir turno
router.post('/abrir', verificarToken, verificarRol('administrador', 'cajero'), async (req, res) => {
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
router.post('/cerrar', verificarToken, verificarRol('administrador', 'cajero'), async (req, res) => {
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

    const { total_ventas, total_esperado, por_medio } = await resumenTurno(turno)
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

    res.json({ turno: resultado.rows[0], diferencia, total_ventas, total_esperado, por_medio })
  } catch (err) {
    console.error('Error cerrando turno:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Obtener turno activo
router.get('/activo', verificarToken, verificarRol('administrador', 'cajero'), async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT * FROM turnos WHERE estado = 'abierto' AND usuario_id = $1 ORDER BY fecha_apertura DESC LIMIT 1`,
      [req.usuario.id]
    )
    const turno = resultado.rows[0] || null
    const resumen = turno ? await resumenTurno(turno) : null
    res.json({ turno, resumen })
  } catch (err) {
    console.error('Error turno activo:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Historial de turnos
router.get('/', verificarToken, verificarRol('administrador'), async (req, res) => {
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