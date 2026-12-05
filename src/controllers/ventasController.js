const pool = require('../config/db')
const { hoyChile, local, AHORA } = require('../utils/fechas')

// ─── Cálculos de venta (siempre en el servidor) ────────────────────────────
// precio de 'unidad' es por unidad, de 'kilo' es por kg y de 'peso' es por 100 g.
// cantidad: unidades, kilos o gramos según el tipo.
const totalLinea = (tipo, precio, cantidad) => {
  if (tipo === 'peso') return Math.round(precio * (cantidad / 100))
  return Math.round(precio * cantidad)
}

// Cuánto stock se descuenta. El stock de 'kilo' y 'peso' se lleva en kilos.
const cantidadStock = (tipo, cantidad) => {
  if (tipo === 'peso') return cantidad / 1000
  return cantidad
}

const calcIVA = (total) => Math.round(total * 19 / 119)

const MEDIOS = ['efectivo', 'tarjeta', 'transferencia']

// Calcula cómo se pagó una venta.
// pagos: [{ medio, monto }]. En efectivo, "monto" es lo que entregó el cliente (puede haber vuelto).
// Tarjeta y transferencia no dan vuelto, así que no pueden superar el total.
const resolverPagos = (pagosIn, recibidoLegacy, total) => {
  const lista = Array.isArray(pagosIn) && pagosIn.length > 0
    ? pagosIn
    : [{ medio: 'efectivo', monto: recibidoLegacy }]   // compatibilidad con la versión anterior

  const suma = { efectivo: 0, tarjeta: 0, transferencia: 0 }
  for (const p of lista) {
    const monto = Math.round(Number(p?.monto) || 0)
    if (!MEDIOS.includes(p?.medio)) return { error: `Medio de pago no válido: ${p?.medio}` }
    if (monto < 0) return { error: 'Hay un monto de pago negativo' }
    suma[p.medio] += monto
  }

  const noEfectivo = suma.tarjeta + suma.transferencia
  if (noEfectivo > total) {
    return { error: 'Tarjeta y transferencia no pueden superar el total de la venta' }
  }
  const efectivoAplicado = total - noEfectivo
  if (suma.efectivo < efectivoAplicado) {
    return { error: `Falta por cobrar $${(efectivoAplicado - suma.efectivo).toLocaleString('es-CL')}` }
  }

  // Lo que queda registrado por medio suma exactamente el total
  const pagos = []
  if (efectivoAplicado > 0)    pagos.push({ medio: 'efectivo',      monto: efectivoAplicado })
  if (suma.tarjeta > 0)        pagos.push({ medio: 'tarjeta',       monto: suma.tarjeta })
  if (suma.transferencia > 0)  pagos.push({ medio: 'transferencia', monto: suma.transferencia })

  return {
    pagos,
    recibido: suma.efectivo,
    vuelto: suma.efectivo - efectivoAplicado,
    medio_pago: pagos.length === 1 ? pagos[0].medio : (pagos.length === 0 ? 'efectivo' : 'mixto'),
  }
}

const crearVenta = async (req, res) => {
  const { tipo, items, recibido, pagos, cliente, billetes_recibidos, billetes_vuelto } = req.body

  // Validar el carro antes de tocar la base de datos
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'La venta no tiene productos' })
  }
  for (const item of items) {
    const cant = Number(item.cantidad)
    if (!item.id || !Number.isFinite(cant) || cant <= 0) {
      return res.status(400).json({ error: 'Hay un producto con cantidad inválida' })
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Precios y stock salen de la base de datos, nunca del navegador.
    // FOR UPDATE bloquea los productos para que dos cajas no vendan el mismo stock a la vez.
    const ids = [...new Set(items.map(i => i.id))]
    const prodRes = await client.query(
      'SELECT id, nombre, tipo, precio, stock FROM productos WHERE id = ANY($1) AND activo = true FOR UPDATE',
      [ids]
    )
    const productos = new Map(prodRes.rows.map(p => [String(p.id), p]))

    // Calcular líneas y totales, y revisar stock
    const lineas = []
    const descuentos = new Map()
    for (const item of items) {
      const prod = productos.get(String(item.id))
      if (!prod) {
        await client.query('ROLLBACK')
        return res.status(400).json({ error: `El producto "${item.nombre || item.id}" ya no está disponible` })
      }
      const cantidad = Number(item.cantidad)
      const precio = Number(prod.precio)
      lineas.push({
        producto_id: prod.id,
        nombre: prod.nombre,
        tipo: prod.tipo,
        cantidad,
        precio,
        total: totalLinea(prod.tipo, precio, cantidad),
      })
      const key = String(prod.id)
      descuentos.set(key, (descuentos.get(key) || 0) + cantidadStock(prod.tipo, cantidad))
    }

    for (const [key, descontar] of descuentos) {
      const prod = productos.get(key)
      const disponible = Number(prod.stock)
      if (disponible - descontar < -0.0005) {
        await client.query('ROLLBACK')
        const unidad = prod.tipo === 'unidad' ? 'unid.' : 'kg'
        return res.status(400).json({
          error: `Stock insuficiente para "${prod.nombre}" (disponible: ${disponible} ${unidad})`,
        })
      }
    }

    const total = lineas.reduce((s, l) => s + l.total, 0)
    const iva = calcIVA(total)
    const neto = total - iva
    const pago = resolverPagos(pagos, recibido, total)
    if (pago.error) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: pago.error })
    }
    const recibidoNum = pago.recibido
    const vuelto = pago.vuelto

    // Sucursal de la venta: la del cajero. Si no tiene y solo existe una sucursal activa, se usa esa.
    const sucRes = await client.query(
      `SELECT COALESCE(
         (SELECT u.sucursal_id FROM usuarios u
          JOIN sucursales s ON s.id = u.sucursal_id AND s.activa = true
          WHERE u.id = $1),
         (SELECT MIN(id) FROM sucursales WHERE activa = true
          HAVING COUNT(*) = 1)
       ) AS sucursal_id`,
      [req.usuario?.id]
    )
    const sucursalId = sucRes.rows[0]?.sucursal_id || null

    // Folio: se bloquea la tabla de ventas solo para leer el último folio,
    // así dos ventas simultáneas no pueden quedar con el mismo número.
    await client.query('LOCK TABLE ventas IN SHARE ROW EXCLUSIVE MODE')
    const folioRes = await client.query('SELECT COALESCE(MAX(folio), 1000) + 1 AS folio FROM ventas')
    const folio = folioRes.rows[0].folio

    // Crear venta
    const ventaRes = await client.query(
      `INSERT INTO ventas (folio, tipo, total, neto, iva, recibido, vuelto, cliente_nombre, cliente_rut, cliente_giro, usuario_id, medio_pago, sucursal_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [folio, tipo, total, neto, iva, recibidoNum, vuelto,
       cliente?.nombre, cliente?.rut, cliente?.giro, req.usuario?.id, pago.medio_pago, sucursalId]
    )
    const venta = ventaRes.rows[0]

    // Guardar cómo se pagó
    for (const p of pago.pagos) {
      await client.query(
        'INSERT INTO venta_pagos (venta_id, medio, monto) VALUES ($1, $2, $3)',
        [venta.id, p.medio, p.monto]
      )
    }

    // Insertar items
    for (const l of lineas) {
      await client.query(
        `INSERT INTO venta_items (venta_id, producto_id, nombre, cantidad, precio, total)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [venta.id, l.producto_id, l.nombre, l.cantidad, l.precio, l.total]
      )
    }

    // Descontar stock con la cantidad real (unidades o kilos)
    for (const [key, descontar] of descuentos) {
      await client.query('UPDATE productos SET stock = stock - $1 WHERE id = $2', [descontar, key])
    }

    // Registrar billetes recibidos
    if (billetes_recibidos?.length > 0) {
      for (const b of billetes_recibidos) {
        await client.query(
          `INSERT INTO caja_movimientos (tipo, denominacion, cantidad, venta_id, usuario_id)
           VALUES ('entrada', $1, $2, $3, $4)`,
          [b.denominacion, b.cantidad, venta.id, req.usuario?.id]
        )
      }
    }

    // Registrar billetes vuelto
    if (billetes_vuelto?.length > 0) {
      for (const b of billetes_vuelto) {
        await client.query(
          `INSERT INTO caja_movimientos (tipo, denominacion, cantidad, venta_id, usuario_id)
           VALUES ('salida', $1, $2, $3, $4)`,
          [b.denominacion, b.cantidad, venta.id, req.usuario?.id]
        )
      }
    }

    // Log auditoría
    await client.query(
      `INSERT INTO auditoria_log (accion, tabla, registro_id, datos_nuevos, usuario_id)
       VALUES ('CREAR_VENTA', 'ventas', $1, $2, $3)`,
      [venta.id, JSON.stringify(venta), req.usuario?.id]
    )

    await client.query('COMMIT')
    res.status(201).json({ venta, folio, items: lineas, pagos: pago.pagos })

  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Error al crear venta:', err.message)
    res.status(500).json({ error: 'Error al procesar la venta' })
  } finally {
    client.release()
  }
}

const getVentas = async (req, res) => {
  try {
    // ?fecha=hoy o ?fecha=YYYY-MM-DD → solo las ventas de ese día (hora de Chile)
    let { fecha } = req.query
    if (fecha === 'hoy') fecha = hoyChile()
    const filtrarFecha = typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha)

    // Cada venta trae el detalle de cómo se pagó
    const query = `
      SELECT v.*, u.nombre as cajero, s.nombre as sucursal, ua.nombre as anulada_por_nombre,
        COALESCE((
          SELECT json_agg(json_build_object('medio', vp.medio, 'monto', vp.monto) ORDER BY vp.id)
          FROM venta_pagos vp WHERE vp.venta_id = v.id
        ), '[]'::json) AS pagos
      FROM ventas v
      LEFT JOIN usuarios u ON v.usuario_id = u.id
      LEFT JOIN sucursales s ON v.sucursal_id = s.id
      LEFT JOIN usuarios ua ON v.anulada_por = ua.id
      ${filtrarFecha ? `WHERE DATE(${local('v.created_at')}) = $1` : ''}
      ORDER BY v.created_at DESC
      LIMIT 200
    `
    const resultado = await pool.query(query, filtrarFecha ? [fecha] : [])
    res.json({ ventas: resultado.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
}

const getVenta = async (req, res) => {
  try {
    const { id } = req.params
    const venta = await pool.query('SELECT * FROM ventas WHERE id = $1', [id])
    const items = await pool.query('SELECT * FROM venta_items WHERE venta_id = $1', [id])
    if (venta.rows.length === 0) {
      return res.status(404).json({ error: 'Venta no encontrada' })
    }
    res.json({ venta: venta.rows[0], items: items.rows })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
}

const getReporte = async (req, res) => {
  try {
    const hoy = hoyChile()
    const totalDia = await pool.query(
      `SELECT COUNT(*) as transacciones, SUM(total) as total, SUM(neto) as neto, SUM(iva) as iva
       FROM ventas WHERE NOT anulada AND DATE(${local('created_at')}) = $1`, [hoy]
    )
    const topProductos = await pool.query(
      `SELECT vi.nombre, SUM(vi.cantidad) as vendido, SUM(vi.total) as total, MAX(p.tipo) as tipo
       FROM venta_items vi
       JOIN ventas v ON vi.venta_id = v.id AND NOT v.anulada
       LEFT JOIN productos p ON vi.producto_id = p.id
       WHERE DATE(${local('v.created_at')}) = $1
       GROUP BY vi.nombre ORDER BY vendido DESC LIMIT 5`, [hoy]
    )
    // Cuánto entró por cada medio de pago (las ventas antiguas, sin detalle, cuentan como efectivo)
    const porMedio = await pool.query(
      `SELECT medio, COALESCE(SUM(monto), 0) AS total FROM (
         SELECT vp.medio, vp.monto
         FROM venta_pagos vp JOIN ventas v ON vp.venta_id = v.id AND NOT v.anulada
         WHERE DATE(${local('v.created_at')}) = $1
         UNION ALL
         SELECT 'efectivo', v.total FROM ventas v
         WHERE NOT v.anulada AND DATE(${local('v.created_at')}) = $1
           AND NOT EXISTS (SELECT 1 FROM venta_pagos vp WHERE vp.venta_id = v.id)
       ) x GROUP BY medio`, [hoy]
    )
    const por_medio = { efectivo: 0, tarjeta: 0, transferencia: 0 }
    porMedio.rows.forEach(r => { por_medio[r.medio] = Number(r.total) })

    res.json({
      resumen: totalDia.rows[0],
      top_productos: topProductos.rows,
      por_medio,
    })
  } catch (err) {
    res.status(500).json({ error: 'Error interno del servidor' })
  }
}
const getDashboard = async (req, res) => {
  try {
    const hoy = hoyChile()

    // Ventas de hoy
    const ventasHoy = await pool.query(
      `SELECT COUNT(*) as transacciones,
       COALESCE(SUM(total), 0) as total,
       COALESCE(SUM(neto), 0) as neto,
       COALESCE(SUM(iva), 0) as iva
       FROM ventas WHERE NOT anulada AND DATE(${local('created_at')}) = $1`, [hoy]
    )

    // Ventas semana actual
    const ventasSemana = await pool.query(
      `SELECT COALESCE(SUM(total), 0) as total, COUNT(*) as transacciones
       FROM ventas WHERE NOT anulada AND ${local('created_at')} >= DATE_TRUNC('week', ${AHORA})`
    )

    // Ventas semana anterior
    const ventasSemanaAnterior = await pool.query(
      `SELECT COALESCE(SUM(total), 0) as total
       FROM ventas
       WHERE NOT anulada AND ${local('created_at')} >= DATE_TRUNC('week', ${AHORA}) - INTERVAL '7 days'
       AND ${local('created_at')} < DATE_TRUNC('week', ${AHORA})`
    )

    // Ventas últimos 7 días
    const ventas7dias = await pool.query(
      `SELECT DATE(${local('created_at')}) as fecha,
       COUNT(*) as transacciones,
       COALESCE(SUM(total), 0) as total
       FROM ventas
       WHERE NOT anulada AND ${local('created_at')} >= ${AHORA} - INTERVAL '7 days'
       GROUP BY DATE(${local('created_at')})
       ORDER BY fecha ASC`
    )

    // Ventas por mes (últimos 6 meses)
    const ventasPorMes = await pool.query(
      `SELECT TO_CHAR(DATE_TRUNC('month', ${local('created_at')}), 'Mon') as mes,
       COALESCE(SUM(total), 0) as total,
       COUNT(*) as transacciones
       FROM ventas
       WHERE NOT anulada AND ${local('created_at')} >= ${AHORA} - INTERVAL '6 months'
       GROUP BY DATE_TRUNC('month', ${local('created_at')})
       ORDER BY DATE_TRUNC('month', ${local('created_at')}) ASC`
    )

    // Ventas por categoría del mes
    const ventasPorCategoria = await pool.query(
      `SELECT p.categoria,
       COALESCE(SUM(vi.total), 0) as total,
       SUM(vi.cantidad) as cantidad
       FROM venta_items vi
       JOIN productos p ON vi.producto_id = p.id
       JOIN ventas v ON vi.venta_id = v.id AND NOT v.anulada
       WHERE DATE_TRUNC('month', ${local('v.created_at')}) = DATE_TRUNC('month', ${AHORA})
       GROUP BY p.categoria
       ORDER BY total DESC LIMIT 6`
    )

    // Ventas del mes actual
    const ventasMes = await pool.query(
      `SELECT COALESCE(SUM(total), 0) as total,
       COALESCE(SUM(neto), 0) as neto,
       COUNT(*) as transacciones
       FROM ventas
       WHERE NOT anulada AND DATE_TRUNC('month', ${local('created_at')}) = DATE_TRUNC('month', ${AHORA})`
    )

    // Top 5 productos del mes
    const topProductos = await pool.query(
      `SELECT vi.nombre, SUM(vi.cantidad) as vendido, SUM(vi.total) as total
       FROM venta_items vi
       JOIN ventas v ON vi.venta_id = v.id AND NOT v.anulada
       WHERE DATE_TRUNC('month', ${local('v.created_at')}) = DATE_TRUNC('month', ${AHORA})
       GROUP BY vi.nombre ORDER BY vendido DESC LIMIT 5`
    )

    // Stock bajo
    const stockBajo = await pool.query(
      `SELECT COUNT(*) as cantidad FROM productos
       WHERE stock <= stock_min AND activo = true`
    )

    // Sin stock
    const sinStock = await pool.query(
      `SELECT COUNT(*) as cantidad FROM productos
       WHERE stock = 0 AND activo = true`
    )

    // Total clientes
    const totalClientes = await pool.query(
      `SELECT COUNT(*) as cantidad FROM clientes WHERE activo = true`
    )

    // Utilidad del día
    const utilidadDia = await pool.query(
      `SELECT COALESCE(SUM(vi.total - (CASE WHEN p.tipo = 'peso' THEN vi.cantidad / 100.0 ELSE vi.cantidad END) * p.costo), 0) as utilidad
       FROM venta_items vi
       JOIN productos p ON vi.producto_id = p.id
       JOIN ventas v ON vi.venta_id = v.id AND NOT v.anulada
       WHERE DATE(${local('v.created_at')}) = $1`, [hoy]
    )

    res.json({
      hoy: ventasHoy.rows[0],
      semana: ventasSemana.rows[0],
      semana_anterior: ventasSemanaAnterior.rows[0],
      mes: ventasMes.rows[0],
      ventas7dias: ventas7dias.rows,
      ventas_por_mes: ventasPorMes.rows,
      ventas_por_categoria: ventasPorCategoria.rows,
      top_productos: topProductos.rows,
      stock_bajo: parseInt(stockBajo.rows[0].cantidad),
      sin_stock: parseInt(sinStock.rows[0].cantidad),
      total_clientes: parseInt(totalClientes.rows[0].cantidad),
      utilidad_dia: parseFloat(utilidadDia.rows[0].utilidad),
    })

  } catch (err) {
    console.error('Error dashboard:', err.message)
    res.status(500).json({ error: 'Error interno del servidor' })
  }
}

// ─── Anular una venta completa ──────────────────────────────────────────────
// Devuelve el stock, deja la venta marcada como anulada (no se borra, queda en el historial)
// y deja de contarse en caja, reportes y dashboard.
const anularVenta = async (req, res) => {
  const { id } = req.params
  const motivo = String(req.body?.motivo || '').trim()
  if (motivo.length < 3) {
    return res.status(400).json({ error: 'Escribe el motivo de la anulación' })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const ventaRes = await client.query('SELECT * FROM ventas WHERE id = $1 FOR UPDATE', [id])
    if (ventaRes.rows.length === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Venta no encontrada' })
    }
    const venta = ventaRes.rows[0]
    if (venta.anulada) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: `El folio #${venta.folio} ya estaba anulado` })
    }

    // Si la venta pertenece a un turno que ya se cerró, anularla descuadraría ese arqueo
    const turnoCerrado = await client.query(
      `SELECT id FROM turnos
       WHERE usuario_id = $1 AND estado = 'cerrado'
         AND fecha_apertura <= $2 AND fecha_cierre >= $2
       LIMIT 1`,
      [venta.usuario_id, venta.created_at]
    )
    if (turnoCerrado.rows.length > 0) {
      await client.query('ROLLBACK')
      return res.status(400).json({
        error: 'El turno de esta venta ya se cerró. Solo se pueden anular ventas de turnos abiertos.',
      })
    }

    // Si ya se envió un documento al SII, se necesita nota de crédito (no basta con anular)
    const dteEnviado = await client.query(
      `SELECT folio FROM dte_documentos
       WHERE venta_id = $1 AND COALESCE(estado, '') <> 'generado'
       LIMIT 1`,
      [id]
    )
    if (dteEnviado.rows.length > 0) {
      await client.query('ROLLBACK')
      return res.status(400).json({
        error: 'Esta venta tiene un documento enviado al SII. Debe anularse con nota de crédito.',
      })
    }

    // Devolver el stock (kilo y peso se guardan en kilos)
    const items = await client.query(
      `SELECT vi.producto_id, vi.cantidad, p.tipo
       FROM venta_items vi
       JOIN productos p ON p.id = vi.producto_id
       WHERE vi.venta_id = $1`,
      [id]
    )
    const ids = [...new Set(items.rows.map(i => i.producto_id))]
    if (ids.length > 0) {
      await client.query('SELECT id FROM productos WHERE id = ANY($1) FOR UPDATE', [ids])
    }
    for (const it of items.rows) {
      await client.query(
        'UPDATE productos SET stock = stock + $1 WHERE id = $2',
        [cantidadStock(it.tipo, Number(it.cantidad)), it.producto_id]
      )
    }

    const actualizada = await client.query(
      `UPDATE ventas SET anulada = true, anulada_at = NOW(), anulada_por = $1, motivo_anulacion = $2
       WHERE id = $3 RETURNING *`,
      [req.usuario?.id, motivo, id]
    )

    await client.query(
      `INSERT INTO auditoria_log (accion, tabla, registro_id, datos_nuevos, usuario_id)
       VALUES ('ANULAR_VENTA', 'ventas', $1, $2, $3)`,
      [id, JSON.stringify({ folio: venta.folio, total: venta.total, motivo }), req.usuario?.id]
    )

    await client.query('COMMIT')
    res.json({
      venta: actualizada.rows[0],
      mensaje: `Folio #${venta.folio} anulado. Se devolvió el stock y se descontó de la caja.`,
    })
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Error al anular venta:', err.message)
    res.status(500).json({ error: 'Error al anular la venta' })
  } finally {
    client.release()
  }
}

module.exports = { crearVenta, getVentas, getVenta, getReporte, getDashboard, anularVenta }