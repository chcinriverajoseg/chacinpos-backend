// Arma el documento tributario con los nombres de campo oficiales del SII.
// Es el mismo formato para cualquier proveedor: cada proveedor solo lo traduce y lo envía.

const { formatoSII, RUT_CONSUMIDOR_FINAL } = require('../../utils/rut')

const TIPOS_DTE = {
  39: 'Boleta Electrónica',
  33: 'Factura Electrónica',
  61: 'Nota de Crédito Electrónica',
}

// Unidad de medida y cantidad para el detalle, según el tipo de producto
// kilo → cantidad en kg · peso (precio por 100 g, cantidad en gramos) → se informa en kg
const unidadYCantidad = (item) => {
  if (item.tipo === 'kilo') return { qty: Number(item.cantidad), unidad: 'KG' }
  if (item.tipo === 'peso') return { qty: Number(item.cantidad) / 1000, unidad: 'KG' }
  return { qty: Number(item.cantidad), unidad: 'UN' }
}

/**
 * @param tipo     39 boleta · 33 factura · 61 nota de crédito
 * @param folio    número autorizado por el SII (CAF)
 * @param fecha    'YYYY-MM-DD' en hora de Chile
 * @param emisor   { rut, razon_social, giro, direccion, comuna }
 * @param receptor { rut, razon_social, giro, direccion, comuna } (boleta: opcional)
 * @param items    filas de venta_items (+ tipo del producto)
 * @param totales  { neto, iva, total } calculados por el servidor
 */
function construirDocumento({ tipo, folio, fecha, emisor, receptor = {}, items, totales }) {
  const esBoleta = Number(tipo) === 39

  const detalle = items.map((item, i) => {
    const { qty, unidad } = unidadYCantidad(item)
    const monto = Math.round(Number(item.total))
    return {
      NroLinDet: i + 1,
      NmbItem: String(item.nombre).slice(0, 80),
      QtyItem: Math.round(qty * 1000) / 1000,
      UnmdItem: unidad,
      // En la boleta los precios van con IVA incluido; en la factura, netos
      PrcItem: qty > 0
        ? Math.round(((esBoleta ? monto : monto / 1.19) / qty) * 100) / 100
        : 0,
      MontoItem: esBoleta ? monto : Math.round(monto / 1.19),
    }
  })

  return {
    Encabezado: {
      IdDoc: {
        TipoDTE: Number(tipo),
        Folio: Number(folio),
        FchEmis: fecha,
        ...(esBoleta ? { IndServicio: 3 } : {}),   // 3 = venta de bienes y servicios
      },
      Emisor: {
        RUTEmisor: formatoSII(emisor.rut),
        [esBoleta ? 'RznSocEmisor' : 'RznSoc']: emisor.razon_social,
        [esBoleta ? 'GiroEmisor' : 'GiroEmis']: emisor.giro,
        DirOrigen: emisor.direccion,
        ...(emisor.comuna ? { CmnaOrigen: emisor.comuna } : {}),
      },
      Receptor: {
        RUTRecep: receptor.rut ? formatoSII(receptor.rut) : RUT_CONSUMIDOR_FINAL,
        ...(receptor.razon_social ? { RznSocRecep: receptor.razon_social } : {}),
        ...(receptor.giro ? { GiroRecep: receptor.giro } : {}),
        ...(receptor.direccion ? { DirRecep: receptor.direccion } : {}),
        ...(receptor.comuna ? { CmnaRecep: receptor.comuna } : {}),
      },
      Totales: {
        MntNeto: Math.round(Number(totales.neto)),
        ...(esBoleta ? {} : { TasaIVA: 19 }),
        IVA: Math.round(Number(totales.iva)),
        MntTotal: Math.round(Number(totales.total)),
      },
    },
    Detalle: detalle,
  }
}

module.exports = { construirDocumento, TIPOS_DTE }
