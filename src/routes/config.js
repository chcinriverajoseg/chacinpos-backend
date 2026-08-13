const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

router.get('/', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query('SELECT * FROM configuracion LIMIT 1')
    res.json({ configuracion: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

router.put('/', verificarToken, verificarRol('administrador'), async (req, res) => {
  const { nombre_negocio, rut, giro, direccion, telefono, email, mensaje_boleta, iva, moneda } = req.body
  try {
    const resultado = await pool.query(
      `UPDATE configuracion SET
        nombre_negocio = $1, rut = $2, giro = $3, direccion = $4,
        telefono = $5, email = $6, mensaje_boleta = $7, iva = $8,
        moneda = $9, updated_at = NOW()
       WHERE id = 1 RETURNING *`,
      [nombre_negocio, rut, giro, direccion, telefono, email, mensaje_boleta, iva, moneda]
    )
    res.json({ configuracion: resultado.rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

module.exports = router