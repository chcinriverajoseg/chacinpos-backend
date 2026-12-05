// Adaptador de documentos tributarios (DTE).
// El resto de ChacinPOS solo habla con este archivo. Para cambiar de proveedor
// (local → SimpleAPI → OpenFactura) se cambia la variable DTE_PROVEEDOR, no el código.

const { construirDocumento, TIPOS_DTE } = require('./documento')

const PROVEEDORES = {
  local: require('./proveedores/local'),
  simpleapi: require('./proveedores/simpleapi'),
}

// Proveedor activo. Si el elegido no está configurado, se usa el modo de prueba.
function proveedorActivo() {
  const elegido = PROVEEDORES[(process.env.DTE_PROVEEDOR || 'local').toLowerCase()]
  if (elegido && elegido.configurado()) return elegido
  return PROVEEDORES.local
}

function estado() {
  const p = proveedorActivo()
  return {
    proveedor: p.nombre,
    descripcion: p.descripcion,
    envia_al_sii: p.envia_al_sii,
    solicitado: (process.env.DTE_PROVEEDOR || 'local').toLowerCase(),
  }
}

async function emitir(datos) {
  const documento = construirDocumento(datos)
  const p = proveedorActivo()
  const resultado = await p.emitir(documento)
  return { ...resultado, proveedor: p.nombre, documento }
}

module.exports = { emitir, estado, construirDocumento, TIPOS_DTE }
