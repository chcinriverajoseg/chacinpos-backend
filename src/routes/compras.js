const express = require('express')
const router = express.Router()
const pool = require('../config/db')
const { verificarToken, verificarRol } = require('../middlewares/auth')

// Listar compras
router.get('/', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT c.*, p.nombre as proveedor
       FROM compras c
       LEFT JOIN proveedores p ON c.proveedor_id = p.id
       ORDER BY c.created_at DESC LIMIT 100`
    )
    res.json({ compras: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Obtener una compra con items
router.get('/:id', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  try {
    const { id } = req.params
    const compra = await pool.query('SELECT * FROM compras WHERE id = $1', [id])
    const items  = await pool.query('SELECT * FROM compra_items WHERE compra_id = $1', [id])
    res.json({ compra: compra.rows[0], items: items.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
})

// Crear compra y aumentar stock
router.post('/', verificarToken, verificarRol('administrador', 'bodega'), async (req, res) => {
  const { proveedor_id, proveedor_nombre, numero_factura, items, observaciones } = req.body
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const total = items.reduce((s, i) => s + i.cantidad * i.costo_unitario, 0)

    const compraRes = await client.query(
      `INSERT INTO compras (proveedor_id, proveedor_nombre, numero_factura, total, usuario_id, observaciones)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [proveedor_id, proveedor_nombre, numero_factura, total, req.usuario?.id, observaciones]
    )
    const compra = compraRes.rows[0]

    for (const item of items) {
      await client.query(
        `INSERT INTO compra_items (compra_id, producto_id, producto_nombre, cantidad, costo_unitario, total)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [compra.id, item.producto_id, item.producto_nombre, item.cantidad, item.costo_unitario, item.cantidad * item.costo_unitario]
      )
      // Aumentar stock del producto
      await client.query(
        'UPDATE productos SET stock = stock + $1, costo = $2 WHERE id = $3',
        [item.cantidad, item.costo_unitario, item.producto_id]
      )
    }

    await client.query('COMMIT')
    res.status(201).json({ compra })

  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Error en compra:', err.message)
    res.status(500).json({ error: 'Error al registrar la compra' })
  } finally {
    client.release()
  }
})

module.exports = router