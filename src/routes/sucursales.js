const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')
const { local } = require('../utils/fechas')

// Listar sucursales
router.get('/', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT s.*,
       COUNT(DISTINCT u.id) as total_usuarios,
       COUNT(DISTINCT v.id) as total_ventas,
       COALESCE(SUM(v.total), 0) as total_vendido
       FROM sucursales s
       LEFT JOIN usuarios u ON u.sucursal_id = s.id
       LEFT JOIN ventas v ON v.sucursal_id = s.id
       WHERE s.activa = true
       GROUP BY s.id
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

// Reporte por sucursal
router.get('/:id/reporte', verificarToken, async (req, res) => {
  const { id } = req.params
  try {
    const sucursal = await pool.query('SELECT * FROM sucursales WHERE id = $1', [id])
    const ventas   = await pool.query(
      `SELECT DATE(${local('created_at')}) as fecha, COUNT(*) as transacciones, SUM(total) as total
       FROM ventas WHERE sucursal_id = $1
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