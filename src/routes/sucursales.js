const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')
const { local } = require('../utils/fechas')

// Listar sucursales
router.get('/', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query(
      // Subconsultas separadas: con dos JOIN el total vendido se multiplicaba por la cantidad de usuarios
      `SELECT s.*,
       (SELECT COUNT(*) FROM usuarios u WHERE u.sucursal_id = s.id AND u.activo = true)::int AS total_usuarios,
       (SELECT COUNT(*) FROM ventas v WHERE v.sucursal_id = s.id AND NOT v.anulada)::int AS total_ventas,
       (SELECT COALESCE(SUM(v.total), 0) FROM ventas v WHERE v.sucursal_id = s.id AND NOT v.anulada) AS total_vendido
       FROM sucursales s
       WHERE s.activa = true
       ORDER BY s.created_at ASC`
    )
    res.json({ sucursales: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Crear sucursal
router.post('/', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { nombre, direccion, telefono, ciudad } = req.body
  try {
    const resultado = await pool.query(
      `INSERT INTO sucursales (nombre, direccion, telefono, ciudad)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [nombre, direccion, telefono, ciudad]
    )
    res.status(201).json({ sucursal: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Actualizar sucursal
router.put('/:id', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  const { nombre, direccion, telefono, ciudad } = req.body
  try {
    const resultado = await pool.query(
      `UPDATE sucursales SET nombre=$1, direccion=$2, telefono=$3, ciudad=$4
       WHERE id=$5 RETURNING *`,
      [nombre, direccion, telefono, ciudad, id]
    )
    res.json({ sucursal: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Desactivar sucursal
router.delete('/:id', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  try {
    await pool.query('UPDATE sucursales SET activa = false WHERE id = $1', [id])
    res.json({ mensaje: 'Sucursal desactivada' })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Asignar a una sucursal las ventas antiguas que quedaron sin sucursal.
// Usa la sucursal del cajero; si se indica sucursal_id, esa se usa para las que sigan sin asignar.
router.post('/asignar-ventas', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { sucursal_id } = req.body || {}
  try {
    const porCajero = await pool.query(
      `UPDATE ventas v SET sucursal_id = u.sucursal_id
       FROM usuarios u
       WHERE v.usuario_id = u.id AND v.sucursal_id IS NULL AND u.sucursal_id IS NOT NULL`
    )
    let resto = { rowCount: 0 }
    if (sucursal_id) {
      resto = await pool.query(
        'UPDATE ventas SET sucursal_id = $1 WHERE sucursal_id IS NULL', [sucursal_id]
      )
    }
    const pendientes = await pool.query('SELECT COUNT(*)::int AS n FROM ventas WHERE sucursal_id IS NULL')
    res.json({ asignadas: porCajero.rowCount + resto.rowCount, sin_sucursal: pendientes.rows[0].n })
  } catch (err) {
    console.error('Error asignando ventas:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Ventas que todavía no tienen sucursal
router.get('/sin-asignar', verificarToken, verificarRol('administrador'), async (req, res) => {
  try {
    const r = await pool.query('SELECT COUNT(*)::int AS n FROM ventas WHERE sucursal_id IS NULL')
    res.json({ sin_sucursal: r.rows[0].n })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Reporte por sucursal
router.get('/:id/reporte', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  try {
    const sucursal = await pool.query('SELECT * FROM sucursales WHERE id = $1', [id])
    const ventas   = await pool.query(
      `SELECT DATE(${local('created_at')}) as fecha, COUNT(*) as transacciones, SUM(total) as total
       FROM ventas WHERE sucursal_id = $1 AND NOT anulada
       GROUP BY DATE(${local('created_at')}) ORDER BY fecha DESC LIMIT 30`, [id]
    )
    const usuarios = await pool.query(
      'SELECT id, nombre, email, rol FROM usuarios WHERE sucursal_id = $1', [id]
    )
    res.json({
      sucursal: sucursal.rows[0],
      ventas: ventas.rows,
      usuarios: usuarios.rows,
    })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

module.exports = router