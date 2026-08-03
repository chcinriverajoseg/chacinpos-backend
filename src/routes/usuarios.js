const express = require('express')
const router = express.Router()
const bcrypt = require('bcryptjs')
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

// Solo administrador puede gestionar usuarios
router.get('/', verificarToken, verificarRol('administrador'), async (req, res) => {
  try {
    const resultado = await pool.query(
      'SELECT id, nombre, email, rol, activo, created_at FROM usuarios ORDER BY created_at DESC'
    )
    res.json({ usuarios: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

router.post('/', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { nombre, email, password, rol } = req.body
  try {
    const existe = await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])
    if (existe.rows.length > 0) {
      return res.status(400).json({ error: 'El email ya está registrado' })
    }
    const hash = await bcrypt.hash(password, 10)
    const resultado = await pool.query(
      'INSERT INTO usuarios (nombre, email, password, rol) VALUES ($1,$2,$3,$4) RETURNING id, nombre, email, rol, activo',
      [nombre, email, hash, rol || 'cajero']
    )
    res.status(201).json({ usuario: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

router.put('/:id', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  const { nombre, email, rol, activo } = req.body
  try {
    const resultado = await pool.query(
      'UPDATE usuarios SET nombre=$1, email=$2, rol=$3, activo=$4 WHERE id=$5 RETURNING id, nombre, email, rol, activo',
      [nombre, email, rol, activo, id]
    )
    res.json({ usuario: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

router.put('/:id/password', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  const { password } = req.body
  try {
    const hash = await bcrypt.hash(password, 10)
    await pool.query('UPDATE usuarios SET password=$1 WHERE id=$2', [hash, id])
    res.json({ mensaje: 'Contraseña actualizada' })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

router.delete('/:id', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { id } = req.params
  try {
    await pool.query('UPDATE usuarios SET activo=false WHERE id=$1', [id])
    res.json({ mensaje: 'Usuario desactivado' })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

module.exports = router